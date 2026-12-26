from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from .config import settings
from .database import get_database, close_database
from .schemas import ChatSessionRequest, ChatSessionResponse, ChatMessageRequest, ChatMessageResponse

@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    close_database()

app = FastAPI(title="AI Commerce Chatbot API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:5174", "http://localhost:4173"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

@app.get("/health")
def health():
    db = get_database()
    database_status = "not_configured"
    if db is not None:
        try:
            db.command("ping")
            database_status = "connected"
        except Exception:
            database_status = "unavailable"
    return {"status": "ok", "database": database_status, "environment": settings.app_env}

@app.get("/api/v1/products")
def list_products(page: int = 1, limit: int = 20, category_id: str | None = None):
    if page < 1 or limit < 1 or limit > 100:
        raise HTTPException(status_code=422, detail="Invalid pagination")
    db = get_database()
    if db is None:
        return {"data": [], "pagination": {"page": page, "limit": limit, "total": 0, "total_pages": 0}, "notice": "MongoDB is not configured"}
    query = {"is_active": True}
    if category_id:
        query["category_id"] = category_id
    total = db.products.count_documents(query)
    cursor = db.products.find(query, {"_id": 0}).skip((page - 1) * limit).limit(limit)
    return {"data": list(cursor), "pagination": {"page": page, "limit": limit, "total": total, "total_pages": (total + limit - 1) // limit}}

@app.post("/api/v1/chat/sessions", response_model=ChatSessionResponse)
def create_chat_session(payload: ChatSessionRequest):
    conversation_id = f"CONV_{uuid4().hex[:12].upper()}"
    db = get_database()
    doc = {
        "conversation_id": conversation_id,
        "tenant_id": "DEMO_001",
        "customer_id": payload.customer_id,
        "channel": payload.channel,
        "language": payload.language,
        "summary": "",
        "context": {},
        "status": "active",
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    if db is not None:
        db.conversations.insert_one(doc)
    return ChatSessionResponse(conversation_id=conversation_id, language=payload.language, status="active")

@app.post("/api/v1/chat/message", response_model=ChatMessageResponse)
def send_chat_message(payload: ChatMessageRequest):
    db = get_database()
    if db is None:
        raise HTTPException(status_code=503, detail="Chat persistence is not configured. Configure MongoDB before enabling chat.")
    conversation = db.conversations.find_one({"conversation_id": payload.conversation_id, "tenant_id": "DEMO_001"})
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    now = datetime.now(timezone.utc)
    message_id = f"MSG_{uuid4().hex[:12].upper()}"
    db.messages.insert_one({
        "message_id": message_id, "tenant_id": "DEMO_001",
        "conversation_id": payload.conversation_id, "role": "user",
        "content": payload.message, "language": payload.language, "created_at": now
    })
    # Deliberately do not fabricate AI answers: Groq orchestration is added in the next implementation slice.
    return ChatMessageResponse(
        conversation_id=payload.conversation_id, message_id=message_id,
        intent="unclassified", detected_language=payload.language,
        response="Your message has been saved. The AI response engine is not configured yet.",
        created_at=now
    )
