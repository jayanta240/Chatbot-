import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { URL } from "node:url";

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
    return res.json({ status: "ok", database: "connected", groq: String(process.env.GROQ_API_KEY || "").trim() ? "configured" : "not_configured" });
  } catch {
    return res.status(503).json({ status: "degraded", database: "unavailable" });
  }
});

app.get("/api/v1/categories", async (_req, res) => {
  try {
    const database = await getDb();
    if (!database) return res.status(503).json({ error: "database_not_configured" });
    const data = await database.collection("products").aggregate([
      { $match: { tenant_id: tenantId, is_active: { $ne: false }, category: { $exists: true, $ne: "" } } },
      { $group: { _id: "$category", category_id: { $first: "$category_id" }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, name: "$_id", category: "$_id", category_id: 1, slug: "$category_id", count: 1 } }
    ]).toArray();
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
  const clauses = [];
  if (req.query.category) {
    const category = String(req.query.category).trim().slice(0, 80);
    const escapedCategory = category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    clauses.push({ $or: [{ category_id: category.toLowerCase().replace(/\s+/g, "-") }, { category: { $regex: escapedCategory, $options: "i" } }] });
  }
  if (req.query.q) {
    const q = String(req.query.q).trim().slice(0, 100);
    const terms = q.split(/\s+/).filter(Boolean).slice(0, 8);
    if (terms.length) {
      const fields = ["name", "title", "brand", "manufacturer", "model", "category", "category_id", "description", "product_id", "sku", "tags", "specifications.processor", "specifications.graphics", "specifications.model_number", "specifications.product_type", "specifications.ram", "specifications.storage", "specifications.display_size"];
      for (const term of terms) {
        const safe = term.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
        const rx = { $regex: safe, $options: "i" };
        clauses.push({ $or: fields.map(field => ({ [field]: rx })) });
      }
    }
  }
  if (clauses.length) filter.$and = clauses;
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


const scrypt=promisify(scryptCallback),digest=v=>createHash("sha256").update(v).digest("hex"),clean=(v,n=180)=>String(v??"").trim().slice(0,n),validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||""));
async function pwHash(p){const salt=randomBytes(16).toString("hex");return salt+":"+Buffer.from(await scrypt(p,salt,64)).toString("hex");}
async function pwValid(p,s){const [salt,h]=String(s||"").split(":");if(!salt||!h)return false;const a=Buffer.from(await scrypt(p,salt,64)),b=Buffer.from(h,"hex");return a.length===b.length&&timingSafeEqual(a,b);}
async function who(d,r){const t=String(r.headers.authorization||"").replace(/^Bearer\s+/i,"");if(!t)return null;const s=await d.collection("customer_sessions").findOne({tenant_id:tenantId,token_hash:digest(t),expires_at:{$gt:new Date()}});return s?d.collection("customers").findOne({tenant_id:tenantId,customer_id:s.customer_id},{projection:{_id:0,password_hash:0}}):null;}
async function session(d,id){const t=randomBytes(32).toString("hex");await d.collection("customer_sessions").insertOne({tenant_id:tenantId,customer_id:id,token_hash:digest(t),created_at:new Date(),expires_at:new Date(Date.now()+2592000000)});return t;}
app.post("/api/v1/customers/register",async(req,res)=>{try{const d=await getDb(),b=req.body||{},name=clean(b.name,100),email=clean(b.email).toLowerCase(),password=String(b.password||"");if(!d)return res.status(503).json({error:"database_not_configured"});if(!name||!validEmail(email)||password.length<8)return res.status(400).json({error:"invalid_registration"});const c=d.collection("customers");if(await c.findOne({tenant_id:tenantId,email}))return res.status(409).json({error:"email_exists"});const customer_id="CUS_"+randomBytes(12).toString("hex");await c.insertOne({tenant_id:tenantId,customer_id,name,email,password_hash:await pwHash(password),created_at:new Date()});res.status(201).json({data:{customer:{customer_id,name,email},token:await session(d,customer_id)}});}catch(e){console.error(e);res.status(500).json({error:"registration_failed"});}});
app.post("/api/v1/customers/login",async(req,res)=>{try{const d=await getDb(),email=clean(req.body?.email).toLowerCase(),c=d&&await d.collection("customers").findOne({tenant_id:tenantId,email});if(!d)return res.status(503).json({error:"database_not_configured"});if(!c||!await pwValid(String(req.body?.password||""),c.password_hash))return res.status(401).json({error:"invalid_credentials"});res.json({data:{customer:{customer_id:c.customer_id,name:c.name,email:c.email},token:await session(d,c.customer_id)}});}catch(e){console.error(e);res.status(500).json({error:"login_failed"});}});
app.get("/api/v1/customers/me",async(req,res)=>{try{const d=await getDb(),c=d&&await who(d,req);if(!c)return res.status(401).json({error:"authentication_required"});res.json({data:c});}catch(e){res.status(500).json({error:"customer_unavailable"});}});
app.post("/api/v1/customers/logout",async(req,res)=>{try{const d=await getDb(),t=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");if(d&&t)await d.collection("customer_sessions").deleteOne({tenant_id:tenantId,token_hash:digest(t)});res.json({ok:true});}catch(e){res.status(500).json({error:"logout_failed"});}});
app.get("/api/v1/customers/addresses",async(req,res)=>{try{const d=await getDb(),c=d&&await who(d,req);if(!c)return res.status(401).json({error:"authentication_required"});const data=await d.collection("addresses").find({tenant_id:tenantId,customer_id:c.customer_id},{projection:{_id:0}}).sort({created_at:-1}).toArray();res.json({data});}catch(e){res.status(500).json({error:"addresses_unavailable"});}});
app.post("/api/v1/customers/addresses",async(req,res)=>{try{const d=await getDb(),c=d&&await who(d,req);if(!c)return res.status(401).json({error:"authentication_required"});const b=req.body||{},a={address_id:"ADR_"+randomBytes(10).toString("hex"),tenant_id:tenantId,customer_id:c.customer_id,full_name:clean(b.full_name||c.name,100),phone:clean(b.phone,30),line1:clean(b.line1),line2:clean(b.line2),city:clean(b.city,100),state:clean(b.state,100),postal_code:clean(b.postal_code,20),country:clean(b.country||"India",80),created_at:new Date()};if(!a.full_name||!a.phone||!a.line1||!a.city||!a.state||!a.postal_code)return res.status(400).json({error:"address_incomplete"});await d.collection("addresses").insertOne(a);const {_id,...data}=a;res.status(201).json({data});}catch(e){res.status(500).json({error:"address_save_failed"});}});
app.post("/api/v1/checkout",async(req,res)=>{try{const d=await getDb(),b=req.body||{},cartId=clean(b.cart_id,120),idem=clean(req.headers["idempotency-key"]||b.idempotency_key,120);if(!d)return res.status(503).json({error:"database_not_configured"});if(!cartId||!idem)return res.status(400).json({error:"cart_and_idempotency_required"});const orders=d.collection("orders"),prior=await orders.findOne({tenant_id:tenantId,idempotency_key:idem},{projection:{_id:0}});if(prior)return res.json({data:prior,replayed:true});const c=await who(d,req);if(!c&&!validEmail(b.email))return res.status(400).json({error:"valid_email_required_for_guest"});let sh=b.shipping_address||{};if(c&&b.address_id){const a=await d.collection("addresses").findOne({tenant_id:tenantId,customer_id:c.customer_id,address_id:b.address_id});if(!a)return res.status(400).json({error:"address_not_found"});sh=a;}const address={full_name:clean(sh.full_name||c?.name,100),phone:clean(sh.phone,30),line1:clean(sh.line1),line2:clean(sh.line2),city:clean(sh.city,100),state:clean(sh.state,100),postal_code:clean(sh.postal_code,20),country:clean(sh.country||"India",80)};if(!address.full_name||!address.phone||!address.line1||!address.city||!address.state||!address.postal_code)return res.status(400).json({error:"shipping_address_incomplete"});const cart=await d.collection("carts").findOne({tenant_id:tenantId,cart_id:cartId});if(!cart?.items?.length)return res.status(400).json({error:"cart_empty"});const pc=d.collection("products"),items=[];let subtotal=0;for(const ci of cart.items){const q=Number(ci.quantity),p=await pc.findOne({tenant_id:tenantId,product_id:ci.product_id,is_active:{$ne:false}});if(!p||!Number.isInteger(q)||q<1||q>p.stock_quantity)return res.status(409).json({error:"stock_changed",product_id:ci.product_id});const line_total=Number(p.price)*q;items.push({product_id:p.product_id,name:p.name,sku:p.sku||"",quantity:q,unit_price:p.price,line_total});subtotal+=line_total;}const reserved=[];for(const i of items){const u=await pc.updateOne({tenant_id:tenantId,product_id:i.product_id,stock_quantity:{$gte:i.quantity}},{$inc:{stock_quantity:-i.quantity}});if(!u.modifiedCount){for(const x of reserved)await pc.updateOne({tenant_id:tenantId,product_id:x.product_id},{$inc:{stock_quantity:x.quantity}});return res.status(409).json({error:"stock_changed",product_id:i.product_id});}reserved.push(i);}const order={tenant_id:tenantId,order_id:"ORD_"+randomBytes(10).toString("hex").toUpperCase(),idempotency_key:idem,customer_id:c?.customer_id||null,customer_name:address.full_name,customer_email:c?.email||clean(b.email).toLowerCase(),customer_phone:address.phone,shipping_address:address,items,subtotal,total:subtotal,currency:"INR",payment_method:"COD",payment_status:"pending",status:"placed",created_at:new Date(),updated_at:new Date()};try{await orders.insertOne(order);}catch(e){for(const i of reserved)await pc.updateOne({tenant_id:tenantId,product_id:i.product_id},{$inc:{stock_quantity:i.quantity}});if(e.code===11000){const old=await orders.findOne({tenant_id:tenantId,idempotency_key:idem},{projection:{_id:0}});if(old)return res.json({data:old,replayed:true});}throw e;}await d.collection("carts").updateOne({tenant_id:tenantId,cart_id:cartId},{$set:{items:[],updated_at:new Date()}});const {_id,...data}=order;res.status(201).json({data});}catch(e){console.error("checkout",e);res.status(500).json({error:"order_creation_failed"});}});
app.get("/api/v1/orders/mine",async(req,res)=>{try{const d=await getDb(),c=d&&await who(d,req);if(!c)return res.status(401).json({error:"authentication_required"});const data=await d.collection("orders").find({tenant_id:tenantId,customer_id:c.customer_id},{projection:{_id:0,idempotency_key:0}}).sort({created_at:-1}).limit(100).toArray();res.json({data});}catch(e){res.status(500).json({error:"orders_unavailable"});}});


app.get("/api/v1/chat/conversations",async(req,res)=>{try{const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});const c=await who(d,req);if(!c)return res.status(401).json({error:"authentication_required"});const data=await d.collection("conversations").find({tenant_id:tenantId,customer_id:c.customer_id},{projection:{_id:0,session_id:1,title:1,created_at:1,updated_at:1,message_count:1,language:1}}).sort({updated_at:-1}).limit(100).toArray();res.json({data});}catch(e){console.error("chat.conversations",e);res.status(500).json({error:"chat_history_unavailable"});}});
app.post("/api/v1/chat/conversations",async(req,res)=>{try{const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});const c=await who(d,req);if(!c)return res.status(401).json({error:"authentication_required"});const session_id="chat_"+randomBytes(18).toString("hex");const now=new Date();const conversation={tenant_id:tenantId,customer_id:c.customer_id,session_id,channel:"storefront",title:"New conversation",created_at:now,updated_at:now,last_message_at:now,message_count:0};await d.collection("conversations").insertOne(conversation);res.status(201).json({data:{session_id,title:conversation.title,created_at:now,updated_at:now,message_count:0}});}catch(e){console.error("chat.conversation.create",e);res.status(500).json({error:"chat_conversation_create_failed"});}});

function requireAdmin(req,res,next){
 const expected=String(process.env.ADMIN_API_KEY||"").trim();
 const supplied=String(req.headers["x-admin-key"]||"").trim();
 if(!expected)return res.status(503).json({error:"admin_key_not_configured"});
 if(!supplied||supplied!==expected)return res.status(401).json({error:"admin_unauthorized"});
 next();
}
const defaultChatSettings={personality:"Helpful shopping assistant",tone:"friendly",response_length:"balanced",response_style:"clear bullets",greeting:"Hello! I'm your shopping assistant. How can I help?",business_name:"DemoStore",website_url:"",sitemap_url:""};
app.get("/api/v1/admin/chat-settings",requireAdmin,async(_req,res)=>{try{const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});const saved=await d.collection("chatbot_settings").findOne({tenant_id:tenantId},{projection:{_id:0}});res.json({data:{...defaultChatSettings,...(saved||{})}});}catch(e){console.error("admin.settings",e);res.status(500).json({error:"settings_unavailable"});}});
app.put("/api/v1/admin/chat-settings",requireAdmin,async(req,res)=>{try{const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});const b=req.body||{},settings={personality:clean(b.personality,160)||defaultChatSettings.personality,tone:clean(b.tone,40)||"friendly",response_length:["concise","balanced","detailed"].includes(b.response_length)?b.response_length:"balanced",response_style:clean(b.response_style,100)||"clear bullets",greeting:clean(b.greeting,500)||defaultChatSettings.greeting,business_name:clean(b.business_name,120)||defaultChatSettings.business_name,website_url:clean(b.website_url,500),sitemap_url:clean(b.sitemap_url,500),updated_at:new Date()};await d.collection("chatbot_settings").updateOne({tenant_id:tenantId},{$set:{tenant_id:tenantId,...settings}},{upsert:true});res.json({data:settings});}catch(e){console.error("admin.settings.save",e);res.status(500).json({error:"settings_save_failed"});}});
app.post("/api/v1/admin/website-index/sync",requireAdmin,async(req,res)=>{try{
 const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});
 const settings=await d.collection("chatbot_settings").findOne({tenant_id:tenantId})||{};
 const start=clean(req.body?.sitemap_url||settings.sitemap_url||req.body?.website_url||settings.website_url,500);
 if(!start)return res.status(400).json({error:"website_or_sitemap_required"});
 const rootUrl=new URL(start);if(!["http:","https:"].includes(rootUrl.protocol))return res.status(400).json({error:"invalid_website_url"});
 const rootHost=rootUrl.hostname;
 const response=await fetch(start,{headers:{"User-Agent":"DemoStoreKnowledgeBot/1.0"},signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw new Error("Website returned HTTP "+response.status);
 const body=await response.text();let urls=[];
 if(/<urlset|<sitemapindex/i.test(body)){urls=[...body.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map(m=>m[1].trim()).slice(0,100);}
 else urls=[start];
 if(!urls.length)urls=[start];
 const docs=[];
 for(const raw of urls){try{
  const u=new URL(raw);if(u.hostname!==rootHost||!["http:","https:"].includes(u.protocol))continue;
  const page=raw===start?{ok:true,text:async()=>body}:await fetch(raw,{headers:{"User-Agent":"DemoStoreKnowledgeBot/1.0"},signal:AbortSignal.timeout(12000)});
  if(!page.ok)continue;
  const html=await page.text();
  const title=(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1]||u.pathname;
  const cleanText=html.replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<(nav|footer|header)[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<[^>]+>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&#39;|&apos;/gi,"'").replace(/&quot;/gi,'"').replace(/\s+/g," ").trim().slice(0,30000);
  if(cleanText.length>80)docs.push({tenant_id:tenantId,url:raw,title:title.replace(/<[^>]+>/g," ").trim().slice(0,240),content:cleanText,content_lower:cleanText.toLowerCase(),indexed_at:new Date()});
 }catch(e){console.warn("website.index.skip",raw,e.message);}}
 if(docs.length){const col=d.collection("website_pages");for(const doc of docs)await col.updateOne({tenant_id:tenantId,url:doc.url},{$set:doc},{upsert:true});}
 res.json({data:{indexed:docs.length,discovered:urls.length,host:rootHost}});
 }catch(e){console.error("website.index",e);res.status(502).json({error:"website_index_failed",message:String(e.message||"Could not index website")});}});

app.post("/api/v1/chat/message",async(req,res)=>{
 try{
  const groqApiKey=String(process.env.GROQ_API_KEY||"").trim();if(!groqApiKey)return res.status(503).json({error:"assistant_not_configured"});
  const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});
  const customer=await who(d,req),message=clean(req.body?.message,2000);
  let sessionId=clean(req.body?.session_id,100);
  if(!message)return res.status(400).json({error:"message_required"});
  if(customer&&!sessionId){sessionId="chat_"+randomBytes(18).toString("hex");}
  if(!sessionId)sessionId="guest_"+randomBytes(18).toString("hex");
  const conversations=d.collection("conversations"),messages=d.collection("messages");
  let conversation=await conversations.findOne({tenant_id:tenantId,session_id:sessionId});
  if(conversation&&((conversation.customer_id||null)!==(customer?.customer_id||null)))return res.status(404).json({error:"conversation_not_found"});
  if(!conversation){const now=new Date();conversation={tenant_id:tenantId,session_id:sessionId,customer_id:customer?.customer_id||null,channel:"storefront",title:message.slice(0,72),created_at:now,updated_at:now,last_message_at:now,message_count:0};await conversations.insertOne(conversation);}
  const prior=await messages.find({tenant_id:tenantId,session_id:sessionId},{projection:{_id:0,role:1,content:1}}).sort({created_at:-1}).limit(16).toArray();
  const history=prior.reverse().filter(x=>["user","assistant"].includes(x.role)).map(x=>({role:x.role,content:String(x.content||"").slice(0,3000)}));
  // Build a catalogue-first search query. Include recent customer turns so budget/category
  // follow-ups (for example, "under 50000") refine the previous product request.
  // Include recent user turns so budget/category follow-ups refine the previous request.
  const recentUserContext=history.filter(x=>x.role==="user").slice(-3).map(x=>x.content).join(" ");
  const searchText=(recentUserContext+" "+message).toLowerCase();
  const amountMatches=[...searchText.matchAll(/(?:₹|rs\.?\s*|inr\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|thousand|lakh)?/gi)];
  const amounts=amountMatches.map(m=>{let n=Number(String(m[1]).replace(/,/g,""));if(m[2])n*=m[2].toLowerCase()==="lakh"?100000:1000;return n;}).filter(n=>Number.isFinite(n)&&n>=1000&&n<=100000000);
  const hasUpperBudget=/\b(under|below|less than|upto|up to|max(?:imum)?)\b|₹|\brs\.?\s*|\binr\b/i.test(searchText);
  const maxBudget=hasUpperBudget&&amounts.length?Math.min(...amounts):null;
  const stopWords=new Set(["best","good","top","show","find","search","recommend","recommendation","suggest","me","some","any","the","a","an","for","of","in","on","with","and","or","please","under","below","less","than","upto","up","to","maximum","max","budget","price","cost","within","around","rupees","rupee","rs","inr","₹","laptop","laptops","notebook","notebooks"]);
  const rawTerms=searchText.replace(/[^\p{L}\p{N}\s-]/gu," ").split(/[\s-]+/u).filter(Boolean);
  const terms=[...new Set(rawTerms.filter(x=>[...x].length>1&&!stopWords.has(x)&&! /^\d+(?:\.\d+)?$/.test(x)))].slice(-10);
  const categoryTerms=[];
  if(/\b(laptop|laptops|notebook|notebooks)\b/i.test(searchText))categoryTerms.push("laptop","laptops","notebook","notebooks");
  if(/\b(phone|phones|mobile|mobiles|smartphone|smartphones)\b/i.test(searchText))categoryTerms.push("phone","mobile","smartphone");
  if(/\b(headphone|headphones|earbuds|earphones)\b/i.test(searchText))categoryTerms.push("headphone","earbuds","earphone");
  if(/\b(tablet|tablets|ipad)\b/i.test(searchText))categoryTerms.push("tablet","ipad");
  const searchTerms=[...new Set([...categoryTerms,...terms])];
  const productFilter={tenant_id:tenantId,is_active:{$ne:false}};
  const searchableFields=["name","title","brand","manufacturer","model","category","category_id","description","product_id","sku","tags","specifications.processor","specifications.graphics","specifications.model_number","specifications.product_type","specifications.ram","specifications.storage","specifications.display_size"];
  if(searchTerms.length)productFilter.$or=searchTerms.map(term=>({$or:searchableFields.map(field=>({[field]:{$regex:term.replace(/[|\\{}()[\]^$+*?.]/g,"\\$&"),$options:"i"}}))})).flat();
  if(maxBudget!==null)productFilter.price={$lte:maxBudget};
  let products=[];
  if(searchTerms.length||maxBudget!==null){
    products=await d.collection("products").find(productFilter,{projection:{_id:0,product_id:1,name:1,brand:1,category:1,price:1,currency:1,stock_quantity:1,availability:1,description:1,variants:1,image_url:1}}).sort({featured:-1,price:1}).limit(8).toArray();
  }
  // This storefront operates in India: normalize all displayed catalogue currency to INR.
  const catalogue=products.map(p=>({product_id:p.product_id,name:p.name,brand:p.brand,category:p.category,price:p.price,currency:"INR",stock_quantity:p.stock_quantity,availability:p.availability,image_url:p.image_url,variants:p.variants,description:String(p.description||"").slice(0,260)}));

  const languageHint=clean(req.body?.language,40);
  const settings=await d.collection("chatbot_settings").findOne({tenant_id:tenantId})||{};
  const words=[...new Set(message.toLowerCase().split(/\s+/).map(w=>w.replace(/[^\p{L}\p{N}]/gu,"")).filter(w=>[...w].length>=3))].slice(0,8);
  let websiteContext=[];
  if(words.length){const clauses=words.map(w=>({content_lower:{$regex:w.replace(/[.*+?^\${}()|[\]\\]/g,"\\$&"),$options:"i"}}));websiteContext=await d.collection("website_pages").find({tenant_id:tenantId,$or:clauses},{projection:{_id:0,url:1,title:1,content:1}}).limit(4).toArray();}
  const responseLength=settings.response_length==="concise"?"Use 1-3 short sentences unless detail is necessary.":settings.response_length==="detailed"?"Give a thorough, well-structured explanation with useful detail.":"Use a balanced response: clear and helpful without unnecessary length.";
  const system="You are "+(settings.business_name||"DemoStore")+"'s AI assistant. Personality: "+(settings.personality||"helpful assistant")+". Tone: "+(settings.tone||"friendly")+". Response style: "+(settings.response_style||"clear bullets")+". "+responseLength+" Reply in the language used by the latest customer message (English, Hindi or Bengali); if asked to switch, switch immediately. Use full conversation history to understand follow-ups, preferences, budgets and references. When a request is materially ambiguous, ask one focused clarification rather than guessing. If a fact is not in the supplied catalogue, website context or conversation, clearly say you cannot verify it; never invent business facts. For product requests, use live catalogue results first. If supplied matches exist, recommend relevant items and use exactly [Product name](product:EXACT_PRODUCT_ID). Never invent products, prices, discounts, stock, warranty or delivery claims. Apply stated budgets as maximum filters. All prices must use ₹ (INR), never USD. Use natural, human-like language and avoid repeating generic greetings. Do not output raw JSON or Markdown tables. "+(languageHint?"Language preference: "+languageHint+". ":"")+"Website knowledge (cite URLs in the answer when useful): "+JSON.stringify(websiteContext.map(p=>({title:p.title,url:p.url,content:p.content.slice(0,4500)})))+". Live catalogue data: "+JSON.stringify(catalogue);
  const groq=await fetch("https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+groqApiKey,"Content-Type":"application/json"},body:JSON.stringify({model:process.env.GROQ_MODEL||"openai/gpt-oss-120b",temperature:0.25,max_completion_tokens:800,messages:[{role:"system",content:system},...history,{role:"user",content:message}]})});
  const result=await groq.json();
  if(!groq.ok){console.error("groq.chat",groq.status,result?.error?.message||"request failed");return res.status(502).json({error:"assistant_provider_error"});}
  const answer=String(result.choices?.[0]?.message?.content||"I couldn't prepare a response just now. Please try again.");
  const now=new Date();
  await messages.insertMany([{tenant_id:tenantId,session_id:sessionId,customer_id:customer?.customer_id||null,role:"user",content:message,created_at:now},{tenant_id:tenantId,session_id:sessionId,customer_id:customer?.customer_id||null,role:"assistant",content:answer,created_at:new Date(now.getTime()+1),product_ids:catalogue.map(p=>p.product_id)}]);
  await conversations.updateOne({tenant_id:tenantId,session_id:sessionId,customer_id:customer?.customer_id||null},{$set:{updated_at:now,last_message_at:now,...(conversation.message_count===0?{title:message.slice(0,72)}:{})},$inc:{message_count:2}});
  res.json({data:{session_id:sessionId,answer,products:catalogue.map(({description,...p})=>p)}});
 }catch(error){console.error("chat.message",error);res.status(500).json({error:"assistant_unavailable"});}
});
app.get("/api/v1/chat/sessions/:sessionId/messages",async(req,res)=>{try{const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});const c=await who(d,req),sessionId=clean(req.params.sessionId,100);const owner=c?.customer_id||null;const conversation=await d.collection("conversations").findOne({tenant_id:tenantId,session_id:sessionId,customer_id:owner});if(!conversation)return res.status(404).json({error:"conversation_not_found"});const data=await d.collection("messages").find({tenant_id:tenantId,session_id:sessionId},{projection:{_id:0,role:1,content:1,created_at:1,product_ids:1}}).sort({created_at:1}).limit(200).toArray();res.json({data});}catch(e){console.error("chat.history",e);res.status(500).json({error:"chat_history_unavailable"});}});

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
