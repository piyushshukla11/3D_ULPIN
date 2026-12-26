# Settings and limits

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `ULPIN_COMPUTE` | `auto` | `auto`, `normal` or `high`, see [gpu_modes.md](../guides/gpu_modes.md) |
| `ULPIN_PHOTO_MODEL` | on | `off` finds buildings by their heights only |
| `ULPIN_THREADS` | all cores | Threads for the models |
| `ULPIN_READ_ONLY` | off; **on in `start.sh`**, the start command for hosting | `1`: anyone may look and calculate, but nothing is stored. See below |
| `REGISTRY_DB_PATH`, `RRR_DB_PATH` | `registry.db`, `rrr.db` | Databases |
| `CORS_ORIGINS` | `*` | Sites that may call the server. Set this in production |
| `NODEODM_URL`, `NODEODM_TOKEN` | `http://localhost:3000` | Photogrammetry worker |
| `ULPIN_RUNS_DIR` | `runs` | Folder of survey jobs |
| `ULPIN_MAX_PHOTOS`, `ULPIN_MAX_PHOTO_MB`, `ULPIN_MAX_ACTIVE_JOBS`, `ULPIN_MIN_FREE_DISK_GB` | 2000, 80, 3, 5 | Guards for shared servers |
| `ULPIN_ROOT` | repository | Where `data/` and `models/` are |

Site: `frontend/.env.local`, see `frontend/.env.example`.

## Read-only server

The server has no login. So a server that others can reach should not store anything, and `start.sh`, `Procfile`, `nixpacks.toml` and the old command
`uvicorn backend.api.main:app` switch `ULPIN_READ_ONLY` on. `run.sh`, `run.ps1` and `run.bat` leave it off, because they only listen on your own computer.

* Every request that is not a read gets a 403, also on routes that are added later. Only calculations that store nothing are allowed:
  `/units/propose`, `/verify` and `/api/validation/run`.
* Checks run as usual, but their results do not go into the log.
* SQLite opens the registry so that it cannot be written, as a second lock.

This is no login: it protects the records, not their secrecy. Whoever reaches the server can read everything in it.

## Limits of the checks

They are in `data/reference/policy.yaml`, each with its reason and marked `law` or `project`. Only one has a legal source, the 3% for the carpet area,
and we know it from secondary sources only. **An authority would have to set the others.**

| Limit | Value | Basis |
|---|---|---|
| Overlap of two ownership volumes | 0 | project |
| Change of a storey's height | 15 cm | project |
| Height of the whole building | 30 cm | project |
| Wall outside the planned outline | 10 cm | project |
| Carpet area against the approved one | 3% | model sale agreement (Maharashtra) |

Setbacks differ between plots, so the required distance is always an input.
