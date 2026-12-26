# Re-check of the plan's claims

Every claim in the first plan was checked again on 24 December 2026. This page records what changed, including
corrections made after the second plan was approved.

| Earlier statement | What the check found | Status |
|---|---|---|
| Nobody has combined probability with an undecided result for flats | Subashini et al. (10 December 2026) propose exactly that for flat areas, without an evaluation | **Corrected**; claim narrowed, see `novelty.md` |
| "Smallest provable violation" is our idea | It is Baarda's minimal detectable bias, long used in geodesy, applied to a new problem | **Corrected**; credited |
| 30 similar repositories | 73 with a README | **Corrected** |
| The 50 m metro zone has nothing to do with the 1978 Act | The Act's text: building can be banned within at most 20 m (s. 21); 50 m is the limit for strengthening buildings (s. 23). MMRC's 50 m approval zone comes from its notice | **Settled** from the Act's text |
| Tunnels rest on the 2013 land acquisition Act | The metro basis is the "right of user" in the 1978 Act (ss. 6, 7, 10) | **Corrected** |
| One share rule for both states | Karnataka: private area ratio. Maharashtra: percentage written in the declaration | **Corrected** |
| Average satellite height error is 5.5 m | World average. Asian test cities: 5.9 m | **Corrected** |
| New key survives 98.8% of re-surveys | One-axis test. Full 3D boxes: 100% at 1-2 cm noise, 78.2% at 5 cm with 25 cm cells | **Corrected**; E2 measures it properly |
| H3 uses an optimisation solver | Imported, never called | **Corrected** |
| 8 of the largest code findings | Re-run from scratch, same results | **Confirmed** |
| An insider can rebuild the audit chain | Done in a test: the checker still said "valid" | **Confirmed** |

## Corrected while building (25 December 2026)

| Earlier statement | What the measurement showed |
|---|---|
| The old overlap check reported 0 for a true overlap of 1.2 m³ | Its exact part did. A rough estimate then answered instead: 5.6 m³. It also reported 5.2 m³ for flats that only share a wall (A22) |
| M3 needs a high-end GPU for its graph network | The finished network has 2.4 MB and runs on any processor, so both modes use it |
| A model that is right on unseen homes is right | The network with the leak was better on unseen Swiss sites and failed on every normally drawn plan |
| Varied training plans decide whether M3 works on plans from elsewhere: 75.7% without, 96.9% with (stated until 26 December 2026) | Mostly the luck of one training. Repeated: 75.7 to 97.7 percent without (3 trainings), 87.7 to 98.0 with (5). What holds: from bare shapes 47.7 to 81.6 against 83.4 to 87.4, and a better worst case everywhere. At home nothing of this shows |
| M1 allows at most 5% false alarms | Only if the stated error of the survey is right. When it is really twice as large, 20.5% (E4) |
| The key survives because of one stored shift per flat (version 2) | On real flats that kept only 28% of the keys at 5 cm. One offset per corner (version 3) keeps 86.5% (E2) |
| The key always notices a wall moved by 50 cm | In 99.6% of cases (E2) |
| The large photo model gives about 1.5 points better outlines | No measurable gain once heights are used: +0.1 points, 95% interval from -1.7 to +2.2 (E8) |
| The graph network recovers 94.0% of flats when the plan shows doors | **Inflated by a data leak.** Swiss Dwellings lists 76% of the entrance doors more than once, usually once for the flat and once for the staircase, but only 5% of the inner doors. The network read the entrance from the count and failed on every plan drawn normally. Found by trying the finished system on a drawn storey. Doors are now counted once and all models were trained again; E7 holds the new numbers |
| Every real building was cleaned of invented claims (A17) | "Verified" labels and invented lease terms had survived; found and removed (A36) |

**Still unconfirmed:** whether the Telegraph Act repeal is in force; the current text of section 6 of the Maharashtra
Act; how any model here performs on Indian buildings.
