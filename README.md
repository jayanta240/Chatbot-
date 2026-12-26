# AI E-commerce Chatbot Platform

An independent, API-first AI commerce assistant platform with a demo storefront, admin console, embeddable widget, FastAPI backend, MongoDB persistence, Qdrant knowledge retrieval, and Groq-powered conversations.

## Architecture

- `apps/storefront`: React + Vite demo commerce storefront
- `apps/admin`: React + Vite administration console
- `apps/widget`: embeddable chatbot widget
- `apps/api`: FastAPI backend
- `packages/contracts`: shared API contracts
- `docs`: architecture and operational documentation

## Initial implementation status

This repository is being built incrementally. Configure secrets using deployment environment variables; never commit `.env` files or credentials.

## Local development

See `docs/development.md` for setup instructions.
