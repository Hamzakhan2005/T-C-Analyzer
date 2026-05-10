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

    async def set(self, url: str, analysis: dict) -> None:
        domain = extract_domain(url)
        try:
            self.supabase.client.table("analyses").insert({
                "url": url,
                "domain": domain,
                "risk_level": analysis["risk_level"],
                "summary": analysis["summary"],
                "flags": [f if isinstance(f, dict) else f for f in analysis.get("flags", [])],
                "trust_score": analysis.get("trust_score", 0),
                "recommendation": analysis.get("recommendation", ""),
                "major_concerns": analysis.get("major_concerns", []),
                "agent_scores": analysis.get("agent_scores", {}),
            }).execute()
        except Exception as e:
            print(f"Cache set error: {e}")
            pass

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
        except Exception as e:
            print(f"Cache get error: {e}")
            pass
        return None