#!/usr/bin/env python3
"""Walk through the live demo of talk/demo.md in a real browser and stop at the first thing that is not as described there.

    ./run.sh --demo                                   in one terminal, started again before each check
    python scripts/demo_check.py                      in another; exit code 0 means the demo is ready
    python scripts/demo_check.py --offline            the same with the internet cut off
    python scripts/demo_check.py --record FOLDER      the same, saved as a video without the loading pauses, and one picture per step
    python scripts/demo_check.py --pictures docs/images      the same, and takes the pictures of the README again

Needs `pip install playwright` and `playwright install chromium`.
"""
import argparse
import json
import pathlib
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

SLOW = 8.0  # seconds after which an audience gets restless
LOCAL = ("127.0.0.1", "localhost", None)
SIZE = {"width": 1440, "height": 810}
# The pictures of the README. A map picture has to show the credits of the map, so "city" is never cropped.
PICTURES = {"1": "city.jpg", "3": "building.png", "4": "walk.png", "5": "flats.png", "10": "survey.png"}
LOADED = """() => { const s = window.__CESIUM_VIEWER__.scene, t = [...Array(s.primitives.length).keys()].map(i => s.primitives.get(i));
             return s.globe.tilesLoaded && t.every(x => !x.show || x.tilesLoaded !== false); }"""


def on_battery():
    """Linux only. Laptops slow down on battery, and then the same route takes several times as long."""
    return any(f.read_text().strip() == "Discharging" for f in pathlib.Path("/sys/class/power_supply").glob("BAT*/status"))


def cut(raw, video, scenes):
    """Keep the start of each click, and what the page then shows; leave out the time in between, when it only loads."""
    keep = []
    for clicked, shown, left in scenes:
        keep += [(clicked, left)] if shown - clicked < 4 else [(clicked, clicked + 1.5), (shown - 1, left)]
    chosen = "+".join(f"between(t,{a:.2f},{b:.2f})" for a, b in keep)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", raw, "-vf", f"select='{chosen}',setpts=N/FRAME_RATE/TB", "-c:v", "libx264", "-crf", "20",
                    "-pix_fmt", "yuv420p", video], check=True)


def picture(page, step, folder):
    """One picture of the README: the window if one is open, otherwise the whole page."""
    target, name = page, PICTURES[step]
    if name == "city.jpg":
        page.wait_for_function(LOADED)
        page.wait_for_timeout(1500)
    elif name == "building.png":
        page.get_by_role("button", name="ISO", exact=True).first.click()
        page.wait_for_timeout(1500)
    elif step in ("5", "10"):       # a taller window, so that nothing has to be scrolled
        target = page.locator(".modal-container")
        page.set_viewport_size({**SIZE, "height": 1400})
        target.evaluate("e => { e.lastElementChild.style.maxHeight = 'none'; }")
        page.wait_for_timeout(500)
    target.screenshot(path=folder / name, **({"type": "jpeg", "quality": 80} if name.endswith("jpg") else {}))
    page.set_viewport_size(SIZE)


def route(page, online):
    """The steps of talk/demo.md. Each yields its name once the page shows what the text promises, and how long to look at it."""
    window = page.locator(".modal-container")

    def tab(name):
        window.get_by_role("button", name=name, exact=True).click()

    yield "0 Start page", expect(page.locator("#landing-launch-btn")).to_be_visible()

    page.locator("#landing-launch-btn").click()
    page.get_by_role("tab", name="Singapore").first.click()
    yield "1 City", expect(page.get_by_text("Back to Earth Orbit")).to_be_visible(), 9
    if online:      # Google, Cesium and Esri require their credits to be visible, so nothing may cover them
        credits = page.locator("#map-credits")
        expect(credits).to_contain_text(re.compile("Google|Esri"))
        for x in (30, SIZE["width"] // 2, SIZE["width"] - 30):
            credits.click(position={"x": x, "y": 3}, trial=True)

    page.keyboard.press("/")
    page.keyboard.type("Marina One", delay=80)
    page.get_by_text("Marina One — East Tower (Residences)", exact=True).first.click()
    yield "2 Building", expect(page.get_by_text("Not checked yet").first).to_be_visible(), 5

    page.get_by_role("button", name="Walk Inside").first.click()
    yield "3 Whole building", expect(page.get_by_text("INVENTED ROOMS, NOT A SURVEY").first).to_be_visible(), 4

    page.get_by_role("button", name="First Person").first.click()
    page.wait_for_timeout(1500)
    for _ in range(9):
        page.keyboard.press("PageUp")
        page.wait_for_timeout(350)
    expect(page.get_by_text("Apt 9A").first).to_be_visible()
    page.keyboard.down("w")
    page.wait_for_timeout(1200)
    page.keyboard.up("w")
    yield "4 First person", expect(page.get_by_text("First-Person Walk")).to_be_visible(), 3

    page.get_by_role("button", name="Back to City Map").first.click()
    page.get_by_role("button", name="OpenAPI").first.click()
    tab("Find flats")
    tab("Find the flats")
    yield "5 The model proposes", expect(window.get_by_text("In truth this storey has 3 flats. The model found 2 of them exactly.")).to_be_visible(), 4

    window.get_by_role("button", name="Approve and register").first.click()
    yield "6 Refused without a name", expect(window.get_by_role("alert")).to_contain_text("approve"), 3

    window.get_by_label("Your name").fill("A. Examiner")
    window.get_by_role("button", name="Approve and register").first.click()
    yield "7 Registered with a name", expect(window.get_by_text("public ID")).to_be_visible(), 3

    tab("Register")
    tab("Allocate an ID")
    yield "8 A flat 3.00 m high", expect(window.get_by_text("201 CREATED")).to_be_visible(), 3

    tab("Add a survey")
    window.locator("input[type=number]").nth(2).fill("3.30")
    window.locator("select").select_option("phone")
    tab("Compare what the survey saw with the registered shape")
    top = window.locator("details > div", has_text="T3_TOP_HEIGHT")
    expect(top).to_contain_text("UNVERIFIABLE")
    top.scroll_into_view_if_needed()
    yield "9 Phone: cannot tell", expect(top).to_contain_text("Smallest violation it could prove: 41 cm"), 6

    window.locator("select").select_option("scan")
    tab("Compare what the survey saw with the registered shape")
    top.scroll_into_view_if_needed()
    yield "10 Laser scan: proven", expect(top).to_contain_text("FAIL"), 6


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--site", default="http://127.0.0.1:5181")
    ap.add_argument("--server", default="http://127.0.0.1:8031")
    ap.add_argument("--offline", action="store_true")
    ap.add_argument("--record", type=pathlib.Path)
    ap.add_argument("--pictures", type=pathlib.Path)
    ap.add_argument("--wait", type=int, default=100, help="seconds on the start page, where the cities load in advance")
    args = ap.parse_args()
    try:
        health, log = (json.load(urllib.request.urlopen(args.server + path, timeout=5)) for path in ("/health", "/audit/verify"))
    except OSError:
        sys.exit(f"No server at {args.server}. Start it with ./run.sh --demo")
    if health["read_only"]:
        sys.exit("The server is read-only, so nothing can be registered. Start it with ./run.sh --demo")
    if log["entries"]:
        sys.exit("The registry has been used, and it refuses to register the same flat twice. Stop ./run.sh --demo and start it again; that empties it.")

    if on_battery():
        print("This computer runs on battery. Plug it in and choose the fastest power mode, or the demo will be slow.")

    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-angle=gl-egl", "--ignore-gpu-blocklist"])
        extra = {}
        if args.record:
            args.record.mkdir(parents=True, exist_ok=True)
            extra = {"record_video_dir": str(args.record / "raw"), "record_video_size": SIZE}
        context = browser.new_context(viewport=SIZE, **extra)
        if args.offline:
            context.route("**/*", lambda r: r.continue_() if urlparse(r.request.url).hostname in LOCAL else r.abort("internetdisconnected"))
        filming = time.time()
        page, faults, scenes = context.new_page(), [], []
        page.on("pageerror", lambda e: faults.append(str(e)))
        page.set_default_timeout(30000)
        # The highest setting draws the grey OpenStreetMap blocks over the photos; pictures look better without them.
        page.goto(args.site + ("/?quality=balanced" if args.pictures else ""), wait_until="domcontentloaded")
        page.wait_for_timeout(1000 * args.wait)
        page.set_default_timeout(90000)      # slow is reported, only wrong is an error
        expect.set_options(timeout=90000)
        start = time.time()
        for name, _, *hold in route(page, not args.offline):
            shown = time.time()
            took = shown - start
            print(f"{took:5.1f} s  {'SLOW' if took > SLOW else 'ok  '}  {name}", flush=True)
            page.wait_for_timeout(1000 * (hold[0] if hold else 3))
            if args.record:
                page.screenshot(path=args.record / f"{name.split()[0].zfill(2)}.png")
            if args.pictures and name.split()[0] in PICTURES:
                args.pictures.mkdir(parents=True, exist_ok=True)
                picture(page, name.split()[0], args.pictures)
            scenes.append((start - filming, shown - filming, time.time() - filming))
            start = time.time()
        context.close()
        if args.record:
            raw = pathlib.Path(page.video.path())
            if shutil.which("ffmpeg"):
                video = args.record / "demo.mp4"
                cut(raw, video, scenes)
                shutil.rmtree(raw.parent)
                raw = video
            print("video:", raw)
        browser.close()
    if faults:
        sys.exit("The page reported errors:\n" + "\n".join(faults))
    print("The demo is ready" + (", also without internet." if args.offline else "."))


if __name__ == "__main__":
    main()
