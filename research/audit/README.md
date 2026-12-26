# Audit of our own project

37 findings, each with a check that runs the real code.

| Code | Checks passed | Output |
|---|---|---|
| Old: `pro1`, commit `b1cea38` | **0 of 37** | [`results_pro1.json`](results_pro1.json) |
| New: version 2, commit `5de734c` | **37 of 37** | [`results_backtobasics.json`](results_backtobasics.json) |

```bash
python research/audit/run.py                 # all checks, on this checkout
python research/audit/run.py A4 A5           # only some
python research/audit/run.py --root ../other # another checkout, old or new layout
```

It needs the project's Python environment. Databases stay in memory, so nothing is written to a registry. The audit
refuses modules from outside the examined checkout; without that, an installed copy of the new package answered for the old
code, and 24 checks passed wrongly.

| # | Finding on `pro1` | Why it matters |
|---|---|---|
| A1 | A single point sent to `/allocate` gets an ID for a made-up 10 x 10 x 3 m box | The registry can hold property that does not exist |
| A2 | `/validate` never runs T2 or T3, does not say so, and passes T4 when there are no rights. A flat overlapping its neighbour by half passes | The "vacuous pass" described by Meliana & Hajji (2026) |
| A3 | `/cover` always says PASS, unsigned records are signed "SYS_ADMIN", `/verify` confidence is a constant | Made-up assurance |
| A4 | 3 missing floors are not reported; a 0.6 m height offset gives 10 failures | T3 misses real problems and invents others |
| A5 | 2 extra floors are not reported by H2 | Extra floors are the main thing H2 is for |
| A6 | Two unlabelled flats become one, with 0.95 confidence. The optimiser is imported but never called | H3 does not do what the docs say |
| A7 | 50 examiner decisions leave the H4 model unchanged | "Active learning" does not learn |
| A8 | The natural key changes with the triangulation and ignores location | Anyone recomputing it can get a different key; two cities can share one |
| A9 | The spatial address returns 100 of 2,688 cells without saying so | Spatial queries can miss objects |
| A10 | The interior point of an L-shaped flat lies outside it | The locator points at a neighbour |
| A11 | The documents and the site claim 100% detection of swapped characters; 72 of 45,360 are missed (99.84% caught) | A false claim that is easy to disprove |
| A12 | A "0.10 m" height defect moves the top floor 2.25 m; one defect type has no generator but is reported as 100% detected | The published detection rates mean nothing |
| A13 | "10^7 allocations" and "42 ms at 10^6 objects" have no benchmark in the repository | Unsupported claims |
| A14 | The CityJSON export has no geometry; a room without a shape becomes 100 m2 | Exports are not usable; imports invent data |
| A15 | Bengaluru is placed in UTM zone 44N (it is 43N); only northern legacy zones are listed | Errors of kilometres if used |
| A16 | Cites a repealed Karnataka Act; tunnel and airspace bases are marked as enacted | See `../legal/statutes.md` |
| A17 | Two real, named buildings carry violations with no source; 188 IDs marked "verified"; made-up examiner IDs | Could harm real owners and the project's credibility |
| A18 | 7 hand-drawn files are labelled REAL | Breaks the project's own provenance rule |

## Found later, while fixing the first eighteen

| # | Finding on `pro1` | Why it matters |
|---|---|---|
| A19 | When the server was offline or refused, the site invented an answer: random IDs, a "MATCH", a history signed by made-up examiners | Nobody could tell a real answer from an invented one |
| A20 | The key shown as "NK-SHA256" was a 32-bit checksum | False security |
| A21 | 16 tests passed only on computers that already had a filled database | Others could not repeat the tests |
| A22 | Overlaps were calculated in 32 bits. At map coordinates nothing was found, and a rough estimate then reported 5.6 m³ for a true 1.2 m³. Two flats that share a wall "overlapped" by 5.2 m³ | Every pair of neighbours could be accused |
| A23 | A flat that was never measured got the approved area, so its deviation was 0% and it passed. The limits of 2 and 5% called statutory have no source | A vacuous pass with a legal reference |
| A24 | The documents describe a pass within two standard errors | The worse the sensor, the easier it is to pass |
| A25 | The IFC reader replaced every room by a square, 20 m² if no area was given, and labelled every file REAL | The expected model was invented |
| A26 | Units of DXF drawings were ignored | A room drawn in millimetres became a million times larger |
| A27 | A storey was the convex hull of its rooms | Courtyards and gaps counted as built |
| A28 | An unclear change of a flat got a new ID without asking anyone | The registry could split one flat into two |
| A29 | The hash of a version did not cover the approved area, the error or the signature | They could be changed unnoticed |
| A30 | Objects without a place were returned by every map search | Wrong neighbours |
| A31 | The point spacing of a LiDAR file was the distance between random points | 21.6 m instead of 0.5 m |
| A32 | The parcel was never registered, and parking bays hung on the building instead of the basement | Containment could not be checked |
| A33 | Missing evidence was recorded as aerial evidence (E1) | Invented evidence |
| A34 | An unknown place got the law of Mumbai | Wrong legal basis |
| A35 | Coordinates outside the grid were clipped silently | Different places shared a cell |
| A36 | Every building in two lists carried a green "Verified". A real tower in Singapore had invented lease terms, shares and a survey plan number | The same harm as A17; our own clean-up had missed it |
| A37 | An old console showed "Cryptographic Sign-Off Recorded" without contacting the server | A pretended signature |

The fixes and their tests are in `tests/regression/`.
