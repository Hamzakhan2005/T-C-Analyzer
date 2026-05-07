import json
from langchain_text_splitters import RecursiveCharacterTextSplitter
from groq import AsyncGroq
from core.config import get_settings

SYSTEM_PROMPT = """You are a legal risk analyst. Analyze Terms & Conditions text and return ONLY valid JSON.
No prose, no markdown, no explanation — just the JSON object."""

ANALYSIS_PROMPT = """Analyze this Terms & Conditions text and return a JSON object with exactly these fields:

{
  "risk_level": "HIGH" | "MEDIUM" | "LOW",
  "summary": ["bullet 1 in plain English", "bullet 2", "bullet 3"],
  "flags": [
    {
      "clause": "short quote or description of the clause",
      "risk_type": "DATA_SHARING" | "AUTO_RENEWAL" | "LIABILITY_WAIVER" | "ARBITRATION" | "ACCOUNT_TERMINATION" | "THIRD_PARTY" | "DATA_DELETION",
      "explanation": "why this is risky in plain English",
      "severity": "HIGH" | "MEDIUM" | "LOW"
    }
  ]
}

Rules:
- summary must have exactly 3 items, written for a non-lawyer
- flags only for genuinely risky clauses
- risk_level = highest severity found in flags
- Return ONLY the JSON object, nothing else

T&C Text:
"""

class LLMService:
    def __init__(self):
        self.settings = get_settings()
        self._client = None
        self.splitter = RecursiveCharacterTextSplitter(
            chunk_size=3000,
            chunk_overlap=200
        )

    @property
    def client(self):
        if self._client is None:
            self._client = AsyncGroq(api_key=self.settings.GROQ_API_KEY)
        return self._client

    def _chunk_text(self, text: str) -> list[str]:
        if len(text) < 4000:
            return [text]
        return self.splitter.split_text(text)

    async def _call_llm(self, prompt: str) -> str:
        response = await self.client.chat.completions.create(
            model=self.settings.GROQ_MODEL,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user",   "content": prompt}
            ],
            temperature=0.1,
            max_tokens=1500
        )
        return response.choices[0].message.content.strip()

    async def _analyze_chunk(self, chunk: str) -> dict:
        raw = await self._call_llm(ANALYSIS_PROMPT + chunk)
        raw = raw.replace("```json", "").replace("```", "").strip()
        return json.loads(raw)

    async def analyze(self, text: str, url: str):
        from models.schemas import AnalysisResult, RiskFlag
        chunks = self._chunk_text(text)

        if len(chunks) == 1:
            result = await self._analyze_chunk(chunks[0])
        else:
            chunk_results = []
            for chunk in chunks[:5]:
                try:
                    chunk_results.append(await self._analyze_chunk(chunk))
                except Exception:
                    continue
            result = self._synthesize(chunk_results)

        return AnalysisResult(
            url=url,
            risk_level=result["risk_level"],
            summary=result["summary"][:3],
            flags=[RiskFlag(**f) for f in result.get("flags", [])],
            cached=False
        )

    def _synthesize(self, results: list[dict]) -> dict:
        all_flags = []
        for r in results:
            all_flags.extend(r.get("flags", []))
        levels = ["LOW", "MEDIUM", "HIGH"]
        max_level = max(
            (r.get("risk_level", "LOW") for r in results),
            key=lambda x: levels.index(x)
        )
        best = max(results, key=lambda r: levels.index(r.get("risk_level", "LOW")))
        return {
            "risk_level": max_level,
            "summary": best.get("summary", ["Unable to summarize"])[:3],
            "flags": all_flags[:10]
        }