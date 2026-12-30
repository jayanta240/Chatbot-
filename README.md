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

## Chat assistant knowledge and FAQs

The chat endpoint uses the live `products` collection for natural-language product discovery, recommendation context and category discovery. It also reads tenant-scoped FAQ records from a MongoDB `faqs` collection.

FAQ document shape:

```json
{
  "tenant_id": "DEMO_001",
  "question": "What is the return policy?",
  "answer": "Add the store's verified return policy here.",
  "category": "returns",
  "keywords": ["return", "refund", "exchange"],
  "is_active": true
}
```

Only add answers that reflect the store's actual published policies. If no verified FAQ record is available, the assistant is instructed not to invent delivery, warranty, payment or return information. FAQ management UI is not included in this backend update.

## Environment

Copy `.env.example` into your local environment for development. In production, configure variables in Hostinger's Node.js app settings. Never commit credentials.

## Delivery order

1. Complete and verify the MongoDB-backed demo store: 5,000 products, catalogue discovery, cart, guest/registered checkout and order history.
2. Add the Groq conversation engine and persistent contextual memory.
3. Integrate Qdrant knowledge ingestion/retrieval, leads, analytics, admin tools and embeddable widget.
4. Run end-to-end and deployment verification.

The commerce demo is the chatbot's test environment; the chatbot remains independently integrable with other websites through its API and widget.
