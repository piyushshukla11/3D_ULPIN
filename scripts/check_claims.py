#!/usr/bin/env python3
"""Fail when a number in the documents does not match the result file it comes from.

docs/claims.yaml lists the numbers. Two things are checked for each document named there:
  1. every number listed for the document stands in it, written exactly as the result file gives it;
  2. every percentage, decimal or large number in the document is listed, either as a result or as a constant with a reason.
Documents under `free` may quote any result, so only the second check applies to them. Slides are read with their speaker notes.
The paper takes its numbers from the same list: `--paper` writes them as LaTeX commands to paper/numbers.tex.
"""
import html
import json
import re
import sys
import zipfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
LIST = ROOT / "docs" / "claims.yaml"
PAPER = ROOT / "paper" / "numbers.tex"
NUMBER = re.compile(r"(?<![\w.,/-])\d{1,3}(?:,\d{3})+(?![\w,])|(?<![\w.,/-])\d+(?:\.\d+)?%|(?<![\w.,/-])\d+\.\d+(?!\w|[.,]\d)")


def value(source: list):
    """[E07_units, results, doors only, …, flats_recovered] from results/E07_units.json"""
    name, *keys = source
    path = ROOT / name if name.endswith(".json") else ROOT / "results" / f"{name}.json"
    found = json.loads(path.read_text(encoding="utf-8"))
    for k in keys:
        found = found[int(k)] if isinstance(found, list) else found[str(k)]
    return found


def written(v: float, form: str) -> str:
    """percent 1 → 94.0%, points 1 → 11.1, number 2 → 0.08, count → 10,066, cm → 15"""
    kind, _, digits = form.partition(" ")
    digits = int(digits or 0)
    if kind == "count":
        return f"{v:,.0f}"
    if kind == "percent" and v in (0, 1):
        return f"{100 * v:.0f}%"
    text = f"{v * {'percent': 100, 'points': 100, 'cm': 100}.get(kind, 1):.{digits}f}"
    if kind == "percent" and float(text) in (0, 100):
        raise ValueError(f"{v} would be rounded to {text}%")
    return text + ("%" if kind == "percent" else "")


def slides(path: Path) -> str:
    """All text of a presentation, one paragraph per line, with the speaker notes."""
    with zipfile.ZipFile(path) as z:
        parts = [z.read(f).decode("utf-8") for f in sorted(z.namelist()) if re.fullmatch(r"ppt/(slides|notesSlides)/[^/]+\.xml", f)]
    return "\n".join(html.unescape("".join(re.findall(r"<a:t>([^<]*)</a:t>", p))) for part in parts for p in part.split("</a:p>"))


def prose(path: Path) -> str:
    """The text of a document without code, link targets, comments and HTML tags."""
    text = slides(path) if path.suffix == ".pptx" else path.read_text(encoding="utf-8")
    for pattern, new in (("−", "-"), (r"```.*?```", " "), (r"<!--.*?-->", " "), (r"</?[a-z][^<>]*>", " "), (r"`[^`\n]*`", " "), (r"\]\([^)]*\)", "]"), (r"https?://\S+", " ")):
        text = re.sub(pattern, new, text, flags=re.S)
    return text


def problems(claims) -> list[str]:
    found, listed, files, results = [], {}, {k: ROOT / v for k, v in claims["documents"].items()}, set()
    for name, c in claims["results"].items():
        try:
            text = written(value(c["from"]), c["as"])
        except (KeyError, IndexError, TypeError, ValueError, OSError) as error:
            found.append(f"{name}: {type(error).__name__} {error}")
            continue
        results.add(text.lstrip("-"))
        if c["as"].startswith("points"):
            results.add(text.lstrip("-") + "%")      # the end of a range, as in 87.7 to 98.0%
        for doc in c.get("in", []):
            listed.setdefault(doc, set()).add(text)
            if not re.search(rf"(?<![\d.,]){re.escape(text)}(?![\d%]|[.,]\d)", prose(files[doc])):
                found.append(f"{claims['documents'][doc]}: {name} should read {text}")
    general = {str(k) for k in claims["constants"]["everywhere"]}
    for doc, path in files.items():
        text = prose(path)
        for phrase in claims["phrases"]:
            text = re.sub(phrase, " ", text)
        known = {t.lstrip("-") for t in listed.get(doc, set())} | general | {str(k) for k in claims["constants"].get(doc) or {}} | (results if doc in claims["free"] else set())
        found += [f"{claims['documents'][doc]}: {n} is not in docs/claims.yaml" for n in sorted(set(NUMBER.findall(text)) - known)]
    return found


def paper(claims) -> str:
    lines = ["% Written by scripts/check_claims.py --paper from the result files. Do not edit."]
    for name, c in claims["results"].items():
        text = written(value(c["from"]), c["as"]).replace("%", r"\%").replace("-", "$-$").replace(",", "{,}")
        lines.append(rf"\newcommand{{\{name}}}{{{text}}}")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    claims = yaml.safe_load(LIST.read_text(encoding="utf-8"))
    if "--paper" in sys.argv:
        PAPER.parent.mkdir(exist_ok=True)
        PAPER.write_text(paper(claims), encoding="utf-8")
        print(f"wrote {PAPER.relative_to(ROOT)}")
        sys.exit()
    found = problems(claims)
    if not found and PAPER.exists() and PAPER.read_text(encoding="utf-8") != paper(claims):
        found = ["paper/numbers.tex is out of date: run python scripts/check_claims.py --paper"]
    print("\n".join(found) or f"{len(claims['results'])} numbers match their result files")
    sys.exit(bool(found))
