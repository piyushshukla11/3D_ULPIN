"""High-end mode needs the build of ONNX Runtime that fits the driver, and the CUDA libraries that pip installed with it."""
import importlib.util
from pathlib import Path

import pytest

from ulpin3d.compute import models


@pytest.mark.parametrize("driver, wanted", [("580.65.06\n", "onnxruntime-gpu[cuda,cudnn]"), ("595.45.04\n595.45.04\n", "onnxruntime-gpu[cuda,cudnn]"),
                                            ("550.54.15\n", "onnxruntime-gpu[cuda,cudnn]<1.27")])
def test_the_runtime_fits_the_driver(driver, wanted):
    """The newest build needs CUDA 13. With an older driver it would find no card and High-end mode would refuse to run."""
    spec = importlib.util.spec_from_file_location("nvidia_runtime", Path(__file__).resolve().parents[2] / "scripts" / "nvidia_runtime.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.requirement(driver) == wanted
    with pytest.raises(ValueError):
        module.requirement("no driver")


def test_the_libraries_are_loaded_before_the_card_is_used(monkeypatch):
    import onnxruntime
    calls = []
    monkeypatch.setattr(onnxruntime, "preload_dlls", lambda: calls.append("libraries"), raising=False)
    monkeypatch.setattr(models, "providers", lambda device: calls.append(device) or [("CPUExecutionProvider", {})])
    network = str(models.MODELS / "units" / "network.onnx")
    models._session.cache_clear()
    try:
        with pytest.raises(RuntimeError, match="does not start"):
            models._session(network, "cuda")
        models._session(network, "cpu")
    finally:
        models._session.cache_clear()
    assert calls == ["libraries", "cuda", "cpu"]
