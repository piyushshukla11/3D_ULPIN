"""Decide whether a rule is met when the measurement has an error.

Every check that compares a measured value with a limit goes through this module, so that "pass" always means the
same thing. The rule follows JCGM 106:2012 (probability of conformity) with three outcomes:

    PASS          the rule is met with at least 95% probability
    FAIL          a violation is proven with at least 95% probability
    UNVERIFIABLE  the evidence cannot tell

A common shortcut accepts any deviation smaller than two standard errors. That rewards bad sensors: the larger the
error, the easier it is to pass. Here a large error can only lead to UNVERIFIABLE.

Each decision also says what the evidence is worth:
* `smallest_provable`: the smallest violation it would find with 90% certainty. This is Baarda's minimal detectable
  bias, known from geodesy, applied to a legal or planning limit.
* `sigma_needed`: for an open case, the standard error a new survey would need to settle it, if it measured the
  same value.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from statistics import NormalDist
from typing import Any, Dict, Iterable, Optional

_N = NormalDist()
P_PASS = 0.95      # probability needed for a pass
P_FAIL = 0.05      # a violation counts as proven when the rule could be met with at most this probability
POWER = 0.90       # how surely the smallest provable violation would be found


@dataclass(frozen=True)
class Decision:
    status: str
    p_met: Optional[float]                    # probability that the rule is met; None when it cannot be computed
    value: Optional[float]
    limit: Optional[float]
    sigma: Optional[float]                    # standard error of the value; 0 for exact design data
    smallest_provable: Optional[float]
    sigma_needed: Optional[float]
    reason: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    def explain(self, unit: str = "") -> str:
        """The reason, and for an open case what the survey could prove and what would settle it."""
        if self.status != "UNVERIFIABLE" or self.smallest_provable is None:
            return self.reason
        unit = f" {unit}" if unit else ""
        text = f"{self.reason} Only a violation of {self.smallest_provable:.2f}{unit} or more could be proven with this survey."
        if self.sigma_needed:
            needed = f"{self.sigma_needed:.2g}" if self.sigma_needed < 1 else f"{self.sigma_needed:.1f}"
            text += f" A standard error of {needed}{unit} would settle it."
        return text


def smallest_provable(sigma: float, p_fail: float = P_FAIL, power: float = POWER) -> float:
    """Smallest excess over a limit that ends in FAIL with probability `power`."""
    return (_N.inv_cdf(1 - p_fail) + _N.inv_cdf(power)) * sigma


def _percent(p: float) -> str:
    return "more than 99.9%" if p > 0.9995 else f"{p:.1%}"


def cannot_decide(reason: str) -> Decision:
    """The check did not run, or ran without what it needs."""
    return Decision("UNVERIFIABLE", None, None, None, None, None, None, reason)


def _judge(value: float, limit: float, sigma: float, p_met: float, p_broken: float, needed: Optional[float],
           p_pass: float, p_fail: float) -> Decision:
    provable = smallest_provable(sigma, p_fail)
    if p_met >= p_pass:
        return Decision("PASS", p_met, value, limit, sigma, provable, None, f"The rule is met with {_percent(p_met)} probability.")
    if p_broken >= 1 - p_fail:
        return Decision("FAIL", p_met, value, limit, sigma, provable, None,
                        f"The rule is broken with {_percent(p_broken)} probability.")
    return Decision("UNVERIFIABLE", p_met, value, limit, sigma, provable, needed, "The evidence cannot tell.")


def _unusable(value: Optional[float], limit: float, sigma: Optional[float]) -> Optional[Decision]:
    if value is None:
        return cannot_decide("There is no measured value.")
    if sigma is None:
        return Decision("UNVERIFIABLE", None, value, limit, None, None, None, "The measurement error is not recorded.")
    if sigma < 0:
        raise ValueError("a standard error cannot be negative")
    return None


def _exact(value: float, limit: float, met: bool) -> Decision:
    return Decision("PASS" if met else "FAIL", float(met), value, limit, 0.0, 0.0, None,
                    "Exact comparison: the rule is " + ("met." if met else "broken."))


def decide(value: Optional[float], limit: float, sigma: Optional[float], *, at_least: bool = False,
           p_pass: float = P_PASS, p_fail: float = P_FAIL) -> Decision:
    """Rule `value <= limit`, or `value >= limit` with `at_least=True`.

    `sigma` is the standard error of the value. Use 0 only for exact values such as a comparison of two plans,
    and None when the error is unknown: an unknown error can never end in a pass.
    """
    problem = _unusable(value, limit, sigma)
    if problem:
        return problem
    margin = value - limit if at_least else limit - value
    if sigma == 0:
        return _exact(value, limit, margin >= 0)
    p = _N.cdf(margin / sigma)
    quantile = _N.inv_cdf(p_pass) if margin > 0 else _N.inv_cdf(1 - p_fail)
    return _judge(value, limit, sigma, p, 1 - p, abs(margin) / quantile or None, p_pass, p_fail)


def decide_within(deviation: Optional[float], tolerance: float, sigma: Optional[float], *,
                  p_pass: float = P_PASS, p_fail: float = P_FAIL) -> Decision:
    """Rule `|deviation| <= tolerance`.

    A violation must be proven on one side: too much or too little. The probability of lying inside a narrow band is
    small for every imprecise sensor, so on its own it proves nothing.
    """
    problem = _unusable(deviation, tolerance, sigma)
    if problem:
        return problem
    if sigma == 0:
        return _exact(deviation, tolerance, abs(deviation) <= tolerance)

    def inside(s: float) -> float:
        return _N.cdf((tolerance - deviation) / s) - _N.cdf((-tolerance - deviation) / s)

    size = abs(deviation)
    needed: Optional[float] = None
    if size > tolerance:
        needed = (size - tolerance) / _N.inv_cdf(1 - p_fail)
    elif size < tolerance:
        low, high = 0.0, tolerance
        for _ in range(40):
            middle = (low + high) / 2
            low, high = (middle, high) if inside(middle) >= p_pass else (low, middle)
        needed = low or None
    return _judge(deviation, tolerance, sigma, inside(sigma), 1 - _N.cdf((tolerance - size) / sigma), needed, p_pass, p_fail)


_ORDER = ("FAIL", "WARN", "UNVERIFIABLE", "PASS")


def overall(statuses: Iterable[str]) -> str:
    """One status for several checks. A pass needs every check to pass; nothing checked is never a pass."""
    found = set(statuses)
    return next((s for s in _ORDER if s in found), "UNVERIFIABLE")
