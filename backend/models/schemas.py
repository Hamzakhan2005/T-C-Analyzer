from pydantic import BaseModel, HttpUrl, field_validator
from typing import Literal
from enum import Enum

class RiskType(str, Enum):
    DATA_SHARING = "DATA_SHARING"
    AUTO_RENEWAL = "AUTO_RENEWAL"
    LIABILITY_WAIVER = "LIABILITY_WAIVER"
    ARBITRATION = "ARBITRATION"
    ACCOUNT_TERMINATION = "ACCOUNT_TERMINATION"
    THIRD_PARTY = "THIRD_PARTY"
    DATA_DELETION = "DATA_DELETION"

class RiskFlag(BaseModel):
    clause: str
    risk_type: RiskType
    explanation: str
    severity: Literal["HIGH", "MEDIUM", "LOW"]

class AnalyzeRequest(BaseModel):
    url: str
    text: str

    @field_validator("text")
    @classmethod
    def text_not_empty(cls, v):
        if len(v.strip()) < 100:
            raise ValueError("Text too short — must be at least 100 characters")
        if len(v) > 100_000:
            raise ValueError("Text too long — max 100,000 characters")
        return v.strip()

class AnalysisResult(BaseModel):
    url:            str
    risk_level:     Literal["HIGH", "MEDIUM", "LOW"]
    summary:        list[str]
    flags:          list[RiskFlag]
    cached:         bool = False
    word_count:     int  = 0
    # new agentic fields
    trust_score:    int  = 0
    recommendation: str  = ""
    major_concerns: list[str] = []
    agent_scores:   dict = {}

class AnalyzeResponse(BaseModel):
    success: bool
    data: AnalysisResult | None = None
    error: str | None = None
    duration_ms: int | None = None

class HistoryItem(BaseModel):
    id: str
    url: str
    risk_level: str
    created_at: str
    summary: list[str]

class HistoryResponse(BaseModel):
    success: bool
    data: list[HistoryItem] = []