#!/usr/bin/env python3
"""Fail when a document links to a file, a picture or a heading that does not exist."""
import html
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
SKIP = ("docs/archive/", "docs/problem/", "progress.md")   # kept as they were written
CODE = re.compile(r"```.*?```|`[^`\n]*`", re.S)
LINK = re.compile(r"""\]\(([^)\s]+)|\b(?:href|src|srcset)="([^"]+)\"""")


def anchors(path: pathlib.Path) -> set[str]:
    """The names GitHub gives to the headings of a document."""
    names: list[str] = []
    for title in re.findall(r"^#{1,6} +(.+?) *$|<h[1-6][^>]*>(.*?)</h[1-6]>", re.sub(r"```.*?```", "", path.read_text(encoding="utf-8"), flags=re.S), re.M):
        text = re.sub(r"\]\([^)]*\)|<[^>]+>", "", html.unescape("".join(title)))
        name = re.sub(r"[^\w\- ]", "", text.lower()).replace(" ", "-")
        names.append(name + (f"-{names.count(name)}" if name in names else ""))
    return set(names)


def broken_links() -> list[str]:
    listed = subprocess.run(["git", "ls-files", "-co", "--exclude-standard", "*.md"], cwd=ROOT,
                            capture_output=True, text=True, check=True).stdout.splitlines()
    found = []
    for name in listed:
        page = ROOT / name
        if name.startswith(SKIP) or not page.exists():
            continue
        for link in map("".join, LINK.findall(CODE.sub("", page.read_text(encoding="utf-8")))):
            if re.match(r"[a-z]+:", link):
                continue
            target, _, heading = link.partition("#")
            file = page.parent / target if target else page
            if not file.exists() or (heading and file.suffix == ".md" and heading not in anchors(file)):
                found.append(f"{name}: {link}")
    return found


if __name__ == "__main__":
    found = broken_links()
    print("\n".join(found) or "all links to files, pictures and headings resolve")
    sys.exit(bool(found))
