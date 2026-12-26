# Development

## Backend
```bash
cd apps/api
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

## Frontend
From repository root:
```bash
npm install
npm run dev:storefront
npm run dev:admin
```

Copy .env.example to a local .env and populate secrets locally. Never commit it. Backend health endpoint: /health.

## Current limitations
This scaffold is not production-ready: authentication, checkout, payment-provider verification, Groq/LangGraph orchestration, Qdrant ingestion, authorization and analytics aggregation are not implemented. The chat endpoint deliberately does not invent an AI answer when orchestration is not configured.
