# Implementation plan

What is built, what is missing, and what has to happen next. Written on 25 December 2026, last changed on 26 December. The order of the next steps follows from what would change a decision, not from
what is nice to have.

## The workflow

```
 1 Intake ─► 2 Coordinates ─┬► 3 Expected model (plans, IFC) ───┐
                            └► 4 Observed model (drone, scan) ──┴► 5 Align ─► 6 Units (M3) ─► 7 Identity (M2)
                                                                                                     │
 11 Export ◄─ 10 Registry (M5) ◄─ 9 Examiner ◄─────────────── 8 Checks T0 to T4 (M1) ◄───────────────┘
```

| Stage | Goes in | Comes out | Decided by | State |
|---|---|---|---|---|
| 1 Intake | Files, photos | The same files with source, licence and label | Rule | Built |
| 2 Coordinates | Positions, height reference | Map zone, error of each measurement | Rule | Built |
| 3 Expected model | DXF, IFC, JSON | Planned solids | Rule; refuses incomplete plans | Built. No reader for scanned paper plans |
| 4 Observed model | Drone photos, point clouds | Buildings, storey levels, floor count range (M4) | Model proposes | Built. High-end mode not yet run |
| 5 Align | Both models | One common offset | Rule | Built |
| 6 Units | Rooms | Flats with a confidence | Model proposes, plan wins, a person approves | Built; try it on the site under *OpenAPI*, *Find flats*. Never tested on Indian plans |
| 7 Identity | Solids | ID, natural key, address, public ID | Rule; unclear cases stop | Built |
| 8 Checks | Plan, survey, rights | PASS, FAIL or UNVERIFIABLE, and the smallest provable violation | Rule | Built. Limits are our own |
| 9 Examiner | Everything that is not a pass | Accept, reject or override, with a reason | **Person** | Built. No accounts |
| 10 Registry | Decisions | Versions, log, signed checkpoints | Rule | Built for one office |
| 11 Export | Registered buildings | CityJSON, IFC, LADM classes | Rule | Built |

## Where models are used, and where not

| Task | Choice | Because |
|---|---|---|
| Rooms to flats | Two small models, a graph network and boosted trees, and an optimiser | 93.0% of flats against 54.3% for the best simple rule (E7) |
| Buildings in photos | Published network together with heights | Overlap 0.788 against 0.549 for heights alone (E8) |
| Floor count from outside | Boosted trees with a promised coverage | A single number was wrong for one building in five (E5) |
| Order of findings for the examiner | Logistic regression, after 200 decisions | Helps a little in simulation, hurts with fewer (E9) |
| Pass or fail, IDs, shares, law | **No model** | A verdict has to be explained and repeated |
| Text of laws, chat | **No language model** | No question here needs one, and an invented paragraph would do harm |

## Next steps

### 1. One Indian building with known truth

**Why first:** it answers the question every reviewer will ask, and decides whether M3 and the photo model need more training.

* Needed: the approved plan, a drone survey with ground control, an indoor scan or measured drawing of at least one storey, and written permission to publish.
* How exact: to prove violations of 15 cm, the checked value needs a standard error of 5 cm; for 6 cm it is 2 cm (E4).
* Then: register the building, run E3 and E7 on it, and compare with the measured drawing.
* Done when `results/` holds the numbers and [limitations.md](evaluation/limitations.md) loses its first paragraph.

### 2. High-end mode on an NVIDIA card

* Run `experiments/E11_modes/high_end_gpu.ipynb`, then `make reproduce COMPUTE=high` and one drone survey with the *Ultra* profile.
* Done when `results/high/` is filled. If Ultra brings no measurable gain either, say so and make Normal the default everywhere.

### 3. A lawyer reads the statute register

* `data/reference/statutes.yaml` marks what we did not read: the Maharashtra Act after 2018, parking, land records, building plans, the Telegraph Act.
* Questions: may a tunnel, an elevated corridor or airspace be registered on its own? Who may set the limits in `policy.yaml`? Is 3% the binding limit for the carpet area?

### 4. More Indian plans for M3

* A model can look perfect in one country and fail on plans drawn in another way; E7 shows a case. So measure first.
* Average several trained networks first. Five trainings differ by ten points on storeys drawn in another way (E7, repeated), and an average should be steadier.
* If step 1 shows a drop: label storeys from several builders and cities, keep whole builders out of training, train again with
  `experiments/E07_units/train_network.py`, and report both the Swiss and the Indian score.
* The same for roofs if the photo model misses buildings.

### 5. A trial with examiners

* Two or three people who check plans for a living, and at least 200 decisions on real findings. Only then can E9 say whether the learned order helps.
* Ask them too whether "this survey could only prove 15 cm" helps them decide.

### 6. Before any real record

* Accounts with roles, encryption of personal data, deletion dates for photos, backups, a security review.
* PostgreSQL with PostGIS as soon as several offices write at once. One office is served by SQLite: a lookup takes 0.03 ms with a million objects (E10).
* Checkpoints stored with a second authority.

### 7. The conference

Paper, talk and live demo are ready to be adapted. Open: which conference, its date and template ([candidates](../research/conferences.md)), the names of the authors, and their statement on AI tools.
Lists of what is left: [paper/README.md](../paper/README.md) and [talk/README.md](../talk/README.md).

## Risks

| Risk | Sign | Answer |
|---|---|---|
| M3 fails on Indian plans | Step 1 | Plans that name their flats need no model; train again (step 4) |
| Surveys are too poor to prove anything | Most results are UNVERIFIABLE | That is the result. The report says which accuracy would settle each case |
| The official number changes its format | Notice of the Department | The parcel number is a prefix; old IDs stay valid as earlier names |
| Someone uses findings to evict people | Any use without a hearing | Do not deliver the system without the rules in [limitations.md](evaluation/limitations.md) |
