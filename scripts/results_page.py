#!/usr/bin/env python3
"""Write docs/evaluation/results.md from the result files. `--check` only tells whether the page is up to date."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGE = ROOT / "docs" / "evaluation" / "results.md"


def result(name):
    return json.loads((ROOT / "results" / f"{name}.json").read_text(encoding="utf-8"))


def pct(v, digits=1):
    """A share as text. "0%" and "100%" only when it is exactly that."""
    if v is None:
        return "–"
    if v in (0, 1):
        return f"{100 * v:.0f}%"
    while digits < 4 and float(f"{100 * v:.{digits}f}") in (0, 100):
        digits += 1
    return f"{100 * v:.{digits}f}%"


def span(ci, digits=1):
    return f"{100 * ci[0]:.{digits}f} to {100 * ci[1]:.{digits}f}"


def table(head, rows):
    return "\n".join(["| " + " | ".join(head) + " |", "|" + "---|" * len(head), *("| " + " | ".join(map(str, r)) + " |" for r in rows)])


def e01():
    names = {"wrong_character": "One wrong character", "swapped_neighbours": "Two neighbours swapped",
             "wrong_pair_of_equal_characters": "A wrong pair of equal characters (AA for BB)", "swapped_around_one_character": "Two characters swapped around a third"}
    return table(["Typing error", "Unnoticed", "Possible cases", "Caught"], [(names[k], f"{v['unnoticed']:,}", f"{v['possible']:,}", pct(v["caught"], 2))
                                                                             for k, v in result("E01_check_character")["results"].items()])


def e02():
    d = result("E02_keys")
    rows = [(k.replace("M2: 50 cm cells, offset per corner", "**M2: 50 cm cells, offset per corner**"),
             *(pct(v["survives_survey_error_m"][s]["share"], 0) for s in ("0.01", "0.02", "0.05", "0.1")), pct(v["notices_moved_wall_m"]["0.5"], 0),
             v["different_flats_with_equal_keys"]) for k, v in d["results"].items()]
    s = d["search_among_registered"]
    f = s["survey_error_m"]
    return (f"{d['flats']:,} real flat outlines from Switzerland, turned at random; survey errors are simulated.\n\n" + table(
        ["Key", "Survives 1 cm", "2 cm", "5 cm", "10 cm", "Notices a wall moved by 50 cm", "Different flats with equal keys"], rows)
        + "\n\n![Share of keys that survive a survey, and share of moved walls that are noticed](figures/natural_key.svg)\n\n"
        f"Search for a surveyed flat among {s['registered']:,} registered ones: found in {pct(f['0.02']['found'])} (2 cm) and {pct(f['0.05']['found'])} (5 cm), "
        f"otherwise nothing is found. A wrong flat was returned {f['0.02']['wrong_flat'] + f['0.05']['wrong_flat']} times.")


def e03():
    d = result("E03_defects")
    names = {"M1": "**M1 (this project)**", "fixed limits": "Fixed limits (the code until December 2026)", "two sigma": "Two-sigma rule (the documents until December 2026)"}
    rows = [(names[r], *(f"{pct(v[s]['worst_false_alarm'], 0)} / {pct(v[s]['mean_share_of_violations_passed'])}" for s in ("0.02", "0.05", "0.1", "0.5")))
            for r, v in d["summary"].items()]
    sure = {c: v["M1"]["0.05"]["-0.3"] for c, v in d["curves"].items()}
    whole = d["one_extra_storey"]
    return ("Four kinds of violation, simulated surveys, " + f"{d['repeats']} per case. Each cell shows how often a building that just keeps the limit is accused (worst case) and "
            "how many violations are passed (average).\n\n" + table(["Rule", "Survey error 2 cm", "5 cm", "10 cm", "50 cm"], rows)
            + "\n\n![False accusations and passed violations for three rules](figures/decision_rule.svg)\n\n"
            "**What this costs.** M1 answers \"cannot tell\" where the others guess. With a survey error of 5 cm, buildings that are 30 cm better than the limit "
            "are confirmed in these shares: " + ", ".join(f"{c} {pct(v['PASS'], 0)}" for c, v in sure.items()) + ". The other cases stay open.\n\n"
            f"A storey too many in a building of 12 is found in {pct(whole['0.05']['one storey too many'].get('FAIL', 0), 0)} (5 cm), "
            f"{pct(whole['0.5']['one storey too many'].get('FAIL', 0), 0)} (50 cm) and {pct(whole['1.0']['one storey too many'].get('FAIL', 0), 0)} (1 m) of surveys. "
            f"A correct building is accused in at most {pct(max(v['as planned'].get('FAIL', 0) for v in whole.values()))}.\n\n"
            "All nine kinds of defect planted in an exact building model were found every time (12 of 12 each), with "
            f"{d['findings_on_clean_model']} findings on the undamaged model.")


def e04():
    d = result("E04_provable")
    return table(["Survey", "Standard error", "Smallest provable violation", "In storeys of 3 m", "Found in simulation", "False alarms"], [
        (v["survey"], f"{float(k):g} m", f"{v['smallest_provable_m']:g} m", v["storeys_of_3_m"], pct(v["found_in_simulation"]), pct(v["false_alarms_at_the_limit"]))
        for k, v in d["smallest_provable"].items()]) + ("\n\nThe stated probabilities are right: in every tenth from 0 to 100% they differ from the true share by at most "
                                                        + pct(max(abs(b["claimed"] - b["true_share"]) for c in d["calibration"].values() for b in c)) + ".\n\n"
                                                        "**The rule trusts the stated error.** If a survey is worse than it says, false alarms rise: "
                                                        + ", ".join(f"{pct(v['false_alarms_at_the_limit'])} when the real error is {k} times the stated one"
                                                                    for k, v in d["error_understated_by_factor"].items() if k != "1") + ".\n\n"
                                                        "![Claimed probability against how often it was true](figures/calibration.svg)")


def e05():
    d = result("E05_floors")
    rows = [(k, f"{v['buildings']:,}", *(pct(x, 0) for x in v["exact"].values()), f"{pct(v['range_holds_truth'])}", pct(v["answers"], 0), pct(v["right_when_answering"], 0))
            for k, v in d["results"].items()]
    names = list(d["results"]["all"]["exact"])
    return (f"{d['buildings']['test']:,} New York buildings in city blocks the model had not seen. Promised: the range holds the true count for {pct(d['promised_coverage'], 0)}.\n\n"
            + table(["True height", "Buildings", *(f"{n}: exactly right" for n in names), "Range holds the truth", "Gives an answer", "Right when answering"], rows)
            + "\n\nAll counts above 10 are one class, so \"exactly right\" there only means \"more than 10\". Up to 5 floors the height is a useful clue. Above that the honest answer is nearly always \"cannot tell\".")


def e06():
    d = result("E06_india")
    rows = [(k, pct(v["range_holds_truth"]), pct(v["exact"]), pct(v["answers"]), pct(v.get("right_when_answering"))) for k, v in d["results"].items()]
    return (f"**Data label: {d['data_label']}.** {d['buildings']['plausible']} buildings in Mumbai and Bengaluru whose height and floor count volunteers entered in OpenStreetMap; "
            f"{d['buildings']['with both values'] - d['buildings']['plausible']} more entries were implausible and left out.\n\n"
            + table(["Model", "Range holds the truth (95% promised)", "Most likely count is right", "Gives an answer", "Right when answering"], rows)
            + "\n\nThe promise from New York **does not hold in India**. Local buildings restore it, but then the model hardly answers at all.")


def e07():
    d = result("E07_units")
    order = ["every neighbour", "H3 before this work", "doors and openings", "thin walls and doors", "trees + optimiser", "network, Swiss plans only + optimiser",
             "network + optimiser", "both models",
             "M3: both models + optimiser"]
    rows = [(f"**{m}**" if m.startswith("M3") else m, *(f"{pct(v[m]['flats_recovered'])} ({span(v[m]['ci95'], 0)})" for v in d["results"].values())) for m in order]
    gain = {plan: next(x for x in v if x["against"] == "both models") for plan, v in d["differences"].items()}
    x = d["invented_storeys"]
    drawn = [(f"**{m}**" if m.startswith("M3") else m, *(pct(v[m]["flats_recovered"]) for v in x["results"].values()))
             for m in order[2:]]
    r = result("E07_repeat")
    seeds = list(r["results"]["M3"]["real homes"]["labels and doors"]["by_seed"])
    again = [(f"**{kind}**" if kind == "M3" else kind, f"{test}, plan shows {plan}", *(pct(x["by_seed"][s]) if s in x["by_seed"] else "–" for s in seeds),
              f"{pct(x['lowest'])} to {pct(x['highest'])}") for kind, tests in r["results"].items() for test, plans in tests.items() for plan, x in plans.items()]
    return (f"{d['flats']:,} real flats on {d['storeys']:,} storeys at {d['sites']} Swiss sites the models had not seen. A flat counts only when exactly its rooms are found; one on two storeys counts once on each. "
            "In brackets: 95% interval.\n\n" + table(["Method", *(f"Plan shows {p}" for p in d["results"])], rows) + "\n\n![Flats recovered exactly](figures/flats.svg)\n\n"
            "The optimiser adds " + ", ".join(f"{100 * g['gain']:.1f} points ({p})" for p, g in gain.items()) + ".\n\n"
            f"### On plans drawn in another way\n\n**Data label: {x['label']}.** {x['flats']:,} flats on {x['storeys']} invented storeys of residential towers with a landing, stairs and two "
            "or four flats (`experiments/E07_units/drawn.py`). They were never used for training, and they were drawn after all choices had been made. They show whether the method survives another drawing style, "
            "not how well it works in India. Two kinds of network are compared: one saw the Swiss plans only as they are, the other varied versions with "
            "other walls, sizes and labels.\n\n" + table(["Method", *(f"Plan shows {p}" for p in x["results"])], drawn) + "\n\n"
            "### Is it luck?\n\nThe networks were trained again from other random starts, with everything else unchanged. Seed 0 is the one we use and the one in the tables above. "
            "On real homes the start hardly matters. **On the invented storeys it matters a lot**, so read those numbers as a range. For the network that saw the Swiss plans only, seed 0 was "
            "the worst of three; for M3 it was the second best of five.\n\n"
            + table(["Method", "Test", *("Seed " + s for s in seeds), "Range"], again) + "\n\n"
            "**Not measured:** Indian plans. No open set of Indian floor plans with known flats was found.")


def e08():
    d = result("E08_buildings")
    rows = [(k, f"{v['iou']:.3f} ({v['iou_ci95'][0]:.2f} to {v['iou_ci95'][1]:.2f})", pct(v["precision"]), pct(v["recall"]), pct(v["blocks_right"]), pct(v["blocks_found"]))
            for k, v in d["results"].items()]
    g, t = d["large_minus_small"], d["disputed"]["flair-tiny"]
    return (f"{d['squares']} random squares of 300 m in eight Dutch cities, {d['blocks']} building blocks, compared with the official register.\n\n"
            + table(["Method", "Overlap (IoU)", "Precision", "Recall", "Proposed blocks that are right", "Blocks found"], rows)
            + f"\n\n**The large model of the High-end mode brings no measurable gain** once heights are used: {100 * g['iou']:+.1f} points (95% interval "
            f"{100 * g['ci95'][0]:+.1f} to {100 * g['ci95'][1]:+.1f}).\n\nBlocks that only the heights show are kept as disputed: {t['blocks']} with the small model, and "
            f"{pct(t['really_buildings'], 0)} of them are buildings.")


def e09():
    d = result("E09_ranking")
    rows = [(k, f"{v['average_precision']:.3f}", pct(v["real_among_first_10"]), "–" if "gain" not in v else f"{v['gain']:+.3f} ({v['ci95'][0]:+.3f} to {v['ci95'][1]:+.3f})")
            for k, v in d["results"].items()]
    return (f"Simulated buildings, {d['findings']:,} findings in {d['offices']} offices. No real examiner decisions exist yet.\n\n"
            + table(["Order", "Average precision", "Real problems among the first 10", "Gain over severity"], rows)
            + "\n\nLearning helps a little after 200 decisions and hurts after 50, so it starts at 200.")


def e10():
    d = result("E10_speed")
    rows = [(f"{int(k):,}", *(f"{v[a]['median_ms']:g} / {v[a]['p99_ms']:g}" for a in ("resolve", "map_search_100_m", "register", "validate")), f"{v['database_mb']:,.0f} MB")
            for k, v in d["speed"].items()]
    e = d["exports"]
    total = sum(v["objects"] for v in e.values())
    return (f"Milliseconds, median / 99th percentile, on a laptop with {d['machine']['cpu_cores']} cores.\n\n"
            + table(["Registered objects", "Look up an ID", "Map search, 100 m", "Register a flat", "All checks T0 to T4", "Database"], rows)
            + f"\n\n**Exports.** {len(e)} buildings with {total} objects. CityJSON: accepted by cjval for {sum(v['cjval'] == 'valid' for v in e.values())} of {len(e)} and by val3dity for "
            f"{sum(v['val3dity_accepts'] for v in e.values())} of {len(e)}, {sum(v['val3dity_valid'] for v in e.values())} of {sum(v['val3dity_solids'] for v in e.values())} solids valid. "
            f"IFC: {sum(v['ifc_same_volume'] for v in e.values())} of {total} objects keep their volume and {sum(v['ifc_same_key'] for v in e.values())} give the same natural key after reading the file back.")


def e11():
    d = json.loads((ROOT / "results/normal/E11_modes.json").read_text())
    high = ROOT / "results/high/E11_modes.json"
    h = json.loads(high.read_text())["results"] if high.exists() else {}
    rows = [(k, f"{v['seconds_per_tile']:g} s", f"{h[k]['seconds_per_tile']:g} s" if k in h else "not yet run") for k, v in d["results"].items() if "seconds_per_tile" in v]
    return ("Time for one photo tile of 512 x 512 pixels (about one hectare).\n\n" + table(["Model", f"Normal mode, {d['device']}", "High-end mode, NVIDIA"], rows)
            + f"\n\nGrouping 64 rooms into flats takes {d['results']['rooms to flats, 64 rooms']['milliseconds']:g} ms on the processor in both modes.\n\n"
            "Not yet run on an NVIDIA card: model speed and memory, and photogrammetry with the *Ultra* profile. See `docs/guides/gpu_modes.md`.")


PARTS = (("E1. Typing errors in an ID", e01), ("E2. Does the natural key survive a new survey? (M2)", e02), ("E3. Which violations are found? (M1)", e03),
         ("E4. What can a survey prove at best? (M1)", e04), ("E5. Floor count from outside, New York (M4)", e05), ("E6. Floor count from outside, India (M4)", e06),
         ("E7. Rooms to flats (M3)", e07), ("E8. Finding buildings", e08), ("E9. Which finding first?", e09), ("E10. Speed and exports", e10), ("E11. What does a high-end GPU buy?", e11))


def page():
    text = ["# Results", "", "<!-- Generated by scripts/results_page.py from results/*.json. Do not edit by hand. -->", "",
            "Every number on this page comes from a file in `results/`, written by the script of the same name in `experiments/`. How to repeat them: "
            "[reproduce.md](../guides/reproduce.md). What they do not show: [limitations.md](limitations.md).", ""]
    for title, part in PARTS:
        text += [f"## {title}", "", part(), ""]
    return "\n".join(text).rstrip() + "\n"


if __name__ == "__main__":
    if "--check" in sys.argv:
        same = PAGE.exists() and PAGE.read_text(encoding="utf-8") == page()
        print("results page is up to date" if same else "results page is out of date: run python scripts/results_page.py")
        sys.exit(not same)
    PAGE.write_text(page(), encoding="utf-8")
    print(f"wrote {PAGE.relative_to(ROOT)}")
