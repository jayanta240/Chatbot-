import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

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
  // Keep product intent and constraints across short follow-up turns.
  const recentUserMessages=history.filter(x=>x.role==="user").slice(-8).map(x=>String(x.content||""));
  const recentUserContext=recentUserMessages.join(" ");
  const isBudgetReply=/^\s*(?:₹\s*)?(?:rs\.?\s*)?[0-9][0-9,]*(?:\.\d+)?\s*(?:k|thousand|lakh)?\s*$/i.test(message);
  const followUpIntent=isBudgetReply||/\b(it|that|those|these|same|cheaper|more expensive|compare|another|other options|show more|under|below|within|budget|price|good|better|best|recommend|recommendation)\b/i.test(message);
  const categoryMap=[
    {key:"monitor",rx:/\b(monitors?|computer monitors?|gaming monitors?|led monitors?|lcd monitors?|pc monitors?)\b/i,terms:["monitor","monitors"],filter:/\b(monitor|monitors)\b/i},
    {key:"printer",rx:/\b(printers?|printing)\b/i,terms:["printer","printers"],filter:/\bprinter\b/i},
    {key:"laptop",rx:/\b(laptops?|notebooks?)\b/i,terms:["laptop","notebook"],filter:/\b(laptop|notebook)\b/i},
    {key:"mobile",rx:/\b(phones?|mobiles?|smartphones?)\b/i,terms:["mobile","phone","smartphone"],filter:/\b(mobile|phone|smartphone)\b/i},
    {key:"tablet",rx:/\b(tablets?|ipads?)\b/i,terms:["tablet","ipad"],filter:/\b(tablet|ipad)\b/i},
    {key:"audio",rx:/\b(headphones?|earbuds?|earphones?|speakers?)\b/i,terms:["headphone","earbud","earphone","speaker"],filter:/\b(headphone|earbud|earphone|speaker)\b/i},
    {key:"television",rx:/\b(tvs?|televisions?)\b/i,terms:["tv","television"],filter:/\b(tv|television)\b/i},
    {key:"desktop",rx:/\b(desktops?|pcs?|computers?)\b/i,terms:["desktop","computer","pc"],filter:/\b(desktop|computer|pc)\b/i},
    {key:"refrigerator",rx:/\b(refrigerators?|fridges?)\b/i,terms:["refrigerator","fridge"],filter:/\b(refrigerator|fridge)\b/i},
    {key:"air conditioner",rx:/\b(air conditioners?|air conditioning|acs)\b/i,terms:["air conditioner","ac"],filter:/\b(air conditioner|ac)\b/i},
    {key:"appliance",rx:/\b(washing machines?|microwaves?|mixers?|blenders?|appliances?)\b/i,terms:["washing machine","microwave","mixer","blender","appliance"],filter:/\b(washing machine|microwave|mixer|blender|appliance)\b/i}
  ];
  const explicitCategory=categoryMap.find(item=>item.rx.test(message));
  const inheritedCategory=!explicitCategory&&followUpIntent?categoryMap.find(item=>item.rx.test(recentUserContext)):null;
  const categoryMatch=explicitCategory||inheritedCategory||null;
  const categoryDiscoveryIntent=/\b(categories|category|what do you sell|what products|catalogue|catalog|product range)\b/i.test(message);
  const productIntent=Boolean(categoryMatch)||/\b(buy|purchase|product|products|recommend|recommendation|suggest|show|find|search|looking for|need|want)\b/i.test(message)||isBudgetReply;
  let categoryContext=[];
  if(categoryDiscoveryIntent){try{categoryContext=await d.collection("products").aggregate([{$match:{tenant_id:tenantId,is_active:{$ne:false},category:{$exists:true,$ne:""}}},{$group:{_id:"$category",count:{$sum:1}}},{$sort:{_id:1}},{$limit:40},{$project:{_id:0,name:"$_id",count:1}}]).toArray();}catch(error){console.error("chat.category_discovery",error);}}
  const stopWords=new Set(["best","good","top","show","find","search","recommend","recommendation","suggest","me","some","any","the","a","an","for","of","in","on","with","and","or","please","under","below","less","than","upto","up","to","maximum","max","budget","price","cost","within","around","rupees","rupee","rs","inr","₹","buy","purchase","product","products","need","want","looking","available"]);
  const queryText=followUpIntent&&!explicitCategory?message+" "+recentUserContext:message;
  const rawTerms=queryText.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu," ").split(/[\s-]+/u).filter(Boolean);
  const terms=[...new Set(rawTerms.filter(x=>[...x].length>1&&!stopWords.has(x)&&!/^\d+(?:\.\d+)?$/.test(x)))].slice(0,12);
  const searchTerms=[...new Set([...(categoryMatch?categoryMatch.terms:[]),...terms])].slice(0,14);
  const extractAmounts=text=>[...String(text||"").matchAll(/(?:₹|rs\.?\s*|inr\s*)?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|thousand|lakh)?/gi)].map(m=>{let n=Number(String(m[1]).replace(/,/g,""));if(m[2])n*=m[2].toLowerCase()==="lakh"?100000:1000;return n;}).filter(n=>Number.isFinite(n)&&n>=1000&&n<=100000000);
  const hasUpperSignal=text=>/\b(under|below|less than|upto|up to|max(?:imum)?|within|budget)\b/i.test(String(text||""));
  let maxBudget=null;
  if(hasUpperSignal(message)||isBudgetReply){
    const candidates=extractAmounts(message);
    if(candidates.length)maxBudget=Math.min(...candidates);
  }
  if(maxBudget===null&&categoryMatch){
    for(const priorMessage of recentUserMessages.slice().reverse()){
      const amounts=extractAmounts(priorMessage);
      if(amounts.length&&(hasUpperSignal(priorMessage)||/^\s*(?:₹\s*)?(?:rs\.?\s*)?[0-9][0-9,]*(?:\.\d+)?\s*(?:k|thousand|lakh)?\s*$/i.test(priorMessage))){maxBudget=Math.min(...amounts);break;}
    }
  }
  const productFilter={tenant_id:tenantId,is_active:{$ne:false}};
  const searchableFields=["name","title","brand","manufacturer","model","category","category_id","description","product_id","sku","tags","specifications.processor","specifications.graphics","specifications.model_number","specifications.product_type","specifications.product_category","specifications.ram","specifications.storage","specifications.display_size","specifications.display_type","specifications.operating_system"];
  const safeRegex=value=>String(value).replace(/[.*+?^|()[\]\\]/g,"\\$&");
  if(productIntent&&searchTerms.length)productFilter.$or=searchTerms.map(term=>({$or:searchableFields.map(field=>({[field]:{$regex:safeRegex(term),$options:"i"}}))})).flat();
  if(categoryMatch){
    const categoryFields=["category","category_id","name","title","tags","specifications.product_type","specifications.product_category"];
    productFilter.$and=[...(productFilter.$and||[]),{$or:categoryFields.map(field=>({[field]:{$regex:categoryMatch.filter.source,$options:"i"}}))}];
  }
  if(maxBudget!==null)productFilter.price={$lte:maxBudget};
  let products=[];
  if(productIntent&&searchTerms.length)products=await d.collection("products").find(productFilter,{projection:{_id:0,product_id:1,name:1,brand:1,category:1,price:1,currency:1,stock_quantity:1,availability:1,stock_status:1,description:1,variants:1,image_url:1,specifications:1,tags:1}}).sort({featured:-1,price:1}).limit(12).toArray();
  // Retrieve FAQ answers only from configured, tenant-owned knowledge records.
  const faqTerms=[...new Set(message.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w=>[...w].length>2))].slice(0,8);
  let faqContext=[];
  if(faqTerms.length){
    const faqOr=faqTerms.map(w=>({$or:[{question:{$regex:w.replace(/[|\\{}()[\]^$+*?.]/g,"\\$&"),$options:"i"}},{answer:{$regex:w.replace(/[|\\{}()[\]^$+*?.]/g,"\\$&"),$options:"i"}},{keywords:{$regex:w.replace(/[|\\{}()[\]^$+*?.]/g,"\\$&"),$options:"i"}}]})).flat();
    try{faqContext=await d.collection("faqs").find({tenant_id:tenantId,is_active:{$ne:false},$or:faqOr},{projection:{_id:0,question:1,answer:1,category:1}}).limit(5).toArray();}catch{}
  }
  // This storefront operates in India: normalize all displayed catalogue currency to INR.
  const catalogue=products.map(p=>({product_id:p.product_id,name:p.name,brand:p.brand,category:p.category,price:p.price,currency:"INR",stock_status:(Number.isFinite(Number(p.stock_quantity))&&p.stock_quantity!==null&&p.stock_quantity!=="")?(Number(p.stock_quantity)>0?"In Stock":"Out of Stock"):(/^(in stock|available)$/i.test(String(p.availability||p.stock_status||""))?"In Stock":(/^(out of stock|unavailable)$/i.test(String(p.availability||p.stock_status||""))?"Out of Stock":"Availability not confirmed")),availability:p.availability,image_url:p.image_url,variants:p.variants,description:String(p.description||"").slice(0,260),specifications:p.specifications}));
  const languageHint=clean(req.body?.language,40);
  const system="You are DemoStore's helpful, natural and trustworthy shopping assistant. Reply in the customer's language. Use the latest explicit product category and preserve previous budget, usage and preferences for short follow-ups. A standalone number following a budget question is the customer's budget; use it as a maximum price. If the customer says 'good laptop' after giving a budget, recommend matching laptops within that remembered budget instead of restarting the search. Recommend only products in the live catalogue supplied below and never claim no products exist when matching products are supplied. Do not recommend products outside the requested category. If the matching catalogue is empty, say so plainly and do not show unrelated products. Never invent stock, specifications, prices, product links, policies or order details. Do not output product-link syntax, raw product IDs, Markdown tables or pipe-delimited product lists; product cards are rendered separately by the application. Do not repeat the product names and specifications in a text list when catalogue cards are available. Keep product explanations concise and avoid repeating a full catalogue list in text. State stock only as In Stock, Out of Stock, or Availability not confirmed; never disclose quantities. Keep answers concise and professional. Group specifications under their product. When the customer names a product category (for example laptops, printers or monitors), proactively recommend relevant products from the live catalogue immediately; do not require a budget, usage or other preferences first. For a broad category request, present a concise shortlist of up to 5 relevant catalogue products with their exact names, prices and verified stock labels, and explain briefly why each may be worth considering when the catalogue provides supporting details. After showing options, you may ask one optional follow-up question to personalize or narrow the shortlist (such as budget or intended use), but never make that question a prerequisite for showing available products. If the customer gives a budget or preference later, refine the recommendations using the conversation context. Ask for clarification only when the product category or request is genuinely ambiguous, or when no relevant catalogue products can be found. Never withhold matching products merely because the customer has not stated a budget or use case. Catalogue results: "+JSON.stringify(catalogue)+" Verified FAQ records: "+JSON.stringify(faqContext)+" Available categories: "+JSON.stringify(categoryContext);
  const groq=await fetch("https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+groqApiKey,"Content-Type":"application/json"},body:JSON.stringify({model:process.env.GROQ_MODEL||"openai/gpt-oss-120b",temperature:0.25,max_completion_tokens:800,messages:[{role:"system",content:system},...history,{role:"user",content:message}]})});
  const result=await groq.json();
  if(!groq.ok){console.error("groq.chat",groq.status,result?.error?.message||"request failed");return res.status(502).json({error:"assistant_provider_error"});}
  const answer=String(result.choices?.[0]?.message?.content||"I couldn't prepare a response just now. Please try again.");
  // Product cards come from verified MongoDB search results, never from
  // Markdown or product names generated by the language model.
  const recommendedProducts=productIntent?catalogue.slice(0,5):[];
  const cleanAnswer=answer.split(/\r?\n/).filter(line=>(line.match(/\|/g)||[]).length<2&&!/\(product:[^)]+\)/i.test(line)).join("\n").trim();
  const now=new Date();
  await messages.insertMany([{tenant_id:tenantId,session_id:sessionId,customer_id:customer?.customer_id||null,role:"user",content:message,created_at:now},{tenant_id:tenantId,session_id:sessionId,customer_id:customer?.customer_id||null,role:"assistant",content:cleanAnswer||"Here are some options from our catalogue.",created_at:new Date(now.getTime()+1),product_ids:recommendedProducts.map(p=>p.product_id)}]);
  await conversations.updateOne({tenant_id:tenantId,session_id:sessionId,customer_id:customer?.customer_id||null},{$set:{updated_at:now,last_message_at:now,...(conversation.message_count===0?{title:message.slice(0,72)}:{})},$inc:{message_count:2}});
  res.json({data:{session_id:sessionId,answer:cleanAnswer||"Here are some options from our catalogue.",products:recommendedProducts}});
 }catch(error){console.error("chat.message",error);res.status(500).json({error:"assistant_unavailable"});}
});
app.get("/api/v1/chat/sessions/:sessionId/messages",async(req,res)=>{try{const d=await getDb();if(!d)return res.status(503).json({error:"database_not_configured"});const c=await who(d,req),sessionId=clean(req.params.sessionId,100);const owner=c?.customer_id||null;const conversation=await d.collection("conversations").findOne({tenant_id:tenantId,session_id:sessionId,customer_id:owner});if(!conversation)return res.status(404).json({error:"conversation_not_found"});const data=await d.collection("messages").find({tenant_id:tenantId,session_id:sessionId},{projection:{_id:0,role:1,content:1,created_at:1,product_ids:1}}).sort({created_at:1}).limit(200).toArray();const ids=[...new Set(data.flatMap(m=>Array.isArray(m.product_ids)?m.product_ids:[]).map(String))];const found=ids.length?await d.collection("products").find({tenant_id:tenantId,product_id:{$in:ids},is_active:{$ne:false}},{projection:{_id:0,product_id:1,name:1,brand:1,category:1,price:1,currency:1,stock_quantity:1,availability:1,stock_status:1,image_url:1,specifications:1}}).toArray():[];const byId=new Map(found.map(p=>[String(p.product_id),{...p,currency:"INR",stock_status:(Number.isFinite(Number(p.stock_quantity))&&p.stock_quantity!==null&&p.stock_quantity!=="")?(Number(p.stock_quantity)>0?"In Stock":"Out of Stock"):(/^(in stock|available)$/i.test(String(p.availability||p.stock_status||""))?"In Stock":(/^(out of stock|unavailable)$/i.test(String(p.availability||p.stock_status||""))?"Out of Stock":"Availability not confirmed"))}]));res.json({data:data.map(m=>({...m,products:(m.product_ids||[]).map(id=>byId.get(String(id))).filter(Boolean)}))});}catch(e){console.error("chat.history",e);res.status(500).json({error:"chat_history_unavailable"});}});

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
