# Research behind 3D ULPIN

This folder holds the evidence for the project: what was read, what data exists, what the law says, what other
teams have built, and what is wrong with our own code. The code in `src/` acts on it.

| Start here | |
|---|---|
| [`novelty.md`](novelty.md) | What the paper may and may not claim |
| [`audit/`](audit/) | 37 findings about our own project, each with a check you can run: 0 pass on the old code, 37 on the new |
| [`legal/statutes.md`](legal/statutes.md) | Which laws apply, checked at source |
| [`literature_matrix.csv`](literature_matrix.csv) | 79 references: main finding, how we use it, how much was read |
| [`notes/`](notes/) | Reading notes with exact quotes |
| [`similar_projects.md`](similar_projects.md) | 73 other public projects on the same problem |
| [`datasets/`](datasets/) | Every dataset and model considered, with licences and small samples |
| [`repos.md`](repos.md) | Related open-source tools |
| [`citations_check.md`](citations_check.md) | Every source of the paper, what we say about it, and the passage behind it |
| [`conferences.md`](conferences.md) | Where the paper could go: deadlines, formats and rules |
| [`recheck.md`](recheck.md) | What we got wrong and corrected |
| [`progress.md`](progress.md) | Log of the work on this folder |

## How the search was done

- **Sources:** OpenAlex for papers (55 queries, `search_log.csv`), web search for official documents, law and
  datasets (`web_search_log.csv`), GitHub for similar projects.
- **Screening:** 780 titles, screened by title, then abstract, then text.
- **Stopping rule:** stop when two rounds in a row add nothing that changes a claim. The last two rounds (25 queries)
  met it.
- **Reading level is recorded for every reference.** 6 were read in full, 39 in key sections, the rest as abstracts or
  less. Entries marked "title and metadata" are listed for follow-up and support no claim.

## Rebuilding

```bash
python research/tools/search_openalex.py "your query"     # adds to the search log
python research/tools/build_bibliography.py               # rebuilds references.bib and the matrix from DOIs
python research/tools/fetch_papers.py                     # downloads open copies that are not stored here
python research/audit/run.py                              # runs the audit against this checkout
```

`papers/` contains only papers whose licence allows redistribution. The rest are linked.
