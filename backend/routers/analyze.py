# routers/analyze.py
from fastapi import APIRouter, Depends, HTTPException
from models.schemas import AnalyzeRequest, AnalyzeResponse, AnalysisResult, RiskFlag
from services.llm_service import LLMService
from services.cache_service import CacheService
from core.auth import verify_api_key
import time
import logging

logger = logging.getLogger(__name__)
router = APIRouter()

llm_service   = LLMService()
cache_service = CacheService()


@router.post(
    "/analyze",
    response_model=AnalyzeResponse,
    summary="Analyze Terms & Conditions text",
    description="Accepts raw T&C text + source URL. Returns AI risk summary and flag list.",
)
async def analyze(
    request: AnalyzeRequest,
    _: str = Depends(verify_api_key),
):
    start = time.monotonic()
    word_count = len(request.text.split())

    try:
        # 1. cache check
        cached = await cache_service.get(request.url)
        # cache hit
        if cached:
            return AnalyzeResponse(
                success=True,
                data=AnalysisResult(
                    url=cached["url"],
                    risk_level=cached["risk_level"],
                    summary=cached["summary"],
                    flags=[RiskFlag(**f) for f in cached.get("flags", [])],
                    cached=True,
                    word_count=word_count,
                    trust_score=cached.get("trust_score", 0),
                    recommendation=cached.get("recommendation", ""),
                    major_concerns=cached.get("major_concerns", []),
                    agent_scores=cached.get("agent_scores", {}),
                ),
                duration_ms=_ms(start),
            )

        # 2. run LLM
        result = await llm_service.analyze(request.text, request.url)
        result.word_count = word_count

        # 3. save to cache
        await cache_service.set(request.url, result.model_dump())

        return AnalyzeResponse(
            success=True,
            data=result,
            duration_ms=_ms(start),
        )

    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    except Exception as e:
        logger.error(f"Unhandled error: {e}", exc_info=True)
        return AnalyzeResponse(
            success=False,
            error=f"Analysis failed: {str(e)}",
            duration_ms=_ms(start),
        )


def _ms(start: float) -> int:
    return int((time.monotonic() - start) * 1000)