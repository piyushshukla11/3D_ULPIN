# Libraries

`requirements.txt` holds what the server needs. Everything else is optional and listed in `pyproject.toml`.

| Need | Install | Contains |
|---|---|---|
| Server | `pip install -e .` | See below |
| Development | `.[dev]` | pytest, ruff, jsonschema |
| Converting the photo models, once | `.[convert]` | PyTorch, segmentation-models-pytorch |
| Building the slides | `.[talk]` | python-pptx |
| Checking the live demo | `.[demo]` | Playwright, a browser that runs by script |
| Repeating the experiments, drawing the figures | `.[experiments]` | pandas, matplotlib |
| Training the small models again | `.[train]` | PyTorch, skl2onnx |
| NVIDIA or Intel cards | `make setup-nvidia`, `make setup-intel` | Another build of ONNX Runtime |

| Library | Used for |
|---|---|
| manifold3d, trimesh, shapely, mapbox-earcut | Solids, exact overlaps, outlines |
| numpy, scipy, scikit-learn | Numbers; the optimiser of M3 (HiGHS, part of scipy); ranking of findings |
| onnxruntime | Runs the models |
| pyproj, rtree | Coordinate systems, search by place |
| fastapi, uvicorn, pydantic | Server |
| ezdxf, ifcopenshell, laspy, rasterio, geopandas | DXF, IFC, point clouds, rasters, map data |
| cryptography | Signatures of checkpoints |
| SQLite | Registry. Part of Python |

Site: React, Vite, CesiumJS, Three.js; see `frontend/package.json`.

Outside programs, all optional and in Docker: NodeODM for photogrammetry, cjval and val3dity to check exports.
