from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    app_env: str = "development"
    mongodb_uri: str = ""
    mongodb_database: str = "chatbot_platform"
    groq_api_key: str = ""
    groq_model: str = ""
    qdrant_url: str = ""
    qdrant_api_key: str = ""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

settings = Settings()
