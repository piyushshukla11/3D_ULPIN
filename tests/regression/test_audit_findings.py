"""One test per audit finding. Each failed on the code before 24 December 2026.

The numbers A1 to A37 are explained in research/audit/README.md.
"""
import json
import math
import sqlite3

import ezdxf
import numpy as np
import pytest
import trimesh
from fastapi.testclient import TestClient
from shapely.geometry import Point, Polygon

import ulpin3d.api.main as api
from ulpin3d.delineation.units import H3Delineator
from ulpin3d.evidence.datum_transform import DatumTransformer, legacy_zone, utm_epsg
from ulpin3d.evidence.ifc_reader import IFCReader
from ulpin3d.evidence.lidar_reader import _estimate_resolution
from ulpin3d.evidence.plan_parser import DXFParser, IFCParser
from ulpin3d.evidence.plan_to_levels import PlanToLevels
from ulpin3d.identity.allocator import AlreadyRegistered, NeedsExaminer, ULPIN3DAllocator
from ulpin3d.identity.natural_key import compute_interior_point, compute_nk
from ulpin3d.identity.registry import RegistryStore
from ulpin3d.evidence.sigma_propagation import PositionError
from ulpin3d.simulation.sensor_sim import survey_outline
from ulpin3d.identity.spatial_address import compute_sa_cover, morton_encode_3d, sa_lookup
from ulpin3d.rights.export import ExportBuilding, to_cityjson, to_ifc
from ulpin3d.rights.rrr_model import RRRStore
from ulpin3d.rights.statutes import get_statutory_anchor, register
from ulpin3d.simulation.building_gen import generate_bz1_hero_tower, generate_mz1_hero_tower
from ulpin3d.simulation.defect_injector import GENERATORS, DefectInjector, DefectType
from ulpin3d.solids import overlap
from ulpin3d.validation.decision import decide, decide_within
from ulpin3d.validation.t3_reconciliation import T3ReconciliationValidator
from ulpin3d.validation.t4_admin import private_area, undivided_shares

ANCHOR = [72.825, 18.9925, 8.5]
AREA = "72.82,18.99,-50,72.83,19.0,200"


def box(size=(10, 8, 3), at=(0, 0, 0)):
    m = trimesh.creation.box(extents=size)
    m.apply_translation(np.asarray(at, float) + np.asarray(size) / 2)
    return m


def body(mesh, **extra):
    return {"parent_ulpin": "MH2700010001AA", "building_seq": "B0001", "cls": "U", "data_provenance": "SYNTHETIC",
            "geometry": {"vertices": mesh.vertices.tolist(), "faces": mesh.faces.tolist()}, "geo_anchor": ANCHOR, **extra}


@pytest.fixture
def client(tmp_path):
    before = api._REGISTRY_STORE, api._RRR_STORE, api._ALLOCATOR
    api._REGISTRY_STORE, api._RRR_STORE, api._ALLOCATOR = RegistryStore(str(tmp_path / "r.db")), RRRStore(str(tmp_path / "x.db")), None
    yield TestClient(api.app)
    api._REGISTRY_STORE, api._RRR_STORE, api._ALLOCATOR = before


def tiers(client, rid):
    d = client.get(f"/validate/{rid}").json()
    return d["overall_status"], {t["tier"]: t for t in d["tier_results"]}


# ---------------------------------------------------------------- API
@pytest.mark.parametrize("geometry", [
    {"coordinates": [[0, 0, 0]]}, {}, {"vertices": [[0, 0, 0]], "faces": []}, {"extents": [10, 10, 0]},
    {"vertices": box().vertices.tolist(), "faces": box().faces[2:].tolist()},
    {"vertices": box().vertices.tolist(), "faces": [[0, 1, 99]] * 4}])
def test_a01_a_shape_that_is_not_a_solid_gets_no_id(client, geometry):
    r = client.post("/allocate", json=body(box()) | {"geometry": geometry})
    assert r.status_code == 422
    assert client.get("/cover", params={"bbox": AREA}).json()["total_count"] == 0


def test_a02_every_tier_reports_and_overlaps_are_found(client):
    client.post("/allocate", json=body(box()))
    rid = client.post("/allocate", json=body(box(at=(5, 0, 0)))).json()["rid"]
    status, t = tiers(client, rid)
    assert status == "FAIL" and list(t) == ["T0", "T1", "T2", "T3", "T4"]
    assert t["T2"]["status"] == "FAIL" and t["T3"]["status"] == t["T4"]["status"] == "UNVERIFIABLE"
    assert "needs one of: E3, E4" in t["T3"]["findings"][0]["recommendation"]


def test_a02_survey_evidence_can_now_be_added_and_is_compared(client):
    rid = client.post("/allocate", json=body(box())).json()["rid"]
    seen = {"evidence_class": "E3", "source": "test scan", "data_provenance": "SYNTHETIC",
            "position_error": {"xy": 0.02, "z": 0.02, "datum_xy": 0.02, "datum_z": 0.02}}
    higher = box((10, 8, 3.6))
    r = client.post(f"/observe/{rid}", json=seen | {"geometry": {"vertices": higher.vertices.tolist(), "faces": higher.faces.tolist()}})
    assert {f["predicate"]: f["status"] for f in r.json()["tier_result"]["findings"]} == {
        "T3_BOTTOM_HEIGHT": "PASS", "T3_TOP_HEIGHT": "FAIL", "T3_OUTLINE": "PASS"}
    assert client.get(f"/resolve/{rid}", params={"include_geometry": True}).json()["geometry"]["volume"] == 240.0


def test_a03_answers_come_from_records(client):
    rid = client.post("/allocate", json=body(box())).json()["rid"]
    query = {"bbox": AREA, "format": "geojson_3d"}
    before = client.get("/cover", params=query).json()["features"][0]["properties"]
    assert (before["validation_status"], before["height"], before["extrudedHeight"]) == ("NOT_ASSESSED", 0.0, 3.0)
    status, _ = tiers(client, rid)
    assert client.get("/cover", params=query).json()["features"][0]["properties"]["validation_status"] == status
    lineage = client.get(f"/lineage/{rid}").json()
    assert lineage["versions"][0]["sign_off"] is None and lineage["chain_valid"] is True
    assert "confidence" not in client.post("/verify", json={"rid": rid, "geometry": body(box())["geometry"]}).json()
    tunnel = client.post("/allocate", json=body(box((30, 5, 5), (0, 0, -20)), cls="T")).json()["rid"]
    assert client.get(f"/resolve/{tunnel}").json()["legal_basis_status"] == "ASSUMED"


# ---------------------------------------------------------------- storeys, units, ranking
PLAN = [(f"L{i}", 3.0 * i) for i in range(10)]


def test_a04_missing_floors_are_named_and_an_offset_is_one_finding():
    results, _ = T3ReconciliationValidator.match_levels(PLAN, [3.0 * i for i in range(10) if i not in (4, 5, 6)], 0.03, 0.03)
    assert [r.plan_level_id for r in results if r.status == "MISSING"] == ["L4", "L5", "L6"]
    _, findings = T3ReconciliationValidator.match_levels(PLAN, [3.0 * i + 0.6 for i in range(10)], 0.03, 0.05)
    assert [f.predicate for f in findings if f.status != "PASS"] == ["T3_BUILDING_OFFSET"]


def test_a05_extra_floors_are_named():
    results, findings = T3ReconciliationValidator.match_levels(PLAN, [3.0 * i for i in range(12)], 0.03, 0.03)
    assert [r.z_observed for r in results if r.status == "EXTRA"] == [30.0, 33.0]
    assert sum(f.predicate == "T3_EXTRA_LEVEL" and f.status == "FAIL" for f in findings) == 2


def test_a06_no_confidence_is_claimed_without_evidence():
    """Eight equal rooms without labels, walls or doors: the old code called them one flat with 95% confidence."""
    def room(i):
        x, y = 5 * (i % 4), 5 * (i // 4)
        return {"room_id": f"r{i}", "room_type": "UNIT", "area_sqm": 25.0, "assigned_unit": None,
                "polygon": [[x, y], [x + 5, y], [x + 5, y + 5], [x, y + 5], [x, y]]}
    level = {"level_no": 1, "level_name": "x", "z_bottom": 0.0, "height": 3.0, "rooms": [room(i) for i in range(8)]}
    units = H3Delineator.delineate_level(level)
    assert {(u.source, u.confidence) for u in units} == {("model", None)}
    named = H3Delineator.delineate_level(level | {"rooms": [r | {"assigned_unit": f"F{i // 4}"} for i, r in enumerate(level["rooms"])]})
    assert [(u.source, u.confidence, len(u.rooms)) for u in named] == [("plan", None, 4)] * 2


# ---------------------------------------------------------------- identity
def test_a08_the_key_depends_on_shape_and_place_only():
    a = box()
    top = [i for i, n in enumerate(a.face_normals) if n[2] > 0.9]
    shared = set(a.faces[top[0]]) & set(a.faces[top[1]])
    (p,), (q,) = (set(a.faces[i]) - shared for i in top)
    s, t = shared
    faces = a.faces.copy()
    faces[top[0]], faces[top[1]] = [p, s, q], [q, t, p]
    other_diagonal = trimesh.Trimesh(a.vertices, faces, process=False)
    other_diagonal.fix_normals()
    assert compute_nk(a).digest == compute_nk(other_diagonal).digest == compute_nk(a.subdivide()).digest
    assert compute_nk(a, geo_anchor=ANCHOR).digest != compute_nk(a, geo_anchor=[77.5946, 12.9716, 920]).digest


def test_a08_a_new_survey_gives_the_same_key_and_a_real_change_does_not():
    rng = np.random.default_rng(0)
    corners = np.array([(0, 0), (11.3, 0), (11.3, 4.2), (6.1, 4.2), (6.1, 9.7), (0, 9.7)])

    def flat(outline, low=3.0, high=6.05):
        m = trimesh.creation.extrude_polygon(Polygon(outline), high - low)
        m.apply_translation([0, 0, low])
        return m
    key = compute_nk(flat(corners), geo_anchor=ANCHOR)
    again = lambda m: compute_nk(m, geo_anchor=ANCHOR, stored=key.parameters()).digest == key.digest  # noqa: E731
    for _ in range(50):
        seen = survey_outline(corners, PositionError(0.05, 0.05, 0.0, 0.0), rng)
        assert again(flat(seen, 3.0 + rng.normal(0, 0.05), 6.05 + rng.normal(0, 0.05)))
    assert again(flat(np.roll(corners, 2, axis=0))) and again(flat(corners[::-1]))      # drawn from another corner, or the other way round
    wider = corners.copy()
    wider[1:3, 0] += 0.4
    assert not again(flat(wider)) and not again(flat(corners, 3.0, 6.45)) and not again(flat(corners + [0.4, 0.0]))


def test_a09_the_address_covers_everything_or_says_so():
    big = box((28, 24, 3.4))
    full = compute_sa_cover(big, levels=[1.0])
    assert len(full) == 28 * 24 * 4 and full.complete
    partial = compute_sa_cover(big, levels=[10.0, 1.0], max_cells=100)
    assert (partial.levels, partial.skipped, partial.complete) == ((10.0,), (1.0,), False)


def test_a10_the_interior_point_is_inside():
    shape = Polygon([(0, 0), (12, 0), (12, 3), (3, 3), (3, 12), (0, 12)])
    x, y, z = compute_interior_point(trimesh.creation.extrude_polygon(shape, 3.0))
    assert shape.contains(Point(x, y)) and 0 < z < 3


# ---------------------------------------------------------------- simulation, exports, import
@pytest.mark.parametrize("size", [0.02, 0.10, 0.75])
def test_a12_defects_have_exactly_the_size_they_claim(size):
    plan = generate_bz1_hero_tower()
    high, _ = DefectInjector.inject_height_error(plan, size)
    assert max(v.mesh.bounds[1, 2] for v in high.get_by_class("L")) - max(v.mesh.bounds[1, 2] for v in plan.get_by_class("L")) \
        == pytest.approx(size)
    wide, manifest = DefectInjector.inject_overlap(plan, size)
    left = next(v for v in wide.volumes if v.label == manifest.target_label)
    reach = max(overlap(left.mesh, v.mesh).thickness for v in wide.get_by_class("U") + wide.get_by_class("C") if v is not left)
    assert reach == pytest.approx(size)
    assert set(GENERATORS) == set(DefectType)


def test_a14_exports_contain_shapes():
    tower = ExportBuilding.from_structure(generate_bz1_hero_tower())
    document = to_cityjson(tower)
    assert len(document["CityObjects"]) == len(tower.objects) and all(o["geometry"] for o in document["CityObjects"].values())
    assert len(to_ifc(tower).by_type("IfcTriangulatedFaceSet")) == len(tower.objects)


def test_a14_imports_invent_nothing(tmp_path):
    with pytest.raises(ValueError, match="Polygon"):
        IFCParser.parse_from_dict({"Name": "x", "Site": {"Building": {"Spaces": [{"Name": "a", "Elevation": 0, "Height": 3}]}}})
    tower = ExportBuilding.from_structure(generate_bz1_hero_tower())
    path = str(tmp_path / "tower.ifc")
    to_ifc(tower).write(path)
    plan, _ = IFCReader().read(path, "tower", "SYNTHETIC")
    floor = {o.rid: abs(o.mesh.volume) / o.mesh.extents[2] for o in tower.objects}
    rooms = [r for level in plan["levels"] for r in level["rooms"]]
    assert plan["source_provenance"] == "SYNTHETIC" and len(rooms) == sum(o.cls in "UCP" for o in tower.objects)
    assert all(r["area_sqm"] == pytest.approx(floor[r["room_id"]], abs=0.01) for r in rooms)


# ---------------------------------------------------------------- coordinates and law
def test_a15_places_get_their_own_zones_and_the_22_m_are_reported():
    assert [utm_epsg(*c) for c in ((72.83, 18.99), (77.59, 12.97), (78.48, 17.38), (88.36, 22.57))] == [32643, 32643, 32644, 32645]
    assert [legacy_zone(*c) for c in ((72.83, 18.99), (77.59, 12.97), (77.2, 28.61))] == [24381, 24383, 24378]
    r = DatumTransformer.transform_point(77.59, 12.97, 920.0, "EPSG:4326", "EPSG:24383")
    assert r.sigma_m == 22.0 and r.roundtrip_residual_m < 0.01     # a perfect round trip hides a 22 m error


def test_a16_the_law_is_current_and_says_how_it_was_checked():
    for place, entries in register()["jurisdictions"].items():
        for cls in entries:
            a = get_statutory_anchor(cls, place)
            assert "1972" not in a.act_name and "1934" not in a.act_name
            assert a.statutory_basis in {"ENACTED", "RESTRICTION", "ASSUMED", "UNVERIFIED"}
            assert a.statutory_basis != "ENACTED" or a.source.startswith("https://")
    assert {get_statutory_anchor(c, "IN_MH").statutory_basis for c in "TAE"} == {"ASSUMED"}


def test_a16_shares_follow_the_example_in_the_karnataka_act():
    flats = [private_area(100, 20, 10, open_share=1.0), private_area(120, 30)]
    assert flats == [130, 150]                                     # the example counts the 10 m² terrace share in full
    assert undivided_shares(flats) == pytest.approx([130 / 280, 150 / 280])
    assert private_area(100, 20, 30) == pytest.approx(129.9)       # s. 2(cc): 33% of 30 m²


# ---------------------------------------------------------------- found while fixing the others
def test_a22_overlaps_are_exact_at_map_coordinates():
    """The old check worked in 32 bits. At map coordinates it found nothing, and a rough estimate then answered 5.6 m³. It also
    called two flats that share a wall an overlap of 5.2 m³."""
    at = np.array([273_000.0, 2_099_000.0, 8.5])
    o = overlap(box(at=at), box(at=at + [9.95, 0, 0]))
    assert o.volume == pytest.approx(1.2, abs=1e-6) and o.thickness == pytest.approx(0.05, abs=1e-6)
    assert overlap(box(at=at), box(at=at + [10, 0, 0])).volume == pytest.approx(0.0, abs=1e-6)


def test_a23_a_missing_area_is_not_a_perfect_area(client):
    rid = client.post("/allocate", json=body(box(), sanctioned_carpet_area_sqm=100.0)).json()["rid"]
    _, t = tiers(client, rid)
    area = next(f for f in t["T4"]["findings"] if f["predicate"] == "T4_CARPET_AREA")
    assert (area["status"], area["magnitude"], area["limit"]) == ("FAIL", -20.0, 3.0)


@pytest.mark.parametrize("sigma", [0.5, 6.0, 50.0])
def test_a24_a_bad_sensor_proves_nothing(sigma):
    """The old rule, "within two standard errors", passed anything a bad enough sensor reported."""
    for value in (0.0, 0.5 * sigma, sigma):
        assert decide(value, 0.15, sigma).status == "UNVERIFIABLE"
        assert decide_within(value, 0.15, sigma).status == "UNVERIFIABLE"
    assert decide(None, 0.15, sigma).status == decide(0.0, 0.15, None).status == "UNVERIFIABLE"


def test_a26_drawing_units_are_read(tmp_path):
    for unit, size, area in ((4, 5000, 25.0), (6, 5, 25.0), (0, 5, None)):
        doc = ezdxf.new()
        doc.header["$INSUNITS"] = unit
        doc.modelspace().add_lwpolyline([(0, 0), (size, 0), (size, size), (0, size)], close=True)
        path = str(tmp_path / f"{unit}.dxf")
        doc.saveas(path)
        if area:
            assert DXFParser.parse(path)["levels"][0]["rooms"][0]["area_sqm"] == area
        else:
            with pytest.raises(ValueError, match="units"):
                DXFParser.parse(path)
    assert DXFParser.parse(path, metres_per_unit=1.0)["source_provenance"] == "UNVERIFIED"


def test_a27_a_storey_does_not_cover_its_courtyard():
    def room(name, x, y, w, h):
        return {"room_id": name, "room_type": "UNIT", "area_sqm": w * h, "assigned_unit": None,
                "polygon": [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]}
    plan = {"plan_id": "L", "version": "1", "source_provenance": "SYNTHETIC", "building_name": "L", "levels": [
        {"level_no": 1, "level_name": "G", "z_bottom": 0.0, "height": 3.0, "rooms": [room("a", 0, 0, 10, 4), room("b", 0, 4, 4, 8)]}]}
    storey = next(v for v in PlanToLevels.extrude_floor_plan(plan).volumes if v.cls == "L")
    assert storey.volume == pytest.approx(72 * 3, abs=0.01)        # the convex hull gave 96 * 3


def test_a28_a_refused_registration_leaves_nothing_behind(tmp_path):
    store = RegistryStore(str(tmp_path / "r.db"))
    allocator = ULPIN3DAllocator(store)
    first = allocator.allocate("MH2700010001AA", "U", box())
    with pytest.raises(NeedsExaminer):
        allocator.allocate("MH2700010001AA", "U", box(at=(2.5, 0, 0)), existing_rid=first.rid, old_mesh=box())
    with pytest.raises(AlreadyRegistered, match=first.rid):
        allocator.allocate("MH2700010001AA", "U", box(at=(0.01, 0.01, 0)))
    with pytest.raises(ValueError):
        allocator.allocate("MH2700010001AA", "U", box((9, 9, 3), (50, 0, 0)), bld_seq="B000I")       # I is not a valid character
    assert store.building_objects("MH2700010001AA", "B0000", "U") == [first.rid]
    assert store.verify_audit_chain()["entries"] == 1


@pytest.mark.parametrize("column, value", [("sigma_json", '{"xy": 0.001}'), ("sanctioned_carpet_area_sqm", 50.0),
                                           ("sign_off", "someone"), ("nk_json", "{}"), ("private_area_sqm", 1.0)])
def test_a29_every_field_of_a_version_is_protected(tmp_path, column, value):
    path = str(tmp_path / "r.db")
    store = RegistryStore(path)
    rid = ULPIN3DAllocator(store).allocate("MH2700010001AA", "U", box(), sanctioned_carpet_area_sqm=80.0).rid
    assert store.get_lineage(rid)["chain_integrity_valid"]
    with sqlite3.connect(path) as conn:
        conn.execute(f"UPDATE binding_versions SET {column} = ?", (value,))
    assert not store.get_lineage(rid)["chain_integrity_valid"]


def test_a30_objects_without_a_place_are_not_on_the_map(client):
    no_place = {k: v for k, v in body(box()).items() if k != "geo_anchor"}
    assert client.post("/allocate", json=no_place).status_code == 201
    for bbox in (AREA, "-180,-90,-1000,180,90,9000"):
        assert client.get("/cover", params={"bbox": bbox}).json()["total_count"] == 0


def test_a31_point_spacing_is_the_distance_to_the_next_point():
    x, y = np.meshgrid(np.arange(0, 40, 0.5), np.arange(0, 40, 0.5))
    assert _estimate_resolution(np.column_stack([x.ravel(), y.ravel(), 0 * x.ravel()])) == 0.5


def test_a32_objects_are_registered_under_their_real_parents(tmp_path):
    store, tower = RegistryStore(str(tmp_path / "r.db")), generate_mz1_hero_tower()
    done = H3Delineator.batch_allocate_building(ULPIN3DAllocator(store), "MH2700010001AA", tower)
    assert len(done) == len(tower.volumes)
    for v in tower.volumes:
        parent = store.resolve_rid(done[v.label].rid)["parent_rid"]
        assert parent == (done[v.parent_label].rid if v.parent_label else None)
    bay = next(v for v in tower.volumes if v.cls == "P")
    assert [r[21] for r in store.ancestors(done[bay.label].rid)] == ["T", "S"]


def test_a33_no_evidence_is_not_evidence(client):
    rid = client.post("/allocate", json=body(box())).json()["rid"]
    assert client.get(f"/lineage/{rid}").json()["versions"][0]["evidence_refs"] == ["NONE"]


def test_a34_an_unknown_place_does_not_get_the_law_of_mumbai():
    assert get_statutory_anchor("U", "FR").act_name == "None found"


def test_a35_coordinates_outside_the_grid_are_an_error():
    with pytest.raises(ValueError, match="outside"):
        morton_encode_3d(-5.0, 0.0, 0.0)
    west, east = (compute_sa_cover(box((1, 1, 1), (x, 0, 0)), levels=[1.0])[0] for x in (-5, 5))
    assert west != east and sa_lookup(west)["bounds"][0] == -5.0


def test_all_findings_can_be_written_as_json(client):
    rid = client.post("/allocate", json=body(box())).json()["rid"]
    text = json.dumps(client.get(f"/validate/{rid}").json(), allow_nan=False)
    assert not math.isnan(len(text))
