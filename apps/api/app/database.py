from pymongo import MongoClient
from .config import settings

_client = None

def get_database():
    global _client
    if not settings.mongodb_uri:
        return None
    if _client is None:
        _client = MongoClient(settings.mongodb_uri, serverSelectionTimeoutMS=3000)
    return _client[settings.mongodb_database]

def close_database():
    global _client
    if _client is not None:
        _client.close()
        _client = None
