"""Finding: the result of one check, with everything needed to understand and repeat it."""
from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from ulpin3d.validation.decision import Decision


@dataclass
class ExplainObject:
    tier: str                                   # T0 to T4
    predicate: str                              # the rule, for example T2_NO_OVERLAP
    status: str                                 # PASS, WARN, FAIL or UNVERIFIABLE
    rid_a: str
    rid_b: Optional[str] = None
    magnitude: float = 0.0                      # the measured value
    unit: str = ""
    limit: Optional[float] = None
    sigma: Optional[float] = None               # standard error of the value
    probability: Optional[float] = None         # probability that the rule is met
    smallest_provable: Optional[float] = None   # smallest violation this evidence could prove
    sigma_needed: Optional[float] = None        # standard error that would settle an open case
    recommendation: str = ""
    data_provenance: str = "SYNTHETIC"
    evidence_class: str = "NONE"
    plan_version: str = ""
    finding_id: str = field(default_factory=lambda: f"FINDING-{uuid.uuid4().hex[:12].upper()}")
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def create_finding(tier: str, predicate: str, status: str, rid_a: str, rid_b: Optional[str] = None,
                   magnitude: float = 0.0, recommendation: str = "", **extra: Any) -> ExplainObject:
    return ExplainObject(tier, predicate, status, rid_a, rid_b, round(float(magnitude), 4),
                         recommendation=recommendation, **extra)


def from_decision(tier: str, predicate: str, decision: Decision, rid_a: str, rid_b: Optional[str] = None,
                  text: str = "", **extra: Any) -> ExplainObject:
    """Finding of a measured rule. `text` says what was measured; the decision adds what follows from it."""
    def rounded(v: Optional[float]) -> Optional[float]:
        return None if v is None else round(float(v), 4)
    return ExplainObject(tier, predicate, decision.status, rid_a, rid_b, rounded(decision.value) or 0.0,
                         limit=rounded(decision.limit), sigma=rounded(decision.sigma), probability=rounded(decision.p_met),
                         smallest_provable=rounded(decision.smallest_provable), sigma_needed=rounded(decision.sigma_needed),
                         recommendation=f"{text} {decision.explain(extra.get('unit', ''))}".strip(), **extra)
