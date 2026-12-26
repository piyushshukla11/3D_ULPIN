# Paper

Draft in the IEEE conference format. No conference has been chosen yet, so the format may have to change.

`draft.pdf` is the last build.

## Build

Any LaTeX installation works: `latexmk -pdf main.tex`, or `tectonic main.tex`, which needs no installation of TeX.

For a conference with anonymous review build `anonymous.tex` instead: the same paper without names, thanks to funders and the link to this repository.

**Do not type measured numbers.** Each one is a command such as `\flatsBoth`, listed in `docs/claims.yaml` and written to `numbers.tex` from the result files by
`make tables`. The figures come from `scripts/figures.py`.

## Before it is submitted

- [ ] Names, affiliations and order of the authors
- [ ] Conference, template and page limit: candidates in [conferences.md](../research/conferences.md)
- [ ] **Every author reads the paper, checks the statements about other work against the sources, and can defend them**
- [ ] Acknowledgment: funding, and the use of AI tools. IEEE wants AI-generated content in
      text, figures or code named there, with the system and the sections concerned
      ([IEEE rule](https://open.ieee.org/author-guidelines-for-artificial-intelligence-ai-generated-text/)); other publishers have similar rules
- [ ] If the review is anonymous: `anonymous.tex`, and a file name without a name
- [x] Permission of the whole team to publish the code, with a licence: Apache-2.0, 26 December 2026
- [ ] Read [review.md](review.md): the objections that a strict reviewer may raise, and our answers
- [ ] Better: one Indian building with an approved plan and a survey. It would answer the first question every reviewer will ask
