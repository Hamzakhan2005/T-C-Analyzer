from fastapi import APIRouter
from core.config import get_settings

router = APIRouter()

@router.get("/health")
async def health():
    settings = get_settings()
    return {
        "status": "ok",
        "env": settings.APP_ENV,
        "llm": "groq"
    }