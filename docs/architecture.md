# Deployment and application architecture

## Hosting target

One Hostinger Node.js Web App deployment, imported from this repository's `main` branch. The Express process serves the built Vite application and the versioned API on the same origin:

- `/`: demo commerce storefront
- `/admin`: platform administration interface
- `/widget.js`: embeddable widget asset
- `/api/*`: Express API

The application is a single deployable unit. MongoDB Atlas, Groq and Qdrant remain managed external services; they are not separate website deployments.

## Runtime

- Node.js 22 (Hostinger currently supports Node.js 18, 20, 22 and 24).
- React + Vite for the storefront and admin UI.
- Express for the API and static asset serving.
- MongoDB Atlas is the source of truth for catalogue, customers, carts, orders, conversations, messages, leads and analytics.
- Groq is the sole LLM provider.
- Qdrant stores semantic knowledge chunks and embeddings; it is not the product catalogue.

## Hostinger Web/Cloud constraints

Hostinger Web/Cloud Node.js apps run as a standard long-running server process. Requests are limited to 120 seconds; inbound WebSockets and always-running background workers are not supported. Use scheduled Node.js Cron Jobs for bounded crawling/indexing tasks (each run is limited to 30 minutes), or a separate worker service only if the workload later requires a continuously running queue. The user-facing app remains one Hostinger deployment.

## Commerce data rules

- Every tenant-owned record is scoped by `tenant_id`; the demo tenant is `DEMO_001`.
- Product name, price, variants, stock and availability are read from MongoDB.
- Checkout and order services must validate current prices and stock server-side.
- Never allow an LLM response to create or alter authoritative prices, inventory, payment status or order state.
- Payment status must only become paid after verified payment-provider confirmation.

## Build and run

- Build: `npm run build`
- Start: `npm start`
- Health check: `/api/health`

Set secrets in Hostinger's application environment settings. Do not commit a real `.env` file.
