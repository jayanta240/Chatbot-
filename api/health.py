from fastapi import FastAPI
from pymongo import MongoClient
import os
app = FastAPI(title="Chatbot Platform API", version="1.0.0")
@app.get("/health")
def health():
    uri = os.getenv("MONGODB_URI", "")
    if not uri:
        return {"status": "ok", "database": "not_configured"}
    try:
        client = MongoClient(uri, serverSelectionTimeoutMS=2500)
        client.admin.command("ping")
        client.close()
        return {"status": "ok", "database": "connected"}
    except Exception:
        return {"status": "degraded", "database": "unavailable"}
