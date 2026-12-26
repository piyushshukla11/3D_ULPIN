"""Security-relevant configuration of the API and the repository."""
import re
import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from ulpin3d.api.main import app

REPO = Path(__file__).resolve().parents[2]


def test_cors_allows_origins_without_credentials():
    client = TestClient(app)
    r = client.options("/health", headers={"Origin": "https://evil.example",
                                           "Access-Control-Request-Method": "GET"})
    assert r.headers.get("access-control-allow-origin") == "*"
    assert "access-control-allow-credentials" not in r.headers


def test_no_cesium_or_jwt_tokens_in_tracked_files():
    """Searches every file. An earlier version named folders that had since been moved, and so skipped the whole server."""
    files = subprocess.run(["git", "ls-files", "-z"], cwd=REPO, capture_output=True, text=True, check=True).stdout.split("\0")
    files = [f for f in files if f and (REPO / f).is_file()]
    token = re.compile(rb"eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}")
    assert {"src/ulpin3d/api/main.py", "frontend/index.html", "progress.md"} <= set(files)
    assert [f for f in files if token.search((REPO / f).read_bytes())] == []
