#!/usr/bin/env bash
# Start command for hosting. The server has no login, so what everybody can reach is read-only unless ULPIN_READ_ONLY=0 is set.
export ULPIN_READ_ONLY="${ULPIN_READ_ONLY:-1}"
exec uvicorn --app-dir src ulpin3d.api.main:app --host 0.0.0.0 --port "${PORT:-8000}"
