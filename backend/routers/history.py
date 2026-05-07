from fastapi import APIRouter, Depends, Query
from models.schemas import HistoryResponse, HistoryItem
from services.supabase_service import SupabaseService
from core.auth import verify_api_key

router = APIRouter()
supabase = SupabaseService()

@router.get("/history", response_model=HistoryResponse)
async def get_history(
    limit: int = Query(default=10, le=50),
    _: str = Depends(verify_api_key)
):
    try:
        result = supabase.client.table("analyses") \
            .select("id, url, risk_level, summary, created_at") \
            .order("created_at", desc=True) \
            .limit(limit) \
            .execute()

        items = [HistoryItem(**row) for row in result.data]
        return HistoryResponse(success=True, data=items)
    except Exception as e:
        return HistoryResponse(success=False)