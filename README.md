# AI Commerce Chatbot Platform

A single-deployment commerce demo and independent, API-first chatbot platform.

## Current stack

- React + Vite storefront and admin UI
- Node.js + Express API (Hostinger Web/Cloud compatible)
- MongoDB Atlas for commerce and persistent conversation data
- Groq as the LLM provider
- Qdrant for semantic knowledge retrieval

## Single deployment

Express serves the Vite build, API routes and widget assets from one Hostinger Node.js Web App. The repository is connected to Hostinger through GitHub; pushes to the connected branch can trigger automatic redeployment.

## Development

```bash
npm install
npm run dev
```

Production:

```bash
npm run build
npm start
```

## Environment

Copy `.env.example` into your local environment for development. In production, configure variables in Hostinger's Node.js app settings. Never commit credentials. Set `ADMIN_API_KEY` in Hostinger to a long, random secret; the `/admin` settings screen requires this key to load and save chatbot configuration.

## Chatbot configuration and website indexing

- Configure `ADMIN_API_KEY` in Hostinger Node.js environment variables before using `/admin`.
- In `/admin`, load settings with that key, then configure personality, tone, response length, formatting and greeting.
- Enter the public website URL or sitemap URL and run **Index / refresh website pages**. Indexed page text is stored in MongoDB `website_pages` and is supplied to Groq for relevant questions.
- The current crawler handles public, server-rendered HTML and up to 100 sitemap URLs per sync. It does not yet crawl JavaScript-rendered or login-protected pages, parse uploaded manuals/brochures, or automatically schedule refreshes.

## Delivery order

1. Complete and verify the MongoDB-backed demo store: 5,000 products, catalogue discovery, cart, guest/registered checkout and order history.
2. Add the Groq conversation engine and persistent contextual memory.
3. Integrate Qdrant knowledge ingestion/retrieval, leads, analytics, admin tools and embeddable widget.
4. Run end-to-end and deployment verification.

The commerce demo is the chatbot's test environment; the chatbot remains independently integrable with other websites through its API and widget.
