"""Registry: permanent IDs, versions of their geometry, evidence, results and a hash-chained log, in SQLite.

Everything that belongs together is written in one transaction. Each version and each log entry holds the hash of the
one before it, so an edit, an insertion or a deletion in the middle can be found. The chain cannot stop someone who
rewrites it from that point on; `identity/checkpoint.py` covers that case.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, Iterator, List, Optional, Sequence

from ulpin3d.identity.grammar import CROCKFORD_BASE32, new_public_id
from ulpin3d.identity.placement import degrees, geographic_box

GENESIS_HASH = "0" * 64
HASH_VERSION = 2

SCHEMA = """
CREATE TABLE IF NOT EXISTS objects (
    rid TEXT PRIMARY KEY,
    cls TEXT NOT NULL,
    ulpin14 TEXT NOT NULL,
    bld_seq TEXT NOT NULL,
    seq TEXT NOT NULL,
    parent_rid TEXT,
    issuer_node_id TEXT NOT NULL,
    birth_ts TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN (
        'ALLOCATED', 'ACTIVE', 'REVISED', 'SUPERSEDED', 'MERGED', 'SPLIT', 'DEMOLISHED', 'DISPUTED')),
    data_provenance TEXT NOT NULL CHECK(data_provenance IN (
        'REAL', 'PROXY', 'SYNTHETIC', 'REAL-FOREIGN', 'REAL-OWN')),
    legal_basis_status TEXT DEFAULT 'ASSUMED',
    jurisdiction TEXT DEFAULT 'IN_MH',
    public_id TEXT);
CREATE TABLE IF NOT EXISTS binding_versions (
    version_id INTEGER PRIMARY KEY AUTOINCREMENT,
    rid TEXT NOT NULL REFERENCES objects(rid),
    version_num INTEGER NOT NULL,
    nk_digest TEXT NOT NULL,
    nk_locator TEXT NOT NULL,
    nk_json TEXT DEFAULT '{}',
    sa_json TEXT NOT NULL,
    geometry_json TEXT NOT NULL,
    plan_version TEXT NOT NULL,
    evidence_class TEXT NOT NULL,
    sigma_json TEXT DEFAULT '{}',
    sign_off TEXT,
    prev_hash TEXT NOT NULL,
    this_hash TEXT NOT NULL,
    hash_version INTEGER DEFAULT 1,
    created_at TEXT NOT NULL,
    min_x REAL, min_y REAL, min_z REAL, max_x REAL, max_y REAL, max_z REAL,
    sanctioned_carpet_area_sqm REAL,
    private_area_sqm REAL,
    UNIQUE(rid, version_num));
CREATE TABLE IF NOT EXISTS observations (
    observation_id INTEGER PRIMARY KEY AUTOINCREMENT,
    rid TEXT NOT NULL REFERENCES objects(rid),
    evidence_class TEXT NOT NULL,
    source TEXT NOT NULL,
    geometry_json TEXT NOT NULL,
    sigma_json TEXT NOT NULL,
    data_provenance TEXT NOT NULL,
    created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS validations (
    rid TEXT NOT NULL REFERENCES objects(rid),
    version_num INTEGER NOT NULL,
    status TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (rid, version_num));
CREATE TABLE IF NOT EXISTS audit_log (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    rid TEXT NOT NULL,
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    finding_id TEXT,
    payload_json TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    this_hash TEXT NOT NULL,
    created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS spans (
    span_id INTEGER PRIMARY KEY AUTOINCREMENT,
    rid TEXT NOT NULL REFERENCES objects(rid),
    spanned_ulpin TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lineage_edges (
    edge_id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_rid TEXT NOT NULL,
    target_rid TEXT NOT NULL,
    edge_type TEXT NOT NULL CHECK(edge_type IN ('SUPERSEDES', 'SPLIT_FROM', 'MERGED_INTO', 'CHILD_OF')),
    created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS legacy_index (
    id_system TEXT NOT NULL,
    legacy_value TEXT NOT NULL,
    rid TEXT NOT NULL REFERENCES objects(rid),
    created_at TEXT NOT NULL,
    PRIMARY KEY (id_system, legacy_value));
CREATE INDEX IF NOT EXISTS idx_objects_building ON objects(ulpin14, bld_seq, cls);
CREATE UNIQUE INDEX IF NOT EXISTS idx_objects_public ON objects(public_id);
CREATE INDEX IF NOT EXISTS idx_observations_rid ON observations(rid);
CREATE INDEX IF NOT EXISTS idx_audit_rid ON audit_log(rid);
CREATE INDEX IF NOT EXISTS idx_audit_finding ON audit_log(finding_id);
CREATE INDEX IF NOT EXISTS idx_lineage_src ON lineage_edges(source_rid);
CREATE INDEX IF NOT EXISTS idx_lineage_tgt ON lineage_edges(target_rid);
CREATE INDEX IF NOT EXISTS idx_legacy_rid ON legacy_index(rid);
CREATE VIRTUAL TABLE IF NOT EXISTS spatial_index USING rtree(version_id, min_x, max_x, min_y, max_y, min_z, max_z);
"""

LATEST = "b.version_num = (SELECT MAX(v.version_num) FROM binding_versions v WHERE v.rid = b.rid)"


@dataclass
class BindingVersion:
    version_id: int
    rid: str
    version_num: int
    nk_digest: str
    nk_locator: str
    prev_hash: str
    this_hash: str
    created_at: str


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# Everything in a version that must not change unnoticed.
_HASHED = ("rid", "version_num", "nk_digest", "nk_locator", "nk_json", "sa_json", "geometry_json", "plan_version",
           "evidence_class", "sigma_json", "sign_off", "sanctioned_carpet_area_sqm", "private_area_sqm", "created_at")


def version_hash(prev_hash: str, row: Any) -> str:
    return _sha(prev_hash + json.dumps([row[k] for k in _HASHED], separators=(",", ":"), ensure_ascii=False))


def _version_hash_v1(row: Any) -> str:
    """Hash used before 2026-12-24. It did not cover the position error, the approved area or the signature."""
    return _sha(f"{row['prev_hash']}|{row['rid']}|{row['version_num']}|{row['nk_digest']}|{row['nk_locator']}|"
                f"{_sha(row['geometry_json'])}|{row['plan_version']}|{row['evidence_class']}|{row['created_at']}")


def audit_hash(prev_hash: str, rid: str, action: str, actor: str, finding_id: Optional[str], payload_json: str,
               created_at: str) -> str:
    return _sha(f"{prev_hash}|{rid}|{action}|{actor}|{finding_id or ''}|{payload_json}|{created_at}")


class RegistryStore:
    def __init__(self, db_path: str = "registry.db", read_only: bool = False):
        self.db_path = db_path
        self.read_only = False  # an older database is upgraded first
        self._local = threading.local()
        with self._connection() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            old = conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'binding_versions'").fetchone() is not None \
                and not any(c["name"] == "nk_json" for c in conn.execute("PRAGMA table_info(binding_versions)"))
            if old:
                conn.execute("ALTER TABLE binding_versions ADD COLUMN nk_json TEXT DEFAULT '{}'")
                conn.execute("ALTER TABLE binding_versions ADD COLUMN hash_version INTEGER DEFAULT 1")
                conn.execute("ALTER TABLE binding_versions ADD COLUMN private_area_sqm REAL")
            columns = [c["name"] for c in conn.execute("PRAGMA table_info(objects)")]
            if columns and "public_id" not in columns:
                conn.execute("ALTER TABLE objects ADD COLUMN public_id TEXT")
            conn.executescript(SCHEMA)
            nameless = conn.execute("SELECT rid, issuer_node_id FROM objects WHERE public_id IS NULL").fetchall()
            if nameless:
                with self.transaction():
                    conn.executemany("UPDATE objects SET public_id = ? WHERE rid = ?", [(new_public_id(r["issuer_node_id"]), r["rid"]) for r in nameless])
            if old:  # boxes without a map anchor were stored in metres next to boxes in degrees
                conn.execute("DELETE FROM spatial_index WHERE version_id IN (SELECT version_id FROM binding_versions "
                             "WHERE json_extract(geometry_json, '$.origin') IS NULL)")
                conn.execute("UPDATE binding_versions SET min_x = NULL, max_x = NULL, min_y = NULL, max_y = NULL "
                             "WHERE json_extract(geometry_json, '$.origin') IS NULL")
        self.close()
        self.read_only = read_only

    # ------------------------------------------------------------------ connections
    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        """The connection of this thread. It stays open: closing the last one would copy the write-ahead log each time."""
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(self.db_path, timeout=30.0, isolation_level=None)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA synchronous = NORMAL")
            conn.execute("PRAGMA foreign_keys = ON")
            if self.read_only:
                conn.execute("PRAGMA query_only = ON")
            self._local.conn = conn
        yield conn

    def close(self) -> None:
        """Close the connection of this thread."""
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
            self._local.conn = None

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        """All writes inside happen together or not at all.

        The write lock is taken first, so two writers can never read the same "last" sequence or hash.
        """
        with self._connection() as conn:
            if conn.in_transaction:
                yield conn
                return
            conn.execute("BEGIN IMMEDIATE")
            try:
                yield conn
                conn.execute("COMMIT")
            except BaseException:
                conn.execute("ROLLBACK")
                raise

    # ------------------------------------------------------------------ writing
    def next_sequence(self, ulpin14: str, bld_seq: str, cls: str) -> str:
        """Next free number of a class in a building, as five Crockford base-32 characters."""
        with self._connection() as conn:
            last = conn.execute("SELECT MAX(seq) AS s FROM objects WHERE ulpin14 = ? AND bld_seq = ? AND cls = ?",
                                (ulpin14, bld_seq, cls)).fetchone()["s"]
        n = 0
        for ch in last or "0":
            n = n * 32 + CROCKFORD_BASE32.index(ch)
        n += 1
        if n >= 32 ** 5:
            raise ValueError("this building has no free numbers left for this class")
        return "".join(CROCKFORD_BASE32[(n >> (5 * k)) & 31] for k in range(4, -1, -1))

    def insert_object(self, rid: str, cls: str, ulpin14: str, bld_seq: str, seq: str, issuer_node_id: str,
                      data_provenance: str, parent_rid: Optional[str] = None, status: str = "ALLOCATED",
                      legal_basis_status: str = "ASSUMED", spans: Optional[List[str]] = None,
                      jurisdiction: str = "IN_MH") -> str:
        """Returns the public ID of the new object."""
        public_id = new_public_id(issuer_node_id)
        with self.transaction() as conn:
            conn.execute("INSERT INTO objects (rid, cls, ulpin14, bld_seq, seq, parent_rid, issuer_node_id, birth_ts, "
                         "status, data_provenance, legal_basis_status, jurisdiction, public_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                         (rid, cls, ulpin14, bld_seq, seq, parent_rid, issuer_node_id, _now(), status, data_provenance,
                          legal_basis_status, jurisdiction, public_id))
            conn.executemany("INSERT INTO spans (rid, spanned_ulpin) VALUES (?, ?)", [(rid, s) for s in spans or []])
        return public_id

    def append_binding_version(self, rid: str, nk_digest: str, nk_locator: str, sa_cover: Sequence[str],
                               geometry_json: str, plan_version: str, evidence_class: str,
                               sigma_dict: Optional[Dict[str, Any]] = None, sign_off: Optional[str] = None,
                               sanctioned_carpet_area_sqm: Optional[float] = None,
                               nk_parameters: Optional[Dict[str, Any]] = None,
                               private_area_sqm: Optional[float] = None) -> BindingVersion:
        geometry = json.loads(geometry_json)
        box = geographic_box(geometry) if geometry.get("vertices") else None
        with self.transaction() as conn:
            last = conn.execute("SELECT version_num, this_hash FROM binding_versions WHERE rid = ? "
                                "ORDER BY version_num DESC LIMIT 1", (rid,)).fetchone()
            row = {"rid": rid, "version_num": last["version_num"] + 1 if last else 1, "nk_digest": nk_digest,
                   "nk_locator": nk_locator, "nk_json": json.dumps(nk_parameters or {}),
                   "sa_json": json.dumps(list(sa_cover)), "geometry_json": geometry_json, "plan_version": plan_version,
                   "evidence_class": evidence_class, "sigma_json": json.dumps(sigma_dict or {}), "sign_off": sign_off,
                   "sanctioned_carpet_area_sqm": sanctioned_carpet_area_sqm, "private_area_sqm": private_area_sqm,
                   "created_at": _now(),
                   "prev_hash": last["this_hash"] if last else GENESIS_HASH, "hash_version": HASH_VERSION}
            row["this_hash"] = version_hash(row["prev_hash"], row)
            if box:
                row.update(zip(("min_x", "max_x", "min_y", "max_y", "min_z", "max_z"), box))
            version_id = conn.execute(f"INSERT INTO binding_versions ({', '.join(row)}) "
                                      f"VALUES ({', '.join('?' * len(row))})", tuple(row.values())).lastrowid
            conn.execute("UPDATE objects SET status = 'ACTIVE' WHERE rid = ? AND status = 'ALLOCATED'", (rid,))
            if box:
                conn.execute("INSERT INTO spatial_index VALUES (?,?,?,?,?,?,?)", (version_id, *box))
        return BindingVersion(version_id, rid, row["version_num"], nk_digest, nk_locator, row["prev_hash"],
                              row["this_hash"], row["created_at"])

    def insert_observation(self, rid: str, evidence_class: str, source: str, geometry: Dict[str, Any],
                           sigma: Dict[str, Any], data_provenance: str) -> int:
        """Store what a survey saw. The registered geometry does not change."""
        with self.transaction() as conn:
            return conn.execute(
                "INSERT INTO observations (rid, evidence_class, source, geometry_json, sigma_json, data_provenance, "
                "created_at) VALUES (?,?,?,?,?,?,?)", (rid, evidence_class, source, json.dumps(geometry),
                                                       json.dumps(sigma), data_provenance, _now())).lastrowid

    def observations(self, rid: str) -> List[Dict[str, Any]]:
        """Survey evidence for an object, newest first."""
        with self._connection() as conn:
            rows = conn.execute("SELECT * FROM observations WHERE rid = ? ORDER BY observation_id DESC", (rid,)).fetchall()
        return [{**{k: r[k] for k in ("observation_id", "evidence_class", "source", "data_provenance", "created_at")},
                 "geometry": json.loads(r["geometry_json"]), "sigma": json.loads(r["sigma_json"])} for r in rows]

    def save_validation(self, rid: str, version_num: int, status: str, result: Dict[str, Any]) -> None:
        with self.transaction() as conn:
            conn.execute("INSERT OR REPLACE INTO validations VALUES (?,?,?,?,?)",
                         (rid, version_num, status, json.dumps(result), _now()))

    def insert_legacy_id(self, id_system: str, legacy_value: str, rid: str) -> None:
        with self.transaction() as conn:
            conn.execute("INSERT OR REPLACE INTO legacy_index VALUES (?,?,?,?)", (id_system, legacy_value, rid, _now()))

    def insert_lineage_edge(self, source_rid: str, target_rid: str, edge_type: str) -> None:
        with self.transaction() as conn:
            conn.execute("INSERT INTO lineage_edges (source_rid, target_rid, edge_type, created_at) VALUES (?,?,?,?)",
                         (source_rid, target_rid, edge_type, _now()))

    def append_audit_log(self, rid: str, action: str, actor: str, payload: Dict[str, Any],
                         finding_id: Optional[str] = None) -> str:
        payload_json, created_at = json.dumps(payload, sort_keys=True), _now()
        with self.transaction() as conn:
            last = conn.execute("SELECT this_hash FROM audit_log ORDER BY log_id DESC LIMIT 1").fetchone()
            prev = last["this_hash"] if last else GENESIS_HASH
            this = audit_hash(prev, rid, action, actor, finding_id, payload_json, created_at)
            conn.execute("INSERT INTO audit_log (rid, action, actor, finding_id, payload_json, prev_hash, this_hash, "
                         "created_at) VALUES (?,?,?,?,?,?,?,?)",
                         (rid, action, actor, finding_id, payload_json, prev, this, created_at))
        return this

    # ------------------------------------------------------------------ reading
    def resolve_by_legacy(self, id_system: str, legacy_value: str) -> Optional[str]:
        with self._connection() as conn:
            row = conn.execute("SELECT rid FROM legacy_index WHERE id_system = ? AND legacy_value = ?",
                               (id_system, legacy_value)).fetchone()
        return row["rid"] if row else None

    def get_legacy_ids_for_rid(self, rid: str) -> List[Dict[str, str]]:
        with self._connection() as conn:
            return [dict(r) for r in conn.execute("SELECT id_system, legacy_value FROM legacy_index WHERE rid = ?", (rid,))]

    def by_public_id(self, public_id: str) -> Optional[Dict[str, Any]]:
        """What anybody may know about an object: nothing that leads to the place, the people or the shape."""
        with self._connection() as conn:
            r = conn.execute("SELECT public_id, cls, status, issuer_node_id, birth_ts, data_provenance FROM objects WHERE public_id = ?",
                             (public_id,)).fetchone()
        return dict(r) if r else None

    def resolve_rid(self, rid: str, include_geometry: bool = False) -> Optional[Dict[str, Any]]:
        """Current state of an object, or None."""
        with self._connection() as conn:
            obj = conn.execute("SELECT * FROM objects WHERE rid = ?", (rid,)).fetchone()
            if not obj:
                return None
            version = conn.execute("SELECT * FROM binding_versions WHERE rid = ? ORDER BY version_num DESC LIMIT 1",
                                   (rid,)).fetchone()
            spans = [r["spanned_ulpin"] for r in conn.execute("SELECT spanned_ulpin FROM spans WHERE rid = ?", (rid,))]
        out = {"rid": rid, "public_id": obj["public_id"], "cls": obj["cls"], "status": obj["status"], "parent_rid": obj["parent_rid"],
               "parent_ulpin": obj["ulpin14"], "current_parcel_ulpin": obj["ulpin14"], "bld_seq": obj["bld_seq"],
               "issuer_node_id": obj["issuer_node_id"], "birth_ts": obj["birth_ts"],
               "data_provenance": obj["data_provenance"], "legal_basis_status": obj["legal_basis_status"],
               "jurisdiction": obj["jurisdiction"], "legacy_ids": self.get_legacy_ids_for_rid(rid), "spans": spans,
               "current_nk": {"digest": version["nk_digest"] if version else None,
                              "locator": version["nk_locator"] if version else None,
                              "version": version["version_num"] if version else 0}}
        if version:
            out |= {"nk_parameters": json.loads(version["nk_json"] or "{}"), "sigma": json.loads(version["sigma_json"]),
                    "evidence_class": version["evidence_class"], "plan_version": version["plan_version"]}
            out |= {k: version[k] for k in ("sanctioned_carpet_area_sqm", "private_area_sqm") if version[k] is not None}
            if include_geometry:
                out["geometry"] = json.loads(version["geometry_json"])
                out["sa_cover"] = json.loads(version["sa_json"])
        return out

    def get_lineage(self, rid: str) -> Dict[str, Any]:
        """All versions of an object, with a check of their hash chain."""
        with self._connection() as conn:
            rows = conn.execute("SELECT * FROM binding_versions WHERE rid = ? ORDER BY version_num", (rid,)).fetchall()
            edges = conn.execute("SELECT source_rid, target_rid, edge_type, created_at FROM lineage_edges "
                                 "WHERE source_rid = ? OR target_rid = ? ORDER BY edge_id", (rid, rid)).fetchall()
        valid, prev = True, GENESIS_HASH
        for r in rows:
            computed = version_hash(prev, r) if r["hash_version"] == HASH_VERSION else _version_hash_v1(r)
            valid &= r["prev_hash"] == prev and r["this_hash"] == computed
            prev = r["this_hash"]
        keys = ("version_num", "nk_digest", "nk_locator", "plan_version", "evidence_class", "sign_off", "prev_hash",
                "this_hash", "created_at")
        return {"rid": rid, "chain_integrity_valid": valid, "version_count": len(rows),
                "versions": [{k: r[k] for k in keys} for r in rows], "lineage_edges": [dict(e) for e in edges]}

    def list_audit_entries(self, rid: str, action_prefix: Optional[str] = None, limit: int = 200) -> List[Dict[str, Any]]:
        """Log entries of an object, newest first."""
        with self._connection() as conn:
            rows = conn.execute("SELECT * FROM audit_log WHERE rid = ? AND action LIKE ? ORDER BY log_id DESC LIMIT ?",
                                (rid, (action_prefix or "") + "%", limit)).fetchall()
        return [_log_entry(r) for r in rows]

    def get_audit_log_finding(self, finding_id: str) -> Optional[Dict[str, Any]]:
        with self._connection() as conn:
            row = conn.execute("SELECT * FROM audit_log WHERE finding_id = ? LIMIT 1", (finding_id,)).fetchone()
        return _log_entry(row) if row else None

    def audit_hashes(self) -> List[str]:
        """Hashes of all log entries in order."""
        with self._connection() as conn:
            return [r["this_hash"] for r in conn.execute("SELECT this_hash FROM audit_log ORDER BY log_id")]

    def verify_audit_chain(self) -> Dict[str, Any]:
        """Recompute the log. Finds any entry that was changed, inserted or removed without rebuilding the rest."""
        prev, count = GENESIS_HASH, 0
        with self._connection() as conn:
            for r in conn.execute("SELECT * FROM audit_log ORDER BY log_id"):
                count += 1
                computed = audit_hash(r["prev_hash"], r["rid"], r["action"], r["actor"], r["finding_id"],
                                      r["payload_json"], r["created_at"])
                if r["prev_hash"] != prev or r["this_hash"] != computed:
                    return {"valid": False, "entries": count, "first_invalid_log_id": r["log_id"],
                            "reason": "broken link" if r["prev_hash"] != prev else "hash mismatch"}
                prev = r["this_hash"]
        return {"valid": True, "entries": count, "first_invalid_log_id": None, "head": prev}

    def search_cover(self, min_lon: float, min_lat: float, min_h: float, max_lon: float, max_lat: float, max_h: float,
                     cls_filter: Optional[List[str]] = None, provenance_filter: Optional[List[str]] = None,
                     limit: int = 1000) -> List[Dict[str, Any]]:
        """Objects in a box of longitude, latitude and height. Objects without a place on the map are not included."""
        sql = ("SELECT o.rid, o.cls, o.data_provenance, o.status, o.parent_rid, o.issuer_node_id, o.jurisdiction, "
               "o.legal_basis_status, b.version_num, b.min_x, b.max_x, b.min_y, b.max_y, b.min_z, b.max_z, "
               "COALESCE(c.status, 'NOT_ASSESSED') AS validation_status "
               "FROM spatial_index s JOIN binding_versions b ON b.version_id = s.version_id "
               "JOIN objects o ON o.rid = b.rid "
               "LEFT JOIN validations c ON c.rid = b.rid AND c.version_num = b.version_num "
               "WHERE s.max_x >= ? AND s.min_x <= ? AND s.max_y >= ? AND s.min_y <= ? AND s.max_z >= ? AND s.min_z <= ? "
               f"AND {LATEST}")
        params: List[Any] = [min_lon, max_lon, min_lat, max_lat, min_h, max_h]
        for column, wanted in (("o.cls", cls_filter), ("o.data_provenance", provenance_filter)):
            if wanted:
                sql += f" AND {column} IN ({','.join('?' * len(wanted))})"
                params += wanted
        with self._connection() as conn:
            return [dict(r) for r in conn.execute(sql + " LIMIT ?", (*params, limit))]

    def near(self, geometry: Dict[str, Any], ulpin14: str, bld_seq: str, classes: Sequence[str], margin_m: float = 1.0,
             exclude: str = "") -> List[Dict[str, Any]]:
        """Registered objects near a geometry, with their own geometry.

        On the map this is a box search. Without a place on the map, only objects of the same building can be compared.
        """
        box = geographic_box(geometry)
        if box:
            dx, dy = degrees(margin_m, box[2])
            where = ("spatial_index s JOIN binding_versions b ON b.version_id = s.version_id JOIN objects o ON o.rid = b.rid "
                     "WHERE s.max_x >= ? AND s.min_x <= ? AND s.max_y >= ? AND s.min_y <= ? AND s.max_z >= ? AND s.min_z <= ?")
            params = [box[0] - dx, box[1] + dx, box[2] - dy, box[3] + dy, box[4] - margin_m, box[5] + margin_m]
        else:
            where = ("objects o JOIN binding_versions b ON b.rid = o.rid "
                     "WHERE o.ulpin14 = ? AND o.bld_seq = ? AND b.min_x IS NULL")
            params = [ulpin14, bld_seq]
        with self._connection() as conn:
            rows = conn.execute(f"SELECT o.rid, o.cls, b.geometry_json, b.sigma_json, b.nk_digest, b.nk_json FROM {where} "
                                f"AND o.rid <> ? AND o.cls IN ({','.join('?' * len(classes))}) AND {LATEST}",
                                (*params, exclude, *classes)).fetchall()
        return [{"rid": r["rid"], "cls": r["cls"], "geometry": json.loads(r["geometry_json"]),
                 "sigma": json.loads(r["sigma_json"]), "nk_digest": r["nk_digest"],
                 "nk_parameters": json.loads(r["nk_json"] or "{}")} for r in rows]

    def ancestors(self, rid: str) -> List[str]:
        """Parents, grandparents and so on, nearest first."""
        with self._connection() as conn:
            return [r["rid"] for r in conn.execute(
                "WITH RECURSIVE up(rid, depth) AS (SELECT parent_rid, 1 FROM objects WHERE rid = ? UNION "
                "SELECT o.parent_rid, depth + 1 FROM objects o JOIN up ON o.rid = up.rid WHERE depth < 20) "
                "SELECT rid FROM up WHERE rid IS NOT NULL ORDER BY depth", (rid,))]

    def building_objects(self, ulpin14: str, bld_seq: str, cls: str) -> List[str]:
        with self._connection() as conn:
            return [r["rid"] for r in conn.execute("SELECT rid FROM objects WHERE ulpin14 = ? AND bld_seq = ? AND cls = ? "
                                                   "ORDER BY seq", (ulpin14, bld_seq, cls))]


def _log_entry(r: sqlite3.Row) -> Dict[str, Any]:
    return {"log_id": r["log_id"], "rid": r["rid"], "action": r["action"], "actor": r["actor"],
            "finding_id": r["finding_id"], "payload": json.loads(r["payload_json"]), "this_hash": r["this_hash"],
            "created_at": r["created_at"]}
