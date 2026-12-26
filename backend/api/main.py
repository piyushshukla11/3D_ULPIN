"""Forwards to ulpin3d.api.main so that `uvicorn backend.api.main:app` keeps working.

Hosting dashboards may still use that command, so it is read-only by default, like start.sh. On your own computer use run.sh.
"""
import os
import pathlib
import sys

os.environ.setdefault("ULPIN_READ_ONLY", "1")
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "src"))

from ulpin3d.api.main import app  # noqa: E402,F401
