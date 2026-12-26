# Decisions

What was decided, why, and what would make us change our mind. Older decisions are in the [archive](../archive/README.md).

| # | Decision | Why | Would change if |
|---|---|---|---|
| 1 | A permanent ID **and** a key from the shape | The official 2D ID changes whenever a parcel is divided. A permanent name alone cannot be recomputed from a survey | The Department of Land Resources publishes a 3D scheme |
| 1b | A random public ID besides both | The ID contains the parcel number, which reveals the place. The concept paper of the Department suggests a random number with the code of the state | – |
| 2 | Check character after ISO 7064 MOD 37,36 | Finds every single wrong character. It misses 72 of 45,360 swaps, and we say so | – |
| 3 | Every check can answer "cannot tell" | Otherwise missing evidence looks like a pass, which is what the old code did | – |
| 4 | 95% certainty for a pass and for a violation | Common in measurement standards, and it limits both mistakes | An authority sets another value |
| 5 | Natural key with 50 cm cells and one stored offset per corner | Best of six in E2: it survives surveys and still notices moved walls | A survey of Indian buildings shows larger errors |
| 6 | Volumes are compared at map coordinates in double precision | The old way turned a true overlap of 1.2 m³ into 5.6 m³, and called two flats that share a wall an overlap of 5.2 m³ | – |
| 7 | Rooms are grouped by two small models and an optimiser | 93.0% of flats instead of 54.3% for the best simple rule (E7). Runs on any processor | Indian plans show other results |
| 7b | The training plans of the network are varied: walls, sizes, missing labels and doors | Trained on the Swiss plans as they are, it is as good at home, but on storeys drawn in another style three trainings gave 75.7 to 97.7 percent, and 47.7 to 81.6 percent from shapes, against 83.4 to 87.4 percent (E7, repeated) | – |
| 7c | What a model proposes is registered only with the name of a person | Confidence is an average, not a promise for one flat | – |
| 8 | A floor count is a range, or no answer | A single number was wrong for one building in five and did not say so | A plan or facade photo is available: then use that |
| 9 | Two GPU modes. They change speed and proposals, never rules | Asked for by the team. A verdict must not depend on a graphics card | – |
| 10 | Both photo models stay, although the large one is not measurably better | It may help on roofs the small one does not know. Unproven, and stated as such | E8 on Indian photos decides |
| 11 | No model for LiDAR points | Airborne LiDAR comes with buildings marked, and we found no open airborne LiDAR of Indian cities | Such data appears |
| 12 | No reader for scanned plans | The usual training data (CubiCasa5K) may not be used commercially, which does not suit a public service | Plans with a suitable licence |
| 13 | No language model, no blockchain | Neither would answer an open question here. Signed checkpoints do what a blockchain was meant for | – |
| 14 | SQLite, one process | A lookup takes 0.03 ms with a million objects (E10). Nothing to install | Many offices write at the same time |
| 15 | The ranking of findings starts to learn after 200 decisions | With 50 it was worse than sorting by severity (E9) | Real decisions exist |
| 16 | Old measurements were withdrawn | No script produced them | – |
| 17 | `backend/api/main.py` stays as a small forwarding file | The hosted server starts from that path | The start command there is changed |
| 18 | Tunnels, elevated corridors and airspace are "assumed" | We found no law that lets them be registered on their own | A lawyer or a new Act says otherwise |
