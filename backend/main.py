# main.py
# App entry point — CORS, middleware, router mounting

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from routers import analyze, history, health
from core.config import get_settings

settings = get_settings()

app = FastAPI(
    title="T&C Risk Analyzer API",
    description="AI-powered Terms & Conditions analysis using LLMs",
    version="1.0.0",
    # hide /docs in production so the API isn't publicly browsable
    docs_url="/docs" if settings.APP_ENV == "development" else None,
    redoc_url=None,
)


# ═══════════════════════════════════════════════════════════════════════════════
# CORS — Cross-Origin Resource Sharing
# ═══════════════════════════════════════════════════════════════════════════════
#
# Chrome extensions don't have a fixed origin like a website does.
# When your popup calls fetch(), the browser sends:
#   Origin: chrome-extension://abcdef123456...
#
# During development we allow "*" (everything) for convenience.
# In production, lock this down to your actual extension ID.
#
# To find your extension ID:
#   1. Go to chrome://extensions
#   2. Enable Developer mode
#   3. Your ID is the 32-char string under the extension name

ALLOWED_ORIGINS_DEV  = ["*"]
ALLOWED_ORIGINS_PROD = [
    "chrome-extension://YOUR_EXTENSION_ID_HERE",   # replace before publishing
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=(
        ALLOWED_ORIGINS_DEV
        if settings.APP_ENV == "development"
        else ALLOWED_ORIGINS_PROD
    ),
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-API-Key"],
    max_age=600,          # browser caches preflight for 10 min
)


# ═══════════════════════════════════════════════════════════════════════════════
# ROUTERS
# ═══════════════════════════════════════════════════════════════════════════════

app.include_router(health.router,  tags=["health"])
app.include_router(analyze.router, tags=["analyze"])
app.include_router(history.router, tags=["history"])


@app.get("/", include_in_schema=False)
async def root():
    return {"service": "T&C Risk Analyzer API", "version": "1.0.0", "status": "ok"}