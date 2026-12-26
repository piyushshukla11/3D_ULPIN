#!/usr/bin/env python3
"""Is every quote in citations_check.md really in its source, and is every source of the paper in the table?

    python research/tools/check_quotes.py FOLDER

FOLDER holds one text file per source, named like the key (pdftotext output is fine). Most sources may not be copied into this repository, so
the folder stays on your computer. Without FOLDER only the second question is answered.
"""
import pathlib
import re
import sys
import unicodedata

ROOT = pathlib.Path(__file__).resolve().parents[2]
TABLE = ROOT / "research" / "citations_check.md"


def plain(text: str) -> str:
    """Lower case, no line breaks, no hyphens at line ends, simple quotes: what differs between a PDF and a quote."""
    text = unicodedata.normalize("NFKC", text).replace("&nbsp;", " ").replace("`", "")
    text = re.sub(r"[‘’´]", "'", re.sub(r"[“”]", '"', text))
    return re.sub(r"\s+", " ", re.sub(r"(\w)[-\u00ad]\s*\n\s*(\w)", r"\1\2", text)).lower()


def rows():
    for line in TABLE.read_text(encoding="utf-8").splitlines():
        cells = [c.strip() for c in line.strip("|").split(" | ")]
        if line.startswith("| `") and len(cells) >= 4:
            yield re.findall(r"`(\w+)`", cells[0])[0], re.findall(r"“([^”]+)”", cells[2]), cells[3]


def main() -> int:
    table, wrong = list(rows()), []
    cited = {k.strip() for m in re.findall(r"\\cite\{([^}]*)\}", (ROOT / "paper" / "main.tex").read_text(encoding="utf-8")) for k in m.split(",")}
    listed = {key for key, *_ in table}
    wrong += [f"cited in the paper but not in the table: {k}" for k in sorted(cited - listed)]
    wrong += [f"in the table but not cited: {k}" for k in sorted(listed - cited)]
    checked = 0
    if len(sys.argv) > 1:
        for key, quotes, _ in table:
            file = pathlib.Path(sys.argv[1]) / f"{key}.txt"
            text = plain(file.read_text(encoding="utf-8", errors="ignore")) if file.exists() else None
            for q in quotes:
                checked += 1
                if text is None or any(plain(part) not in text for part in q.split(" … ")):
                    wrong.append(f"{key}: {'no text' if text is None else 'not found'}: {q[:90]}")
    compared = f"{checked} quotes found in their sources" if len(sys.argv) > 1 else "quotes not compared, no folder given"
    print("\n".join(wrong) or f"{len(cited)} sources are all in the table; {compared}")
    return bool(wrong)


if __name__ == "__main__":
    sys.exit(main())
