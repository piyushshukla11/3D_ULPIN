"""
3D ULPIN REST API Service
The requests are described in docs/specification/api.md.
"""
import os
import logging

from shapely.geometry import Polygon

from ulpin3d import __version__
from ulpin3d.paths import ROOT

# Read .env before any module that looks at the environment at import time
# (CORS_ORIGINS, NODEODM_URL, ULPIN_* settings). Real environment variables win.
try:
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env", override=False)
except ImportError:  # python-dotenv is in requirements.txt; tolerate its absence
    pass

import trimesh
import numpy as np
from contextlib import asynccontextmanager
from typing import Optional, List, Any, Literal

from fastapi import FastAPI, HTTPException, Query, Path, status
from fastapi.responses import RedirectResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from ulpin3d.api.access import ReadOnlyGuard, read_only
from ulpin3d.api.schemas import (
    AllocateRequest, AllocateResponse, PublicResponse, StoreyRequest, ProposeResponse, ProposedUnitModel,
    ResolveResponse, CurrentNK, LegacyId, StatutoryAnchorModel,
    VerifyRequest, VerifyResponse, ObserveRequest, ObserveResponse,
    LineageResponse, VersionRecord, LineageEdge,
    CoverResponse, CoverFeature, GeoJSON3DFeature, GeoJSON3DProperties,
    ValidateResponse, TierResult, EvidenceSufficiency, GeometryModel
)
from ulpin3d.compute.models import PHOTO_MODELS
from ulpin3d.compute.modes import MODES, detect_hardware, resolve, why_not_high
from ulpin3d.delineation.units import H3Delineator
from ulpin3d.evidence.sigma_propagation import PositionError
from ulpin3d.identity.grammar import is_public_id
from ulpin3d.identity.registry import RegistryStore
from ulpin3d.identity.ict import ict_evaluate
from ulpin3d.identity.allocator import AlreadyRegistered, ULPIN3DAllocator
from ulpin3d.identity.natural_key import VERSION, compute_nk
from ulpin3d.identity.placement import placed_mesh
from ulpin3d.rights.cityjson import export_record
from ulpin3d.rights.export import CLASS_NAME, ExportBuilding, to_cityjson, to_ifc, to_ladm
from ulpin3d.rights.rrr_model import RRRStore
from ulpin3d.rights.statutes import get_statutory_anchor
from ulpin3d.solids import SolidError, to_solid
from ulpin3d.validation.decision import overall
from ulpin3d.validation.explain import ExplainObject
from ulpin3d.validation.service import TIERS, ObjectChecker


from collections import OrderedDict
from threading import RLock

class FindingsCache:
    """Thread-safe bounded LRU cache for validation ExplainObjects."""
    def __init__(self, maxsize: int = 5000):
        self._maxsize = maxsize
        self._cache: OrderedDict[str, ExplainObject] = OrderedDict()
        self._lock = RLock()

    def get(self, key: str, default: Any = None) -> Any:
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
            return default

    def __getitem__(self, key: str) -> ExplainObject:
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
            raise KeyError(key)

    def __setitem__(self, key: str, value: ExplainObject) -> None:
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
            self._cache[key] = value
            if len(self._cache) > self._maxsize:
                self._cache.popitem(last=False)

    def __contains__(self, key: str) -> bool:
        with self._lock:
            return key in self._cache

    def __len__(self) -> int:
        with self._lock:
            return len(self._cache)

    def clear(self) -> None:
        with self._lock:
            self._cache.clear()


# Global singleton stores
_REGISTRY_STORE: Optional[RegistryStore] = None
_RRR_STORE: Optional[RRRStore] = None
_ALLOCATOR: Optional[ULPIN3DAllocator] = None
_FINDINGS_CACHE: FindingsCache = FindingsCache(maxsize=5000)


def get_registry_store() -> RegistryStore:
    global _REGISTRY_STORE
    if _REGISTRY_STORE is None:
        db_path = os.getenv("REGISTRY_DB_PATH", "registry.db")
        _REGISTRY_STORE = RegistryStore(db_path=db_path, read_only=read_only())
    return _REGISTRY_STORE


def get_rrr_store() -> RRRStore:
    global _RRR_STORE
    if _RRR_STORE is None:
        db_path = os.getenv("RRR_DB_PATH", "rrr.db")
        _RRR_STORE = RRRStore(db_path=db_path)
    return _RRR_STORE


def get_allocator() -> ULPIN3DAllocator:
    global _ALLOCATOR
    if _ALLOCATOR is None:
        _ALLOCATOR = ULPIN3DAllocator(store=get_registry_store())
    return _ALLOCATOR


def geometry_to_mesh(geom: GeometryModel) -> trimesh.Trimesh:
    """Triangle mesh of a request, as sent. Raises 422 when it is not a closed solid; nothing is repaired or invented."""
    if geom.vertices is not None and geom.faces is not None:
        mesh = trimesh.Trimesh(np.array(geom.vertices, dtype=np.float64), np.array(geom.faces, dtype=np.int64), process=True)
    else:
        mesh = trimesh.creation.box(extents=geom.extents)
    try:
        to_solid(mesh, mesh.bounds[0])
    except (SolidError, ValueError) as e:
        raise HTTPException(status_code=422, detail=f"The geometry was refused: {e}")
    return mesh


@asynccontextmanager
async def lifespan(app: FastAPI):
    read_only()  # stops here when the setting has a typing error
    # Startup: ensure stores are initialized
    get_registry_store()
    get_rrr_store()
    get_allocator()
    if _jobs_startup is not None:
        try:
            _jobs_startup()
        except Exception as exc:  # noqa: BLE001 - jobs must not block the API from starting
            logging.getLogger("tesseract").warning("photogrammetry job startup failed: %s", exc)
    yield
    # Shutdown


app = FastAPI(
    title="Tesseract — 3D Cadastral REST API",
    version=__version__,
    description="Proposed 3D identifiers for property units, and checks that say what the evidence can prove. IDs are not official ULPINs.",
    lifespan=lifespan
)

# CORS: the frontend sends no cookies or auth headers, so credentials stay off.
# "*" with credentials on would let any website make credentialed calls.
# Restrict origins in production with CORS_ORIGINS="https://app.example.org,https://other".
app.add_middleware(ReadOnlyGuard)  # inside CORS, so that a browser may read the refusal
_cors_origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# Legacy & prototype compatibility stores
try:
    from ulpin3d.api.demo.store import BUILDINGS_DB, PARCELS_DB
    from ulpin3d.api.demo.prototype_id import generate_prototype_3d_id
    HAS_LEGACY_STORE = True
except ImportError:
    HAS_LEGACY_STORE = False
    BUILDINGS_DB, PARCELS_DB = {}, {}

# Topology validation engine
try:
    from ulpin3d.reconstruction.photogrammetry.validation.engine import TopologyValidationEngine
    validation_engine = TopologyValidationEngine()
except ImportError:
    validation_engine = None

# Isolated Photogrammetry & Drone Ingestion Module (mounted as sub-routers)
try:
    from ulpin3d.reconstruction.photogrammetry.api.routes import router as photogrammetry_router
    app.include_router(photogrammetry_router)
except ImportError as exc:
    logging.getLogger("tesseract").warning("demo drone routes unavailable: %s", exc)

try:
    from ulpin3d.reconstruction.photogrammetry.api.jobs_routes import router as photogrammetry_jobs_router
    from ulpin3d.reconstruction.photogrammetry.api.jobs_routes import startup as _jobs_startup
    app.include_router(photogrammetry_jobs_router)
except ImportError as exc:
    _jobs_startup = None
    logging.getLogger("tesseract").warning(
        "photogrammetry jobs API unavailable (pip install -r requirements.txt): %s", exc)


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/docs")


class ExaminerActionRequest(BaseModel):
    building_id: str = Field(..., min_length=1, max_length=120)
    action: Literal["ACCEPT", "REJECT", "OVERRIDE"]
    examiner: str = Field(..., min_length=2, max_length=80)
    note: str = Field("", max_length=2000)
    finding_id: Optional[str] = Field(None, max_length=200)
    tier: Optional[str] = Field(None, max_length=8)


@app.post("/api/examiner/actions", status_code=201, summary="Record an examiner decision on a finding")
def record_examiner_action(req: ExaminerActionRequest):
    """Appends the decision to the hash-chained audit log. Overrides need a justification."""
    if req.action == "OVERRIDE" and len(req.note.strip()) < 10:
        raise HTTPException(status_code=422, detail="A statutory override needs a justification of at least 10 characters")
    store = get_registry_store()
    this_hash = store.append_audit_log(
        rid=req.building_id, action=f"EXAMINER_{req.action}", actor=req.examiner.strip(),
        payload={"note": req.note.strip(), "tier": req.tier}, finding_id=req.finding_id)
    return store.list_audit_entries(req.building_id, "EXAMINER_", limit=1)[0] | {"this_hash": this_hash}


@app.get("/api/examiner/actions", summary="Examiner decisions recorded for a building")
def list_examiner_actions(building_id: str = Query(..., min_length=1, max_length=120)):
    return get_registry_store().list_audit_entries(building_id, "EXAMINER_")


@app.get("/api/compute", summary="Normal or High-end mode: what this server has and what it would use")
def compute_mode(requested: Literal["auto", "normal", "high"] = Query("auto", description="The mode a job would ask for")):
    """The browser draws the globe with its own graphics card; this answer is only about the server."""
    return {"choice": resolve(requested).to_dict(), "can_run_high": not why_not_high(detect_hardware()),
            "obstacle": why_not_high(detect_hardware()), "hardware": detect_hardware().to_dict(),
            "survey_worker_uses_gpu": os.environ.get("NODEODM_GPU") == "1",
            "modes": [{"id": m.id, "label": m.label, "summary": m.summary, "photo_model": m.photo_model,
                       "photo_model_installed": PHOTO_MODELS[m.photo_model].path.exists()} for m in MODES.values()]}


@app.get("/audit/verify", summary="Verify the hash-chained audit log")
def verify_audit_log():
    """Recomputes every audit-log hash; reports the first row that was altered, if any."""
    return get_registry_store().verify_audit_chain()


@app.get("/health", summary="Health check endpoint")
def health_check():
    return {
        "status": "ok",
        "service": "3d-ulpin-backend",
        "version": __version__,
        "cadastral_registry": "active",
        "read_only": read_only(),
        "endpoints": [
            "/units/propose", "/allocate", "/resolve/{rid}", "/public/{public_id}", "/verify", "/lineage/{rid}",
            "/cover", "/explain/{finding_id}", "/validate/{rid}", "/observe/{rid}",
            "/export/{ulpin14}/{building_seq}", "/api/compute",
            "/api/drone/surveys", "/api/drone/process",
            "/api/drone/profiles", "/api/drone/hardware", "/api/drone/jobs"
        ]
    }

if HAS_LEGACY_STORE:
    @app.get("/api/buildings")
    def get_buildings(city: str = Query("bengaluru", description="City code (bengaluru, mumbai, netherlands, singapore)")):
        normalized_city = city.lower()
        return BUILDINGS_DB.get(normalized_city, [])

    @app.get("/api/buildings/{building_id}")
    def get_building_by_id(building_id: str):
        for city_buildings in BUILDINGS_DB.values():
            for b in city_buildings:
                if b["building_id"] == building_id:
                    return b
        raise HTTPException(status_code=404, detail=f"Building '{building_id}' not found")

    @app.get("/api/buildings/{building_id}/export", summary="Export a building record in an open format")
    def export_building(building_id: str, format: Literal["cityjson", "ladm"] = Query("cityjson")):
        """Only recorded data is exported. A record without an outline gives 409 instead of an invented shape."""
        try:
            return export_record(get_building_by_id(building_id), format)
        except LookupError as e:
            raise HTTPException(status_code=409, detail=str(e))

    @app.get("/api/search")
    def search_buildings(city: str = Query("bengaluru"), q: str = Query("", description="Search term")):
        normalized_city = city.lower()
        buildings = BUILDINGS_DB.get(normalized_city, [])
        if not q:
            return buildings
        query = q.lower()
        matches = [
            b for b in buildings
            if query in b["name"].lower()
            or query in b["building_id"].lower()
            or query in b.get("prototype_3d_id", "").lower()
        ]
        return matches

    @app.get("/api/validation/{building_id}")
    def get_validation_report(building_id: str):
        for city_buildings in BUILDINGS_DB.values():
            for b in city_buildings:
                if b["building_id"] == building_id:
                    return b.get("validation_checks", [])
        raise HTTPException(status_code=404, detail=f"Building '{building_id}' not found")

    @app.get("/api/parcels")
    def get_parcels(city: str = Query("bengaluru")):
        normalized_city = city.lower()
        return PARCELS_DB.get(normalized_city, [])

    @app.post("/api/identifiers/generate")
    def generate_id(country: str, city: str, building_ref: str, height: float, floor_count: int, is_underground: bool = False):
        identifier = generate_prototype_3d_id(
            country_code=country,
            city_code=city,
            building_ref=building_ref,
            height=height,
            floor_count=floor_count,
            is_underground=is_underground
        )
        return {"prototype_3d_id": identifier}


    @app.post("/api/validation/run")
    def run_topology_validation(building_id: str):
        """Run full 3D topology validation on any building in the database."""
        found_building = None
        city_found = "bengaluru"
        for c_name, c_buildings in BUILDINGS_DB.items():
            for b in c_buildings:
                if b["building_id"] == building_id:
                    found_building = b
                    city_found = c_name
                    break
            if found_building:
                break

        if not found_building:
            raise HTTPException(status_code=404, detail=f"Building '{building_id}' not found")

        parent_parcel_id = found_building.get("parent_parcel_id")
        parcels = PARCELS_DB.get(city_found, [])
        matched_parcel = next((p for p in parcels if p.get("parcel_id") == parent_parcel_id), None)

        report = validation_engine.validate_building_volume(found_building, matched_parcel)
        return report


# ------------------------------------------------------------------------------ registry
@app.post("/units/propose", response_model=ProposeResponse, summary="Which rooms of a storey form a flat?")
def propose_units(req: StoreyRequest):
    """When the plan names the flat of every private room, the plan decides. Otherwise a model makes a proposal, which a person has to approve."""
    for r in req.rooms:
        shape = Polygon(r.polygon)
        if not shape.is_valid or shape.area < 0.1:
            raise HTTPException(status_code=422, detail=f"Room '{r.room_id}' is not a simple polygon")
    if len({r.room_id for r in req.rooms}) != len(req.rooms):
        raise HTTPException(status_code=422, detail="Two rooms have the same room_id")
    level = {"level_no": req.level_no, "level_name": str(req.level_no), "z_bottom": req.z_bottom, "height": req.height, "rooms": [
        {"room_id": r.room_id, "room_type": "UNIT", "label": r.label, "polygon": r.polygon, "area_sqm": Polygon(r.polygon).area,
         "assigned_unit": r.assigned_unit} for r in req.rooms]}
    if req.doors is not None:
        level["doors"] = req.doors
    units = H3Delineator.delineate_level(level)
    by_model = any(u.source != "plan" for u in units)
    return ProposeResponse(needs_approval=by_model, units=[ProposedUnitModel(
        unit_id=u.unit_id, kind=u.cls, rooms=u.rooms, outline=[[round(v, 3) for v in p] for p in u.polygon], floor_area_m2=u.floor_area_m2,
        proposed_by="plan" if u.source == "plan" else "model", confidence=u.confidence,
        geometry=GeometryModel(vertices=u.mesh.vertices.round(4).tolist(), faces=u.mesh.faces.tolist())) for u in units],
        note="A model proposed these units. It was trained on Swiss homes and never measured on Indian plans. A person has to approve them."
        if by_model else "The plan itself names these units.")


@app.post("/allocate", response_model=AllocateResponse, status_code=status.HTTP_201_CREATED,
          summary="Register an object and give it a permanent ID")
def allocate_rid(req: AllocateRequest):
    """Refuses shapes that are not closed solids (422) and shapes that are already registered in this place (409)."""
    mesh = geometry_to_mesh(req.geometry)
    try:
        res = get_allocator().allocate(
            ulpin14=req.parent_ulpin, cls=req.cls, mesh=mesh, bld_seq=req.building_seq, parent_rid=req.parent_rid,
            issuer_node_id=req.issuer_node_id, data_provenance=req.data_provenance, plan_version=req.plan_version,
            evidence_class=req.evidence_refs[0] if req.evidence_refs else "NONE", spans=req.spans,
            jurisdiction=req.jurisdiction or "IN_MH", legacy_system=req.legacy_system, legacy_value=req.legacy_value,
            sanctioned_carpet_area_sqm=req.sanctioned_carpet_area_sqm, private_area_sqm=req.private_area_sqm,
            geo_anchor=req.geo_anchor, height_reference=req.height_reference, proposed_by=req.proposed_by, approved_by=req.approved_by,
            sigma=PositionError(**req.position_error.model_dump()).to_dict() if req.position_error else None)
    except AlreadyRegistered as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return AllocateResponse(rid=res.rid, public_id=res.public_id, nk_digest=res.nk_digest, nk_locator=res.nk_locator, ict_result=res.ict_result,
                            binding_record_hash=res.binding_record_hash, version=res.version)


def _registered(rid: str) -> dict:
    rec = get_registry_store().resolve_rid(rid, include_geometry=True)
    if not rec:
        raise HTTPException(status_code=404, detail=f"RID '{rid}' not found")
    return rec


@app.get("/resolve/{rid}", response_model=ResolveResponse, summary="Current state of a registered object")
def resolve_rid(
    rid: str = Path(..., description="The ID to look up"),
    include_geometry: bool = Query(False),
    legacy_system: Optional[str] = Query(None, description="Older ID system, for example CTS"),
    legacy_value: Optional[str] = Query(None, description="Value in that system"),
):
    if legacy_system and legacy_value:
        rid = get_registry_store().resolve_by_legacy(legacy_system, legacy_value) or rid
    rec = _registered(rid)
    anchor = get_statutory_anchor(rec["cls"], rec["jurisdiction"])
    return ResolveResponse(
        rid=rec["rid"], public_id=rec["public_id"], cls=rec["cls"], status=rec["status"], parent_rid=rec["parent_rid"], parent_ulpin=rec["parent_ulpin"],
        current_nk=CurrentNK(**rec["current_nk"]), current_parcel_ulpin=rec["current_parcel_ulpin"],
        data_provenance=rec["data_provenance"], legal_basis_status=rec["legal_basis_status"],
        jurisdiction=rec["jurisdiction"], statutory_anchor=StatutoryAnchorModel(**anchor.to_dict()),
        sanctioned_carpet_area_sqm=rec.get("sanctioned_carpet_area_sqm"),
        legacy_ids=[LegacyId(**item) for item in rec["legacy_ids"]], spans=rec["spans"],
        geometry=rec.get("geometry") if include_geometry else None, issuer_node_id=rec["issuer_node_id"])


@app.get("/public/{public_id}", response_model=PublicResponse, summary="What anybody may know about an object")
def public_record(public_id: str):
    """Looks up a public ID. The answer never contains the parcel, the building, the place, the shape or any right."""
    public_id = public_id.strip().upper()
    if not is_public_id(public_id):
        raise HTTPException(status_code=422, detail="This is not a public ID. The check character does not fit, so there is probably a typing error.")
    r = get_registry_store().by_public_id(public_id)
    if r is None:
        raise HTTPException(status_code=404, detail="No object has this public ID")
    return PublicResponse(public_id=public_id, kind=CLASS_NAME[r["cls"]], status=r["status"], issued_by=r["issuer_node_id"],
                          issued_on=r["birth_ts"][:10], data_provenance=r["data_provenance"])


@app.post("/verify", response_model=VerifyResponse, summary="Is this geometry the registered object?")
def verify_geometry(req: VerifyRequest):
    """MATCH when the natural key is the same, using the grid stored with the object. Otherwise the shapes are compared."""
    rec = _registered(req.rid)
    registered, stored = rec["geometry"], rec.get("nk_parameters") or {}
    anchor = req.geo_anchor or registered.get("origin")
    mesh = geometry_to_mesh(req.geometry)
    digest = rec["current_nk"]["digest"]
    key = compute_nk(mesh, rec["cls"], anchor, f"{rec['parent_ulpin']}/{rec['bld_seq']}",
                     stored=stored if stored.get("version") == VERSION else None)
    common = {"computed_digest": key.digest, "registered_digest": digest, "key_margin_m": stored.get("margin_m")}
    candidate = {"vertices": mesh.vertices.tolist(), "faces": mesh.faces.tolist(), "origin": anchor}
    ict = ict_evaluate(placed_mesh(registered), placed_mesh(candidate), rec["cls"], rec["cls"])
    if ict.iou_3d is None:
        return VerifyResponse(result="UNVERIFIABLE", reason=ict.details["reason"], **common)
    common |= {"iou3d": ict.iou_3d, "centroid_shift_m": ict.centroid_shift}
    if key.digest == digest:
        return VerifyResponse(result="MATCH", reason="The natural key is the same.", **common)
    if ict.decision.value == "CONTINUE":
        return VerifyResponse(result="DRIFT", reason="The key differs, but the shapes share at least 90% of their volume.", **common)
    return VerifyResponse(result="NOT_SAME", reason=ict.details["reason"], **common)


@app.get("/lineage/{rid}", response_model=LineageResponse, summary="All versions of an object, hash-chained")
def get_lineage(rid: str = Path(..., description="The ID to inspect")):
    res = get_registry_store().get_lineage(rid)
    if not res["version_count"]:
        raise HTTPException(status_code=404, detail=f"No lineage found for RID '{rid}'")
    return LineageResponse(
        rid=rid, chain_valid=res["chain_integrity_valid"],
        versions=[VersionRecord(
            version=v["version_num"], nk_digest=v["nk_digest"], timestamp=v["created_at"], evidence_refs=[v["evidence_class"]],
            plan_version=v["plan_version"], prev_hash=v["prev_hash"], record_hash=v["this_hash"],
            sign_off={"examiner_id": v["sign_off"], "timestamp": v["created_at"]} if v["sign_off"] else None)
            for v in res["versions"]],
        lineage_edges=[LineageEdge(type=e["edge_type"], from_rid=e["source_rid"], to_rid=e["target_rid"],
                                   timestamp=e["created_at"]) for e in res["lineage_edges"]])


CLASS_COLORS = {
    "U": "#E8A048", "C": "#6DB56D", "P": "#8A8A8A", "A": "#9B59B6", "T": "#34495E",
    "I": "#E67E22", "E": "#4A8BD4", "S": "#27AE60", "B": "#2980B9", "L": "#16A085",
}


@app.get("/cover", response_model=CoverResponse, summary="Objects in a box on the map")
def get_cover(
    bbox: str = Query(..., description="min_lon,min_lat,min_h,max_lon,max_lat,max_h"),
    cls: Optional[str] = Query(None, description="Comma-separated class filter"),
    data_provenance: Optional[str] = Query(None, description="Comma-separated source label filter"),
    format: Literal["summary", "geojson_3d"] = Query("summary"),
    limit: int = Query(1000, ge=1, le=20000),
):
    """The status shown is the last stored result of `/validate`. An object that was never checked says NOT_ASSESSED."""
    try:
        min_lon, min_lat, min_h, max_lon, max_lat, max_h = (float(p) for p in bbox.split(","))
    except ValueError:
        raise HTTPException(status_code=422, detail="bbox must be 'min_lon,min_lat,min_h,max_lon,max_lat,max_h'")
    matches = get_registry_store().search_cover(
        min_lon, min_lat, min_h, max_lon, max_lat, max_h, limit=limit,
        cls_filter=[c.strip() for c in cls.split(",")] if cls else None,
        provenance_filter=[p.strip() for p in data_provenance.split(",")] if data_provenance else None)
    features: List[Any] = []
    for m in matches:
        shared = {k: m[k] for k in ("rid", "cls", "data_provenance", "validation_status", "legal_basis_status")}
        if format == "summary":
            features.append(CoverFeature(**shared))
            continue
        w, e, s, n = (round(m[k], 7) for k in ("min_x", "max_x", "min_y", "max_y"))
        features.append(GeoJSON3DFeature(
            properties=GeoJSON3DProperties(**shared, height=m["min_z"], extrudedHeight=m["max_z"],
                                           fill_color=CLASS_COLORS[m["cls"]], jurisdiction=m["jurisdiction"]),
            geometry={"type": "Polygon", "coordinates": [[[w, s], [e, s], [e, n], [w, n], [w, s]]]}))
    return CoverResponse(features=features, total_count=len(features))


# ------------------------------------------------------------------------------ checks
@app.get("/explain/{finding_id}", summary="One finding with everything behind it")
def get_explain_finding(finding_id: str = Path(..., description="Finding ID")):
    if finding_id in _FINDINGS_CACHE:
        return _FINDINGS_CACHE[finding_id].to_dict()
    entry = get_registry_store().get_audit_log_finding(finding_id)
    if entry:
        return entry["payload"]
    raise HTTPException(status_code=404, detail=f"Finding '{finding_id}' not found")


def _tier_result(result: dict) -> TierResult:
    return TierResult(tier=result["tier"], status=result["status"], findings=[f.to_dict() for f in result["findings"]])


@app.get("/validate/{rid}", response_model=ValidateResponse, summary="Run the checks T0 to T4 on an object")
def validate_rid(
    rid: str = Path(..., description="The ID to check"),
    tiers: str = Query(",".join(TIERS), description="Comma-separated tier list"),
):
    """Every requested tier reports. A check without the evidence it needs says UNVERIFIABLE and names what is missing.

    The result goes into the log, unless the server is read-only."""
    wanted = [t.strip().upper() for t in tiers.split(",") if t.strip()]
    if not wanted or set(wanted) - set(TIERS):
        raise HTTPException(status_code=422, detail=f"tiers must be a selection of {','.join(TIERS)}")
    store = get_registry_store()
    version = _registered(rid)["current_nk"]["version"]
    result = ObjectChecker(store, get_rrr_store(), rid).run(wanted)
    findings = [f for tier in result["tier_results"] for f in tier["findings"]]
    for f in findings:
        _FINDINGS_CACHE[f.finding_id] = f
    if not read_only():
        with store.transaction():
            for f in findings:
                store.append_audit_log(rid, f"VALIDATE_{f.tier}", "API", f.to_dict(), f.finding_id)
            if set(wanted) == set(TIERS):
                store.save_validation(rid, version, result["overall_status"], {t["tier"]: t["status"] for t in result["tier_results"]})
    return ValidateResponse(rid=rid, overall_status=result["overall_status"],
                            tier_results=[_tier_result(t) for t in result["tier_results"]],
                            evidence_sufficiency=EvidenceSufficiency(**result["evidence_sufficiency"]))


@app.post("/observe/{rid}", response_model=ObserveResponse, status_code=201, summary="Add survey evidence for an object")
def observe(req: ObserveRequest, rid: str = Path(..., description="The registered object the survey saw")):
    """Stores what a survey saw and compares it with the registered shape (T3). The registered shape does not change."""
    rec = _registered(rid)
    mesh = geometry_to_mesh(req.geometry)
    anchor = req.geo_anchor or rec["geometry"].get("origin")
    geometry = {"vertices": mesh.vertices.tolist(), "faces": mesh.faces.tolist()} | ({"origin": anchor} if anchor else {})
    store = get_registry_store()
    with store.transaction():
        number = store.insert_observation(rid, req.evidence_class, req.source, geometry,
                                          req.position_error.model_dump(), req.data_provenance)
        store.append_audit_log(rid, "OBSERVE", req.source, {"observation_id": number, "evidence_class": req.evidence_class,
                                                            "position_error": req.position_error.model_dump()})
    findings = ObjectChecker(store, get_rrr_store(), rid).t3(number)
    return ObserveResponse(observation_id=number, rid=rid, tier_result=_tier_result(
        {"tier": "T3", "status": overall(f.status for f in findings), "findings": findings}))


@app.get("/export/{ulpin14}/{building_seq}", summary="A registered building as CityJSON 2.0, IFC 4.3 or LADM classes")
def export_registered(ulpin14: str, building_seq: str, format: Literal["cityjson", "ifc", "ladm"] = Query("cityjson")):
    """Every object keeps its ID, and its natural key can be recomputed from the exported shape."""
    try:
        building = ExportBuilding.from_registry(get_registry_store(), ulpin14, building_seq)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    if format == "ifc":
        return Response(to_ifc(building).to_string(), media_type="application/x-step",
                        headers={"Content-Disposition": f'attachment; filename="{building.name}.ifc"'})
    if format == "ladm":
        rights = [x for o in building.of_class("U") for x in get_rrr_store().get_rights_for_rid(o.rid)]
        return to_ladm(building, rights)
    return to_cityjson(building)
