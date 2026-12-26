# Backend API

FastAPI application entry point: `app.main:app`.

Run locally:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Configure MongoDB using environment variables from the repository-level `.env.example`. Do not commit secrets.
