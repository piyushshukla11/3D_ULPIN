"""What an examiner reads has to name the unit: "0.41" alone could be metres or square metres."""
import pytest

from ulpin3d.validation.decision import cannot_decide, decide_within
from ulpin3d.validation.explain import from_decision


@pytest.mark.parametrize("unit", ["m", "m²"])
def test_an_open_case_names_the_unit(unit):
    finding = from_decision("T3", "T3_TOP_HEIGHT", decide_within(0.30, 0.15, 0.14), "x", text="It is too high.", unit=unit)
    assert finding.status == "UNVERIFIABLE"
    assert f"Only a violation of 0.41 {unit} or more could be proven" in finding.recommendation
    assert f"A standard error of 0.091 {unit} would settle it." in finding.recommendation


def test_other_answers_stay_as_they_are():
    assert decide_within(0.30, 0.15, 0.03).explain("m") == "The rule is broken with more than 99.9% probability."
    assert decide_within(0.0, 0.15, None).explain("m") == "The measurement error is not recorded."
    assert cannot_decide("No plan.").explain("m") == "No plan."
