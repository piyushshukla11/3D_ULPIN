# The draft, read as a strict reviewer would

Done on 26 December 2026, before anyone outside the team has seen the paper. A real reviewer may find more.

## Objections that were fixed in the text

| Objection | What changed |
|---|---|
| "Statements about other work are not always right" | All 36 sources checked against their text. Five statements corrected, see [citations_check.md](../research/citations_check.md) |
| "6.0% is above the promised 5%" | The paper now says that two points are within the noise of 400 surveys |
| "Why 95% and 90%?" | It now says that both are settings which an authority should choose by the harm of each mistake |
| "In Table III your bold row is not always the best" | The caption says what bold means |
| "Has anybody used this?" | The limits now say that no examiner, surveyor or land office has tried it |
| "Rounding to 10 cm is a straw man" | The text says that the project it comes from rounds positions more finely, which survives even less |
| "One training run may be luck" Trained again from other random starts. At home the result holds (91.5 to 93.3 percent). On the drawn storeys it moves by ten points, and our claim that varied training decides whether the method travels was mostly luck. The section is rewritten |

## Objections that stand

| Objection | Honest answer | What would settle it |
|---|---|---|
| **Nothing is measured on an Indian building** | True. It is the largest gap, and the paper says so in the abstract | One building with an approved plan, a survey and a measured drawing |
| Surveys are simulated with normal errors and always find the same corners | True. The survival of the key is an upper bound | Two real surveys of the same flats |
| The tests of the rule use four kinds of violation that we chose; the average over sizes from 5 cm to 2 m depends on that choice | True. The curves for each kind are in `results/E03_defects.json` | Violations from real cases |
| The invented storeys come from our own program, and a part of them helped to choose the share of the two models | True. Those in the test were drawn later, but by the same program. They show another style, not another country | Plans from other builders |
| The simple rules are weak opponents for the flats | They are the best we could think of, tuned on validation homes. We found no published method to compare with | A second team, or a shared benchmark |
| Five and three trainings are few, and each kind of plan has only one test set | True. The ranges are what we saw, not limits | More trainings; averaging several networks should also make the result steadier |
| The Swiss data was drawn by one company | True. Test sites are new, the way of drawing is not | Data from elsewhere |
| Floor counts, photos and speed are a second paper | Fair. They are short because they are supporting parts, and two of them are negative results | Cut them if pages are short |
| The minimal detectable bias is old | The paper says so. The new part is reporting it for property rules | – |
| The mapping of the law is a layman's | True, and marked | A lawyer |

## What to cut first if pages are short

1. Section V-F (system) down to two sentences.
2. Floor counts and buildings in photos down to one paragraph.
3. Table I (checks), if the workflow figure stays.

Keep the paragraph "One training is not enough". It is the most useful lesson of the paper.

## Still missing: the statement on AI tools

IEEE wants AI-generated content in text, figures or code named in the acknowledgments, with the system and the sections concerned; GIScience also asks for the version and the reason. The authors
have to write and agree on this statement themselves, and every word has to be true. The answer to question 21 in [questions.md](../talk/questions.md) has to say the same.
