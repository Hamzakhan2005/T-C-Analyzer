# services/llm_service.py — Multi-Agent Pipeline

import json
import asyncio
from groq import AsyncGroq
from core.config import get_settings
from langchain_text_splitters import RecursiveCharacterTextSplitter

# ═══════════════════════════════════════════════════════════════════
# AGENT PROMPTS — each agent has one job, one output format
# ═══════════════════════════════════════════════════════════════════

FINANCIAL_AGENT_PROMPT = """You are a Financial Risk Agent. Analyze ONLY financial risks in this Terms & Conditions text.
Look for: hidden charges, auto-renewal, subscription traps, refund restrictions, payment obligations.
Return ONLY this JSON:
{
  "agent": "financial",
  "risk_score": <0-100>,
  "severity": "HIGH" | "MEDIUM" | "LOW",
  "issues": ["issue 1", "issue 2"],
  "clauses": [{"text": "clause quote", "explanation": "why risky"}]
}
T&C Text:
"""

PRIVACY_AGENT_PROMPT = """You are a Privacy Risk Agent. Analyze ONLY privacy risks in this Terms & Conditions text.
Look for: data sharing with third parties, tracking, cookies, biometric data, location data, behavioral profiling.
Return ONLY this JSON:
{
  "agent": "privacy",
  "risk_score": <0-100>,
  "severity": "HIGH" | "MEDIUM" | "LOW",
  "issues": ["issue 1", "issue 2"],
  "clauses": [{"text": "clause quote", "explanation": "why risky"}]
}
T&C Text:
"""

LEGAL_AGENT_PROMPT = """You are a Legal Risk Agent. Analyze ONLY legal risks in this Terms & Conditions text.
Look for: forced arbitration, jury trial waivers, class action bans, unilateral policy changes, account suspension without notice, liability waivers.
Return ONLY this JSON:
{
  "agent": "legal",
  "risk_score": <0-100>,
  "severity": "HIGH" | "MEDIUM" | "LOW",
  "issues": ["issue 1", "issue 2"],
  "clauses": [{"text": "clause quote", "explanation": "why risky"}]
}
T&C Text:
"""

COMPLIANCE_AGENT_PROMPT = """You are a Compliance Risk Agent. Analyze ONLY compliance and transparency issues in this Terms & Conditions text.
Look for: vague language, missing transparency, unclear consent mechanisms, suspicious wording, broad undefined permissions.
Return ONLY this JSON:
{
  "agent": "compliance",
  "risk_score": <0-100>,
  "severity": "HIGH" | "MEDIUM" | "LOW",
  "issues": ["issue 1", "issue 2"],
  "clauses": [{"text": "clause quote", "explanation": "why risky"}]
}
T&C Text:
"""

RECOMMENDATION_AGENT_PROMPT = """You are a Recommendation Agent. You receive outputs from 4 specialist risk agents and produce a final report.
Based on the agent results below, return ONLY this JSON:
{
  "agent": "recommendation",
  "trust_score": <0-100>,
  "overall_risk": "HIGH" | "MEDIUM" | "LOW",
  "summary": ["3 plain English bullet points about the biggest risks"],
  "major_concerns": ["concern 1", "concern 2", "concern 3"],
  "recommendation": "one sentence advice for the user"
}

Agent Results:
"""


# ═══════════════════════════════════════════════════════════════════
# MULTI-AGENT LLM SERVICE
# ═══════════════════════════════════════════════════════════════════

class LLMService:
    def __init__(self):
        self.settings = get_settings()
        self._client = None
        self.splitter = RecursiveCharacterTextSplitter(
            chunk_size=3000, chunk_overlap=200
        )

    @property
    def client(self):
        if self._client is None:
            self._client = AsyncGroq(api_key=self.settings.GROQ_API_KEY)
        return self._client

    async def _call_agent(self, prompt: str, text: str) -> dict:
        """Call one agent with the T&C text, return parsed JSON."""
        full_prompt = prompt + text
        response = await self.client.chat.completions.create(
            model=self.settings.GROQ_MODEL,
            messages=[
                {"role": "system", "content": "Return ONLY valid JSON. No prose, no markdown."},
                {"role": "user", "content": full_prompt}
            ],
            temperature=0.1,
            max_tokens=1000
        )
        raw = response.choices[0].message.content.strip()
        raw = raw.replace("```json", "").replace("```", "").strip()
        return json.loads(raw)

    async def analyze(self, text: str, url: str):
        from models.schemas import AnalysisResult, RiskFlag

        # truncate text for agents — keep first 3000 chars for speed
        agent_text = text[:3000]

        # ── Run 4 specialist agents IN PARALLEL ──────────────────────
        # This is the key agentic concept — independent concurrent analysis
        financial, privacy, legal, compliance = await asyncio.gather(
            self._call_agent(FINANCIAL_AGENT_PROMPT, agent_text),
            self._call_agent(PRIVACY_AGENT_PROMPT, agent_text),
            self._call_agent(LEGAL_AGENT_PROMPT, agent_text),
            self._call_agent(COMPLIANCE_AGENT_PROMPT, agent_text),
            return_exceptions=True  # don't fail if one agent errors
        )

        # handle any agent failures gracefully
        agent_results = []
        for name, result in [("financial", financial), ("privacy", privacy),
                              ("legal", legal), ("compliance", compliance)]:
            if isinstance(result, Exception):
                agent_results.append({
                    "agent": name, "risk_score": 0,
                    "severity": "LOW", "issues": [], "clauses": []
                })
            else:
                agent_results.append(result)

        # ── Recommendation agent reads all 4 outputs ──────────────────
        rec_input = json.dumps(agent_results, indent=2)
        recommendation = await self._call_agent(
            RECOMMENDATION_AGENT_PROMPT, rec_input
        )

        # ── Build final response ──────────────────────────────────────
        # convert agent clauses into RiskFlag format for existing schema
        flags = []
        risk_type_map = {
            "financial": "AUTO_RENEWAL",
            "privacy": "DATA_SHARING",
            "legal": "ARBITRATION",
            "compliance": "THIRD_PARTY"
        }
        for agent in agent_results:
            for clause in agent.get("clauses", [])[:2]:
                flags.append(RiskFlag(
                    clause=clause.get("text", ""),
                    risk_type=risk_type_map.get(agent["agent"], "THIRD_PARTY"),
                    explanation=clause.get("explanation", ""),
                    severity=agent.get("severity", "LOW")
                ))

        return AnalysisResult(
            url=url,
            risk_level=recommendation.get("overall_risk", "MEDIUM"),
            summary=recommendation.get("summary", [])[:3],
            flags=flags,
            cached=False,
            # store full agent results for the new dashboard UI
            agent_scores={
                "financial": financial.get("risk_score", 0) if not isinstance(financial, Exception) else 0,
                "privacy":   privacy.get("risk_score", 0)   if not isinstance(privacy, Exception)   else 0,
                "legal":     legal.get("risk_score", 0)      if not isinstance(legal, Exception)      else 0,
                "compliance":compliance.get("risk_score", 0) if not isinstance(compliance, Exception) else 0,
            },
            trust_score=recommendation.get("trust_score", 50),
            recommendation=recommendation.get("recommendation", ""),
            major_concerns=recommendation.get("major_concerns", [])
        )