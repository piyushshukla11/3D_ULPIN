# Server interface

Interactive documentation with all fields: `http://127.0.0.1:8000/docs`.

On a [read-only server](configuration.md#read-only-server), requests that store something get a 403.

| Request | What it does | Refuses with |
|---|---|---|
| `POST /units/propose` | Which rooms of a storey form a flat? Returns solids that can be registered, with a confidence | 422: a room is not a simple polygon |
| `POST /allocate` | Registers an object | 422: not a closed solid, no shape given, or a model proposed it and nobody approved it. 409: already registered in this place |
| `GET /resolve/{rid}` | Current state, statute and, on request, geometry. Finds objects by older IDs too | 404 |
| `GET /public/{public_id}` | What anybody may know: kind, status, office, date, data label | 404, 422: typing error |
| `POST /verify` | Is this geometry the registered object? `MATCH` (same key), `DRIFT` (another key, at least 90% shared volume), `NOT_SAME`, `UNVERIFIABLE` | 404, 422 |
| `POST /observe/{rid}` | Adds what a survey saw, with its errors, and compares it with the registered shape. The registered shape does not change | 404, 422 |
| `GET /validate/{rid}` | Runs T0 to T4. Every tier reports | 404, 422 |
| `GET /explain/{finding_id}` | One finding: value, limit, error, probability, smallest provable violation | 404 |
| `GET /cover?bbox=…` | Objects in a box of longitude, latitude and height, with their last stored result or `NOT_ASSESSED` | 422 |
| `GET /lineage/{rid}` | All versions, their hashes, and whether the chain is intact | 404 |
| `GET /export/{ulpin14}/{building}?format=cityjson\|ifc\|ladm` | A registered building | 404 |
| `GET /audit/verify` | Recomputes the hash chain of the log | |
| `POST /api/examiner/actions` | Records an examiner's decision | 422: an override without a reason |
| `GET /api/compute?requested=high` | Hardware of the server and the mode a job would get | 422 |
| `/api/drone/…` | Drone surveys: photos, jobs, results | |
| `/api/buildings`, `/api/parcels`, `/api/search` | Demonstration records of the site | |

## Geometry

A solid is sent as `vertices` and `faces` (triangles), or as a box with `extents`. **x and y are metres east and north of `geo_anchor`, z is an absolute
height.** Say with `height_reference` what heights refer to: `MSL`, `ELLIPSOID`, `GROUND` or `UNKNOWN`.

`position_error` holds standard errors in metres: `xy` and `z` for a single wall or floor, `datum_xy` and `datum_z` for the part that shifts the whole
survey, and `source`, the name of the survey. Leave out what you do not know. Objects of the same survey share its shift, so it cancels between them.

`proposed_by` says where a shape comes from: `person`, `plan` or `model`. For a `model`, `approved_by` must name a person; the name is kept in the version and in the log.

Evidence classes: E1 aerial, E2 facade, E3 indoor or street scan, E4 as-built drawing, E5 underground.
