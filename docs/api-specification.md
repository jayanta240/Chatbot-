# API Specification v1

Base prefix: /api/v1.

## Chat
- POST /chat/sessions: create a persistent conversation.
- POST /chat/message: append a user turn and return structured assistant output.
- GET /chat/sessions: list sessions for the authenticated identity.
- GET /chat/sessions/{id}/messages: paginated conversation history.
- DELETE /chat/sessions/{id}: delete conversation.

## Commerce
- GET /products, GET /products/{id}, POST /products/search
- GET /categories, GET /products/{id}/availability
- GET /cart, POST /cart/items, PATCH /cart/items/{id}, DELETE /cart/items/{id}
- POST /checkout/validate, POST /orders, GET /orders/{id}

## Knowledge
- POST /knowledge/upload, POST /knowledge/crawl, GET /knowledge/sources
- POST /knowledge/sources/{id}/refresh, DELETE /knowledge/sources/{id}
- GET /knowledge/jobs/{job_id}

## Leads and admin
- POST /leads, GET /leads, PATCH /leads/{id}
- GET /admin/overview, GET /admin/chat-analytics, GET /admin/conversion
- PATCH /admin/chatbot-config

List endpoints use page and limit. Protected endpoints require authenticated identity and tenant scope. Checkout writes require idempotency keys. Payment state changes only after provider verification.
