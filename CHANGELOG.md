# Changelog

Details of every change are in `progress.md`.

## 2.0.0 (not yet released)

### Methods
- **Decision rule (M1).** Every measured check ends in PASS, FAIL or UNVERIFIABLE and says how large a violation the survey could have proved.
- **Natural key (M2).** Survives new surveys: one stored offset per corner. Versions 1 and 2 are replaced.
- **Rooms to flats (M3).** A small graph network and an optimiser replace the old grouping, which never called its optimiser.
- **Floor count as a range (M4)** and **signed checkpoints of the log (M5).**
- **Buildings in photos** with the FLAIR-HUB models of IGN, together with measured heights.

### GPU modes
- Auto, Normal and High-end, chosen in the *Performance* menu, with `--compute`, `ULPIN_COMPUTE` or `?compute=`. Rules never depend on the mode.

### Conference
- **Talk** with notes, backup slides and likely questions; its numbers are checked against the results like those of the paper.
- **Live demo** (`./run.sh --demo`) with a script that walks the route in a browser, also without internet, and records it.
- All citations of the paper checked against their sources, an anonymous version, and a list of suitable conferences.
- Licence: Apache-2.0.

### Repository
- **New README** with pictures, a short example and the results up front. Security policy, code of conduct, templates for issues and pull requests.
- `scripts/demo_check.py --pictures docs/images` takes the pictures again. `scripts/check_docs.py` also checks pictures, HTML links and links to headings.

### Server
- **Read-only mode** (`ULPIN_READ_ONLY`), on by default when hosted, because there is no login.

### Corrected claims
- "Varied training decides whether M3 works on plans from elsewhere" was mostly the luck of one training. Now each network was trained several times, and the documents give ranges.
- Five statements of the paper about other work, see `research/citations_check.md`.

### Fixed
- The globe hid the credits of Google, Cesium and Esri, which their terms require. They now stand in a line at the bottom, and the demo check stops when they are covered.
- The globe stayed black without internet. Now it shows a simple map.
- The globe kept loading behind open windows and made them slow. Now it pauses.
- Basements of residential towers held flats, and the 3D views did not say that their rooms are invented.
- The camera flew so close to a building that neighbours hid it.
- "Only a violation of 0.41 or more" named no unit.
- High-end mode would not have started on a cloud computer: the newest ONNX Runtime needs CUDA 13. The set-up now picks the version that fits the driver.
- The test that looks for leaked tokens had been skipping the server since the folders were renamed.
- 37 faults found by an audit of our own code, each with a test. Among them: IDs for shapes that do not exist, checks that passed without running,
  overlaps that were wrong at map coordinates, a repealed law, and rooms invented from IFC files.

### Removed
- Unsourced violations, rights, approvals, examiner sign-offs and "Verified" labels on demonstration buildings.
- Answers that the site made up when the server was unreachable or refused a request.
- The old console at `/console` and a second, unused server application.
- Measurements that no script could repeat.

### Added
- Experiments E1 to E11 with result files; `make reproduce` repeats all of them.
- A page of results, a page of limits and risks, model cards, datasheets, and a draft of the paper. CI compares their numbers with the result files.
- Exports with real geometry: CityJSON 2.0, IFC 4.3, LADM classes.
- Survey evidence for registered objects (`POST /observe/{rid}`).

### Changed
- All Python code is one package, `src/ulpin3d`. `uvicorn backend.api.main:app` still works.
- Data folders are named after how far the data can be trusted.
- Documents that described the plan instead of the code are in `docs/archive/before_audit/`.
