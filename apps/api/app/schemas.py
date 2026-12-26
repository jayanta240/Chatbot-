from datetime import datetime, timezone
from typing import Any, Literal
from pydantic import BaseModel, Field

class ChatSessionRequest(BaseModel):
    channel: str = "website_widget"
    language: str = "auto"
    customer_id: str | None = None

class ChatSessionResponse(BaseModel):
    conversation_id: str
    language: str
    status: str

class ChatMessageRequest(BaseModel):
    conversation_id: str
    message: str = Field(min_length=1, max_length=8000)
    language: str = "auto"

class ProductCard(BaseModel):
    product_id: str
    name: str
    price: float
    currency: str = "INR"
    availability: str = "unknown"
    image: str | None = None
    product_url: str | None = None

class ChatMessageResponse(BaseModel):
    conversation_id: str
    message_id: str
    intent: str
    detected_language: str
    response: str
    products: list[ProductCard] = []
    suggested_actions: list[dict[str, Any]] = []
    sources: list[dict[str, Any]] = []
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
