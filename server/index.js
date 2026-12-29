import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const app = express();
const port = Number(process.env.PORT || 3000);
const tenantId = process.env.DEMO_TENANT_ID || "DEMO_001";
const databaseName = process.env.MONGODB_DATABASE || "chatbot_platform";

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

let client;
let db;
async function getDb() {
  if (db) return db;
  if (!process.env.MONGODB_URI) return null;
  client ??= new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  db = client.db(databaseName);
  return db;
}

app.get("/api/health", async (_req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(200).json({ status: "ok", database: "not_configured" });
    await database.command({ ping: 1 });
    return res.json({ status: "ok", database: "connected" });
  } catch {
    return res.status(503).json({ status: "degraded", database: "unavailable" });
  }
});

app.get("/api/v1/categories", async (_req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    const data = await database.collection("categories")
      .find({ tenant_id: tenantId, is_active: { $ne: false } }, { projection: { _id: 0 } })
      .sort({ name: 1 }).toArray();
    res.json({ data });
  } catch (error) {
    console.error("categories.list", error);
    res.status(500).json({ error: "categories_unavailable" });
  }
});

app.get("/api/v1/products", async (req, res) => {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(60, Math.max(1, Number.parseInt(req.query.limit, 10) || 24));
  const filter = { tenant_id: tenantId, is_active: { $ne: false } };
  if (req.query.category) filter.category_id = String(req.query.category);
  if (req.query.q) {
    const q = String(req.query.q).trim().slice(0, 100);
    if (q) filter.$text = { $search: q };
  }
  if (req.query.minPrice || req.query.maxPrice) {
    filter.price = {};
    if (Number.isFinite(Number(req.query.minPrice))) filter.price.$gte = Number(req.query.minPrice);
    if (Number.isFinite(Number(req.query.maxPrice))) filter.price.$lte = Number(req.query.maxPrice);
  }
  const sortOptions = {
    newest: { created_at: -1 },
    price_asc: { price: 1 },
    price_desc: { price: -1 },
    name: { name: 1 }
  };
  const sort = sortOptions[String(req.query.sort)] || { featured: -1, created_at: -1 };
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    const collection = database.collection("products");
    const [data, total] = await Promise.all([
      collection.find(filter, { projection: { _id: 0 } }).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
      collection.countDocuments(filter)
    ]);
    res.json({ data, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("products.list", error);
    res.status(500).json({ error: "products_unavailable" });
  }
});

app.get("/api/v1/products/:productId", async (req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    const product = await database.collection("products").findOne(
      { tenant_id: tenantId, product_id: req.params.productId, is_active: { $ne: false } },
      { projection: { _id: 0 } }
    );
    if (!product) return res.status(404).json({ error: "product_not_found" });
    res.json({ data: product });
  } catch (error) {
    console.error("products.get", error);
    res.status(500).json({ error: "product_unavailable" });
  }
});

app.get("/api/v1/cart/:cartId", async (req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    const cart = await database.collection("carts").findOne(
      { tenant_id: tenantId, cart_id: req.params.cartId },
      { projection: { _id: 0 } }
    );
    res.json({ data: cart || { cart_id: req.params.cartId, tenant_id: tenantId, items: [] } });
  } catch (error) {
    console.error("cart.get", error);
    res.status(500).json({ error: "cart_unavailable" });
  }
});

app.post("/api/v1/cart/:cartId/items", async (req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    const productId = String(req.body?.product_id || "");
    const quantity = Math.max(1, Math.min(99, Number.parseInt(req.body?.quantity, 10) || 1));
    const product = await database.collection("products").findOne(
      { tenant_id: tenantId, product_id: productId, is_active: { $ne: false } },
      { projection: { _id: 0, product_id: 1, name: 1, price: 1, currency: 1, stock_quantity: 1, image_url: 1, category: 1 } }
    );
    if (!product) return res.status(404).json({ error: "product_not_found" });
    const cartCollection = database.collection("carts");
    const cartId = req.params.cartId;
    const existing = await cartCollection.findOne({ tenant_id: tenantId, cart_id: cartId });
    const current = existing?.items?.find(item => item.product_id === productId)?.quantity || 0;
    if (current + quantity > product.stock_quantity) return res.status(409).json({ error: "insufficient_stock", available: product.stock_quantity });
    await cartCollection.updateOne(
      { tenant_id: tenantId, cart_id: cartId },
      { $setOnInsert: { tenant_id: tenantId, cart_id: cartId, created_at: new Date() }, $set: { updated_at: new Date() },
        $inc: { "items.$[item].quantity": quantity } },
      { arrayFilters: [{ "item.product_id": productId }], upsert: false }
    );
    if (!existing) {
      await cartCollection.updateOne({ tenant_id: tenantId, cart_id: cartId },
        { $setOnInsert: { tenant_id: tenantId, cart_id: cartId, items: [], created_at: new Date() }, $set: { updated_at: new Date() } }, { upsert: true });
    }
    const refreshed = await cartCollection.findOne({ tenant_id: tenantId, cart_id: cartId });
    if (!refreshed?.items?.some(item => item.product_id === productId)) {
      await cartCollection.updateOne({ tenant_id: tenantId, cart_id: cartId }, { $push: { items: { ...product, quantity } }, $set: { updated_at: new Date() } });
    }
    const data = await cartCollection.findOne({ tenant_id: tenantId, cart_id: cartId }, { projection: { _id: 0 } });
    res.json({ data });
  } catch (error) {
    console.error("cart.add", error);
    res.status(500).json({ error: "cart_update_failed" });
  }
});

app.patch("/api/v1/cart/:cartId/items/:productId", async (req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    const quantity = Number.parseInt(req.body?.quantity, 10);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) return res.status(400).json({ error: "invalid_quantity" });
    const product = await database.collection("products").findOne({ tenant_id: tenantId, product_id: req.params.productId, is_active: { $ne: false } });
    if (!product) return res.status(404).json({ error: "product_not_found" });
    if (quantity > product.stock_quantity) return res.status(409).json({ error: "insufficient_stock", available: product.stock_quantity });
    const result = await database.collection("carts").updateOne(
      { tenant_id: tenantId, cart_id: req.params.cartId, "items.product_id": req.params.productId },
      { $set: { "items.$.quantity": quantity, "items.$.price": product.price, updated_at: new Date() } }
    );
    if (!result.matchedCount) return res.status(404).json({ error: "cart_item_not_found" });
    const data = await database.collection("carts").findOne({ tenant_id: tenantId, cart_id: req.params.cartId }, { projection: { _id: 0 } });
    res.json({ data });
  } catch (error) {
    console.error("cart.quantity", error);
    res.status(500).json({ error: "cart_update_failed" });
  }
});

app.delete("/api/v1/cart/:cartId/items/:productId", async (req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    await database.collection("carts").updateOne(
      { tenant_id: tenantId, cart_id: req.params.cartId },
      { $pull: { items: { product_id: req.params.productId } }, $set: { updated_at: new Date() } }
    );
    const data = await database.collection("carts").findOne({ tenant_id: tenantId, cart_id: req.params.cartId }, { projection: { _id: 0 } });
    res.json({ data: data || { cart_id: req.params.cartId, items: [] } });
  } catch (error) {
    console.error("cart.remove", error);
    res.status(500).json({ error: "cart_update_failed" });
  }
});

app.use(express.static(path.join(root, "dist"), { index: false, maxAge: "1h" }));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(root, "dist", "index.html"), (error) => {
    if (error) next(error);
  });
});
app.use((error, _req, res, _next) => {
  console.error("http.error", error);
  res.status(500).json({ error: "internal_server_error" });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Chatbot Platform listening on ${port}`);
});
