from urllib.parse import urlparse
from services.supabase_service import SupabaseService

def extract_domain(url: str) -> str:
    try:
        return urlparse(url).netloc.lower()
    except Exception:
        return url

class CacheService:
    def __init__(self):
        self.supabase = SupabaseService()

    async def get(self, url: str) -> dict | None:
        domain = extract_domain(url)
        try:
            result = self.supabase.client.table("analyses") \
                .select("*") \
                .eq("domain", domain) \
                .order("created_at", desc=True) \
                .limit(1) \
                .execute()
            if result.data:
                return result.data[0]
        except Exception:
            pass
        return None

    async def set(self, url: str, analysis: dict) -> None:
        domain = extract_domain(url)
        try:
            self.supabase.client.table("analyses").insert({
                "url": url,
                "domain": domain,
                "risk_level": analysis["risk_level"],
                "summary": analysis["summary"],
                "flags": analysis["flags"],
            }).execute()
        except Exception:
            pass   # cache failures should not break the request