PY ?= .venv/bin/python
export TMPDIR := $(CURDIR)/runs/.tmp

.PHONY: slides setup setup-nvidia setup-intel test test-backend test-site lint run demo demo-check data models experiments tables reproduce
setup:
	test -x $(PY) || python3 -m venv .venv
	$(PY) -m pip install -q -e ".[dev]"
	cd frontend && npm ci --no-audit --no-fund

# The builds of ONNX Runtime replace each other; only one can be installed.
setup-nvidia: setup
	$(PY) scripts/nvidia_runtime.py
	$(PY) -m pip uninstall -q -y onnxruntime onnxruntime-openvino
	$(PY) -m pip install -q "$$($(PY) scripts/nvidia_runtime.py)"

setup-intel: setup
	$(PY) -m pip uninstall -q -y onnxruntime onnxruntime-gpu
	$(PY) -m pip install -q onnxruntime-openvino

test: test-backend test-site

test-backend:
	mkdir -p $(TMPDIR)
	$(PY) -m pytest -q

test-site:
	cd frontend && npm test

lint:
	$(PY) -m ruff check src tests scripts experiments
	$(PY) scripts/check_docs.py
	$(PY) scripts/results_page.py --check
	$(PY) scripts/check_claims.py
	$(PY) research/tools/check_quotes.py
	cd frontend && npm run lint

run:
	./run.sh

# Showing the project live: talk/demo.md
demo:
	./run.sh --demo

# In a second terminal, while `make demo` runs. OFFLINE=1 cuts the internet off.
demo-check:
	$(PY) -c "import playwright" 2>/dev/null || ($(PY) -m pip install -q -e ".[demo]" && $(PY) -m playwright install chromium)
	$(PY) scripts/demo_check.py $(if $(OFFLINE),--offline --wait 5)

# --- Repeating the experiments: docs/guides/reproduce.md ---------------------------------------------------------------
# COMPUTE=high runs E8 and E11 on an NVIDIA card and writes to results/high/.
COMPUTE ?= normal
OPEN := data/external
RUN := $(PY) -W ignore experiments

data:
	$(PY) experiments/fetch.py

models:
	test -f models/photo/flair-tiny.onnx -a -f models/photo/flair-large.onnx || $(PY) -m pip install -q -e ".[convert]"
	test -f models/photo/flair-tiny.onnx || $(PY) -m ulpin3d.compute.fetch fetch flair-tiny
	test -f models/photo/flair-large.onnx || $(PY) -m ulpin3d.compute.fetch fetch flair-large

experiments: data models
	mkdir -p $(TMPDIR)
	$(PY) -m pip install -q -e ".[experiments]"
	$(RUN)/E01_check_character/run.py
	$(RUN)/E02_keys/prepare.py $(OPEN)/swiss-dwellings-v3.0.0.zip $(OPEN)/swiss_flats.pkl
	$(RUN)/E02_keys/run.py $(OPEN)/swiss_flats.pkl
	$(RUN)/E03_defects/run.py
	$(RUN)/E04_provable/run.py
	$(RUN)/E05_floors/run.py $(OPEN)/nyc
	$(RUN)/E06_india/run.py $(OPEN)/osm/india_heights.csv
	$(RUN)/E07_units/prepare.py $(OPEN)/swiss-dwellings-v3.0.0.zip $(OPEN)/swiss_rooms.pkl
	ULPIN_THREADS=1 $(RUN)/E07_units/run.py $(OPEN)/swiss_rooms.pkl
	$(RUN)/E08_buildings/run.py $(OPEN)/nl --mode $(COMPUTE)
	$(RUN)/E09_ranking/run.py
	$(RUN)/E10_speed/run.py
	$(RUN)/E11_modes/run.py --mode $(COMPUTE)

# Slides of the talk. Overwrites changes made in PowerPoint.
slides:
	$(PY) -c "import pptx" 2>/dev/null || $(PY) -m pip install -q -e ".[talk]"
	$(PY) scripts/slides.py

tables:
	$(PY) scripts/results_page.py
	$(PY) scripts/figures.py
	$(PY) scripts/check_claims.py --paper

reproduce: experiments tables
	$(PY) scripts/check_claims.py
