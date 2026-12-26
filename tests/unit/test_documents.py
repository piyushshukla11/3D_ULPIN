"""The link check has to notice what a reader would notice."""
import importlib.util
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("check_docs", ROOT / "scripts" / "check_docs.py")
check_docs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check_docs)


def test_headings_get_the_names_github_gives_them(tmp_path):
    page = tmp_path / "a.md"
    page.write_text("# Quick start\n## T0 to T4: the *checks*\n## [Data](x.md)\n## Data\n```\n# not a heading\n```\n<h1 align=\"center\">3D ULPIN</h1>\n")
    assert check_docs.anchors(page) == {"quick-start", "t0-to-t4-the-checks", "data", "data-1", "3d-ulpin"}


def test_missing_files_pictures_and_headings_are_found(tmp_path, monkeypatch):
    (tmp_path / "b.md").write_text("# Here\n")
    (tmp_path / "a.md").write_text('[ok](b.md#here) [no](b.md#there) [gone](c.md) <img src="d.png"> `[code](e.md)` [web](https://x.org) [self](#nothing)\n')
    monkeypatch.setattr(check_docs, "ROOT", tmp_path)
    monkeypatch.setattr(check_docs.subprocess, "run", lambda *a, **k: type("Listed", (), {"stdout": "a.md\nb.md\n"}))
    assert check_docs.broken_links() == ["a.md: b.md#there", "a.md: c.md", "a.md: d.png", "a.md: #nothing"]


def test_the_documents_have_no_broken_links():
    assert check_docs.broken_links() == []
