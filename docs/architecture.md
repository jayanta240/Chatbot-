# Architecture

The platform is an API-first monorepo. Storefront, admin console and widget are independent clients of FastAPI.

- MongoDB is authoritative for products, customers, carts, orders, conversations, messages, leads and analytics.
- Qdrant stores vector representations for semantic knowledge retrieval, not the product catalogue.
- Groq is the LLM provider. Product price, stock, order and payment facts must come from deterministic application services.
- Long-running crawling and embedding jobs require a durable external worker/queue; they must not rely on a Vercel request staying alive.
- Every tenant-owned document carries tenant_id. All repository operations must scope by authenticated tenant context.
- Store conversation metadata in conversations and individual turns in messages. Load recent turns plus rolling summaries, not unbounded history.
