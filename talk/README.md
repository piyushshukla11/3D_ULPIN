# Talk

| File | What it is |
|---|---|
| [`slides.pptx`](slides.pptx) | 12 slides for the talk, 6 more for questions, with speaker notes in simple English |
| [`slides.pdf`](slides.pdf) | The same as PDF, in case PowerPoint is missing |
| [`demo.md`](demo.md) | The live demo, step by step, and what to do when something fails |
| [`questions.md`](questions.md) | Questions that will come, with short answers |

## How long

| Time | Show |
|---|---|
| 10 minutes | Slides 1 to 3, 5 to 8, 10 with the recorded video (about 75 seconds), 11 and 12 |
| 15 minutes | All 12 slides, the demo as video |
| 20 minutes | All 12 slides, the demo live |

Each note says how long its slide takes. Rehearse aloud with a clock at least twice.

## Before the day

- Put names, affiliations and the name of the conference on slide 1. Check whether the conference has a template of its own.
- Everyone who may get questions reads [`questions.md`](questions.md), and the limits in [`limitations.md`](../docs/evaluation/limitations.md).
- Go through "Before the talk" in [`demo.md`](demo.md).

## Changing the slides

`python scripts/slides.py` builds the file from the results. You may also edit it in PowerPoint. `scripts/check_claims.py` then still compares every percentage and
decimal number, notes included, with the result files. Building it again overwrites edits made in PowerPoint.
