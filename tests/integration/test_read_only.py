"""A read-only server answers questions, and no request changes what it stores."""
import os
import pathlib
import sqlite3
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

import ulpin3d.api.main as api
from ulpin3d.api.access import CALCULATIONS, read_only
from ulpin3d.identity.registry import RegistryStore

ROOT = pathlib.Path(__file__).resolve().parents[2]
BOX = {"extents": [10.0, 8.0, 3.0]}
STOREY = {"rooms": [{"room_id": "a", "polygon": [[0, 0], [4, 0], [4, 4], [0, 4]]}, {"room_id": "b", "polygon": [[4.1, 0], [8, 0], [8, 4], [4.1, 4]]}]}


def stored(path):
    with sqlite3.connect(path) as conn:
        return list(conn.iterdump())


def write_requests():
    """Method and path of everything the server offers that is not a read."""
    return {(method.upper(), path) for path, methods in api.app.openapi()["paths"].items() for method in methods if method != "get"}


@pytest.fixture
def server(tmp_path, monkeypatch):
    """A server with one registered object that has since been made read-only."""
    path = str(tmp_path / "r.db")
    monkeypatch.delenv("ULPIN_READ_ONLY", raising=False)
    monkeypatch.setattr(api, "_REGISTRY_STORE", RegistryStore(path))
    monkeypatch.setattr(api, "_ALLOCATOR", None)
    client = TestClient(api.app)
    rid = client.post("/allocate", json={"parent_ulpin": "SYNTHETIC0001A", "building_seq": "B0001", "cls": "U", "data_provenance": "SYNTHETIC",
                                         "geometry": BOX}).json()["rid"]
    before = client.get(f"/validate/{rid}").json()
    monkeypatch.setenv("ULPIN_READ_ONLY", "1")
    monkeypatch.setenv("REGISTRY_DB_PATH", path)
    monkeypatch.setattr(api, "_REGISTRY_STORE", None)
    return client, rid, path, before


def test_every_write_request_is_refused_except_the_named_calculations(server):
    client, rid, path, _ = server
    was = stored(path)
    requests = write_requests()
    assert len(requests) > 10 and CALCULATIONS <= {p for _, p in requests}
    for method, route in requests:
        r = client.request(method, route.format(rid=rid, job_id="x"), json={})
        assert (r.status_code == 403) == (route not in CALCULATIONS), (method, route, r.status_code)
    assert client.post("/a/route/that/somebody/adds/later", json={}).status_code == 403
    assert stored(path) == was


def test_questions_are_still_answered_and_nothing_is_stored(server):
    client, rid, path, before = server
    was = stored(path)
    checked = client.get(f"/validate/{rid}").json()
    assert checked["overall_status"] == before["overall_status"]
    assert [t["status"] for t in checked["tier_results"]] == [t["status"] for t in before["tier_results"]]
    finding = checked["tier_results"][0]["findings"][0]["finding_id"]
    assert client.get(f"/explain/{finding}").status_code == 200
    assert client.post("/verify", json={"rid": rid, "geometry": BOX}).json()["result"] == "MATCH"
    assert client.post("/units/propose", json=STOREY).status_code == 200
    assert client.get(f"/resolve/{rid}").status_code == client.get(f"/lineage/{rid}").status_code == client.get("/audit/verify").status_code == 200
    assert stored(path) == was


def test_the_database_itself_refuses_to_write(server):
    """The second lock: it holds even for a route that is a read by name and writes all the same."""
    _, rid, path, _ = server
    store = api.get_registry_store()
    with pytest.raises(sqlite3.OperationalError, match="readonly"):
        store.append_audit_log(rid, "TEST", "nobody", {})


def test_a_browser_may_read_the_reason(server):
    client, *_ = server
    r = client.post("/allocate", json={}, headers={"Origin": "https://example.org"})
    assert r.status_code == 403 and "read-only" in r.json()["detail"] and r.headers["access-control-allow-origin"] == "*"
    assert client.get("/health").json()["read_only"] is True


def test_a_typing_error_does_not_open_the_server(monkeypatch):
    monkeypatch.setenv("ULPIN_READ_ONLY", "ture")
    with pytest.raises(ValueError, match="ULPIN_READ_ONLY"):
        read_only()
    with pytest.raises(ValueError, match="ULPIN_READ_ONLY"), TestClient(api.app):
        pass


@pytest.mark.parametrize("setting, expected", [(None, "1"), ("0", "0")])
def test_hosting_is_read_only_unless_somebody_decides_otherwise(tmp_path, setting, expected):
    env = {k: v for k, v in os.environ.items() if k != "ULPIN_READ_ONLY"} | ({"ULPIN_READ_ONLY": setting} if setting else {})
    fake = tmp_path / "uvicorn"
    fake.write_text('#!/bin/sh\necho "$ULPIN_READ_ONLY"\n')
    fake.chmod(0o755)
    started = subprocess.run(["bash", "start.sh"], cwd=ROOT, env=env | {"PATH": f"{tmp_path}:{env['PATH']}"}, capture_output=True, text=True, check=True)
    assert started.stdout.strip() == expected
    assert "bash start.sh" in (ROOT / "Procfile").read_text() and "bash start.sh" in (ROOT / "nixpacks.toml").read_text()
    code = "import os, backend.api.main; print(os.environ['ULPIN_READ_ONLY'])"
    old = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, capture_output=True, text=True, check=True)
    assert old.stdout.strip().splitlines()[-1] == expected
