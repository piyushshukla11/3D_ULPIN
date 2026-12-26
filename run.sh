#!/usr/bin/env bash
# Start Tesseract locally (Linux / macOS): API on :8000, frontend on :5173.
#   ./run.sh            backend + frontend
#   ./run.sh --odm      also start a CPU NodeODM worker (Docker) for photogrammetry
#   ./run.sh --odm-gpu  same with the NVIDIA GPU worker
#   ./run.sh --compute auto|normal|high   which mode to use (default auto); with
#                       --odm, high starts the NVIDIA worker
#   ./run.sh --demo     for showing it live: a finished build of the site, an empty registry
#                       and ports of its own (8031 and 5181), see talk/demo.md
#   API_PORT=8031 WEB_PORT=5181 ./run.sh   other ports, for example beside an older copy
# First run creates .venv and installs dependencies.
set -euo pipefail
cd "$(dirname "$0")"

ODM=""
DEMO=""
while [ $# -gt 0 ]; do
  case "$1" in
    --odm) ODM="${ODM:-nodeodm}" ;;
    --odm-gpu) ODM=nodeodm-gpu ;;
    --compute) shift; export ULPIN_COMPUTE="${1:-}" ;;
    --compute=*) export ULPIN_COMPUTE="${1#*=}" ;;
    --demo) DEMO="$PWD/runs/.demo" ;;
    -h|--help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done
case "${ULPIN_COMPUTE:-auto}" in
  auto|normal) ;;
  high) if [ "$ODM" = nodeodm ]; then
          if command -v nvidia-smi >/dev/null; then ODM=nodeodm-gpu; else echo "No NVIDIA card found: photogrammetry runs on the processor." >&2; fi
        fi ;;
  *) echo "--compute must be auto, normal or high" >&2; exit 2 ;;
esac
if [ "$ODM" = nodeodm-gpu ]; then export NODEODM_GPU=1; fi

if [ ! -x .venv/bin/python ]; then
  echo "[setup] creating .venv"
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi
if [ ! -d frontend/node_modules ]; then
  echo "[setup] installing frontend dependencies"
  (cd frontend && npm install --no-audit --no-fund)
fi

if [ -n "$ODM" ]; then
  if [ "$ODM" = nodeodm-gpu ]; then docker compose --profile gpu up -d nodeodm-gpu; else docker compose up -d nodeodm; fi
fi

# A server that is already running on the port would answer instead of this one.
if [ -n "$DEMO" ]; then API_PORT="${API_PORT:-8031}"; WEB_PORT="${WEB_PORT:-5181}"; fi
API_PORT="${API_PORT:-8000}"
WEB_PORT="${WEB_PORT:-5173}"
for port in "$API_PORT" "$WEB_PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Port $port is in use, perhaps by another copy. Stop it, or choose others: API_PORT=8031 WEB_PORT=5181 ./run.sh" >&2
    exit 1
  fi
done
if [ "$API_PORT" != 8000 ]; then export VITE_BACKEND_URL="http://127.0.0.1:$API_PORT"; fi

WEB=(npm run dev -- --host 127.0.0.1 --port "$WEB_PORT" --strictPort)
if [ -n "$DEMO" ]; then
  mkdir -p "$DEMO"
  rm -f "$DEMO"/registry.db* "$DEMO"/rrr.db*
  export REGISTRY_DB_PATH="$DEMO/registry.db" RRR_DB_PATH="$DEMO/rrr.db" ULPIN_READ_ONLY=0
  echo "[demo] building the site"
  (cd frontend && npx vite build --outDir "$DEMO/site" --emptyOutDir --logLevel error)
  WEB=(npx vite preview --outDir "$DEMO/site" --host 127.0.0.1 --port "$WEB_PORT" --strictPort)
fi

# Large photo uploads are spooled to TMPDIR; keep them off a RAM-backed /tmp.
mkdir -p runs/.tmp
export TMPDIR="${TMPDIR:-$PWD/runs/.tmp}"

.venv/bin/python -m uvicorn --app-dir src ulpin3d.api.main:app --host 127.0.0.1 --port "$API_PORT" &
API_PID=$!
(cd frontend && exec "${WEB[@]}") &
WEB_PID=$!
trap 'kill $API_PID $WEB_PID 2>/dev/null' EXIT INT TERM

cat <<EOF

  Frontend   http://127.0.0.1:$WEB_PORT/
  API docs   http://127.0.0.1:$API_PORT/docs
  Ctrl+C stops both.
EOF
wait
