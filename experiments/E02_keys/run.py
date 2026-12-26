"""E2: does the natural key survive a new survey, and does it notice a real change?

    python experiments/E02_keys/run.py data/external/swiss_flats.pkl

Real flat outlines, turned at random because buildings are not aligned with the map grid. A survey sees no detail below 5 cm; each
wall and each height gets its own error. The first 300 flats were used to choose the settings of the key and are left out.
"""
import argparse
import hashlib
import pickle
import sys
from multiprocessing import Pool
from pathlib import Path

import numpy as np
import shapely
import trimesh
from shapely.geometry import Polygon

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import save, wilson  # noqa: E402

from ulpin3d.evidence.sigma_propagation import PositionError  # noqa: E402
from ulpin3d.identity.allocator import ULPIN3DAllocator  # noqa: E402
from ulpin3d.identity.natural_key import compute_nk, without_details  # noqa: E402
from ulpin3d.identity.registry import RegistryStore  # noqa: E402
from ulpin3d.simulation.sensor_sim import survey_outline  # noqa: E402

PLACE = (72.825, 18.9925, 0.0)
NOISE = (0.01, 0.02, 0.03, 0.05, 0.10)
CHANGE = (0.10, 0.25, 0.50, 1.00, 2.00)
CELL = 0.5


def solid(outline, low, high):
    p = shapely.set_precision(Polygon(outline).buffer(0), 0.001)
    p = max(getattr(p, "geoms", [p]), key=lambda g: g.area)
    m = trimesh.creation.extrude_polygon(p, high - low)
    m.apply_translation([0, 0, low])
    return m


def text(*parts):
    return hashlib.sha256(repr(parts).encode()).hexdigest()


# Every method is a function of (outline, low, high, what was stored at registration) and returns (key, what to store).
def version_1(o, low, high, stored=None):
    """Triangles in local coordinates, rounded to 1 cm: the key until December 2026."""
    m = solid(o - o.mean(axis=0), low, high)
    v = np.round(m.vertices * 100).astype(int)
    order = np.lexsort(v.T[::-1])
    return text(v[order].tolist(), sorted(sorted(np.argsort(order)[f].tolist()) for f in m.faces)), None


def rounded_10_cm(o, low, high, stored=None):
    """Corners rounded to 10 cm. The STRATA project rounds heights so and positions to about 1 cm, which survives even less."""
    p = without_details(o, 0.10)
    return text(sorted(np.round(p * 10).astype(int).tolist()), round(low * 10), round(high * 10)), None


def centre_and_size(o, low, high, stored=None):
    """Grid cell of the centre and distances to the edges in cells, as in UBID (cells of 3 m, extended to height)."""
    p, cell = Polygon(o), 3.0
    centre = np.floor(np.array(p.centroid.coords[0]) / cell)
    edges = np.floor(np.array(p.bounds) / cell) - np.tile(centre, 2)
    return text(centre.tolist(), edges.tolist(), int(low // cell), int(high // cell)), None


def plain_cells(o, low, high, stored=None):
    p = without_details(o, 0.10)
    return text(sorted(np.floor(p / CELL).astype(int).tolist()), int(low // CELL), int(high // CELL)), None


def common_shift(o, low, high, stored=None):
    """Version 2 of our key: one stored shift per axis that keeps all corners away from cell edges."""
    p = without_details(o, 0.10)
    axes = (p[:, 0], p[:, 1], np.array([low, high]))
    if stored is None:
        stored = []
        for a in axes:
            r = np.unique(np.round(np.mod(a, CELL), 4))
            gaps = np.diff(np.append(r, r[0] + CELL))
            stored.append(float(-(r[gaps.argmax()] + gaps.max() / 2) % CELL))
    x, y, z = (np.floor((a + s) / CELL).astype(int) for a, s in zip(axes, stored))
    return text(sorted(zip(x.tolist(), y.tolist())), z.tolist(), stored), stored


def version_3(o, low, high, stored=None):
    try:
        k = compute_nk(solid(o, low, high), geo_anchor=PLACE, stored=stored)
    except ValueError:                   # not a closed solid any more: no key, which counts as a different one
        return None, None
    return k.digest, k.parameters()


METHODS = {"triangles, 1 cm (version 1)": version_1, "corners rounded to 10 cm": rounded_10_cm, "centre and size in 3 m cells": centre_and_size,
           "50 cm cells": plain_cells, "50 cm cells, common shift (version 2)": common_shift, "M2: 50 cm cells, offset per corner": version_3}


def one(job):
    number, outline = job
    rng = np.random.default_rng(number)
    t, low = rng.uniform(0, 2 * np.pi), 3.0 * rng.integers(0, 20) + rng.uniform(0, 1)
    o = outline @ np.array([[np.cos(t), np.sin(t)], [-np.sin(t), np.cos(t)]]) + rng.uniform(0, 500, 2)
    high, seen = low + 2.6, np.asarray(Polygon(o).simplify(0.05).exterior.coords)[:-1]
    wall = int(np.argmax(np.linalg.norm(np.roll(o, -1, axis=0) - o, axis=1)))
    a, b = o[wall], o[(wall + 1) % len(o)]
    normal = np.array([b[1] - a[1], a[0] - b[0]]) / np.linalg.norm(b - a)
    surveys = [(survey_outline(seen, PositionError(s, s, 0.0, 0.0), rng), low + rng.normal(0, s), high + rng.normal(0, s)) for s in NOISE]
    out = {}
    for name, method in METHODS.items():
        key, stored = method(o, low, high)
        same = [method(*s, stored)[0] == key for s in surveys]
        noticed = []
        for d in CHANGE:
            moved = o.copy()
            moved[[wall, (wall + 1) % len(o)]] += d * normal
            noticed.append(method(moved, low, high, stored)[0] != key)
        upstairs = method(o, low + 2.9, high + 2.9, stored)[0] != key
        out[name] = (same, noticed, upstairs, key)
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("data")
    p.add_argument("--limit", type=int, help="use fewer flats, and write no result")
    a = p.parse_args()
    flats = [(i, o) for i, (o, _) in enumerate(pickle.load(open(a.data, "rb")))][300:][:a.limit]
    with Pool() as pool:
        done = pool.map(one, flats, chunksize=20)
    n, rows = len(done), {}
    for name in METHODS:
        same = np.array([d[name][0] for d in done])
        noticed = np.array([d[name][1] for d in done])
        rows[name] = {
            "survives_survey_error_m": {str(s): {"share": round(float(same[:, k].mean()), 4), "ci95": [round(v, 4) for v in wilson(int(same[:, k].sum()), n)]}
                                        for k, s in enumerate(NOISE)},
            "notices_moved_wall_m": {str(c): round(float(noticed[:, k].mean()), 4) for k, c in enumerate(CHANGE)},
            "differs_from_flat_above": round(float(np.mean([d[name][2] for d in done])), 4),
            "different_flats_with_equal_keys": n - len({d[name][3] for d in done})}
        r = rows[name]
        print(f"{name:40} survives", {k: f"{v['share']:.1%}" for k, v in r["survives_survey_error_m"].items()}, "| notices",
              {k: f"{v:.0%}" for k, v in r["notices_moved_wall_m"].items()}, f"| flat above {r['differs_from_flat_above']:.0%} | equal keys "
              f"{r['different_flats_with_equal_keys']}")
    # Finding a surveyed flat again among all registered ones
    import tempfile
    found = {}
    with tempfile.TemporaryDirectory() as folder:
        allocator, rng, placed = ULPIN3DAllocator(RegistryStore(f"{folder}/r.db")), np.random.default_rng(1), []
        for k, (_, o) in enumerate(flats[:1000]):
            o = o - o.mean(axis=0) + np.array([40.0 * (k % 25), 40.0 * (k // 25 % 5)])
            low = 3.0 * (k // 125)
            placed.append((allocator.allocate("MH2700010001AA", "U", solid(o, low, low + 2.6), geo_anchor=PLACE).rid, o, low))
        for s in (0.02, 0.05):
            answers = []
            for rid, o, low in placed:
                seen = np.asarray(Polygon(o).simplify(0.05).exterior.coords)[:-1]
                m = solid(survey_outline(seen, PositionError(s, s, 0.0, 0.0), rng), low + rng.normal(0, s), low + 2.6 + rng.normal(0, s))
                answers.append(allocator.find_registered(m, "U", "MH2700010001AA", "B0000", PLACE))
            right = sum(x == rid for x, (rid, _, _) in zip(answers, placed))
            found[str(s)] = {"found": round(right / len(placed), 4), "nothing_found": round(sum(x is None for x in answers) / len(placed), 4),
                             "wrong_flat": sum(x is not None and x != rid for x, (rid, _, _) in zip(answers, placed))}
    print("search among", len(placed), "registered flats:", found)
    if not a.limit:
        save("E02_keys", {"question": "Does the natural key survive a new survey, and does it notice a real change?",
                          "data": "real flat outlines from Swiss Dwellings v3.0.0 (CC BY 4.0); survey errors are simulated", "flats": n,
                          "results": rows, "search_among_registered": {"registered": len(placed), "survey_error_m": found}})


if __name__ == "__main__":
    main()
