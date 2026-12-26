#!/usr/bin/env python3
"""Draw the figures of the documents and the paper from the result files.

    python scripts/figures.py        (needs matplotlib)
"""
import json
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.ticker import PercentFormatter  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
BLUE, ORANGE, AQUA, GREY = "#257de0", "#f47230", "#00b894", "#b4b4b4"
INK, SOFT, GRID = "#191919", "#666666", "#e6e6e6"
plt.rcParams.update({"font.family": "sans-serif", "font.sans-serif": ["Liberation Sans", "Arial", "DejaVu Sans"], "font.size": 8, "axes.edgecolor": GRID,
                     "axes.labelcolor": SOFT, "xtick.color": SOFT, "ytick.color": SOFT, "text.color": INK, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.6, "axes.axisbelow": True,
                     "xtick.major.size": 0, "ytick.major.size": 0, "svg.hashsalt": "ulpin3d", "svg.fonttype": "none", "pdf.fonttype": 42})


def result(name):
    return json.loads((ROOT / "results" / f"{name}.json").read_text(encoding="utf-8"))


def save(fig, name):
    for folder, kind, extra in (("docs/evaluation/figures", "svg", {"metadata": {"Date": None}}), ("paper/figures", "pdf", {"metadata": {"CreationDate": None}})):
        path = ROOT / folder / f"{name}.{kind}"
        path.parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(path, facecolor="white", bbox_inches="tight", pad_inches=0.03, **extra)
    plt.close(fig)


def line(ax, x, y, colour, wide=False):
    ax.plot(x, y, color=colour, lw=2, solid_capstyle="round", solid_joinstyle="round", zorder=3 + wide)
    ax.plot(x, y, "o", ms=5.5, mfc=colour, mec="white", mew=1.1, zorder=4 + wide)


def name_at_end(ax, x, y, text, bold=False, dy=0):
    ax.annotate(text, (x, y), xytext=(7, dy), textcoords="offset points", va="center", fontsize=7.5, fontweight="bold" if bold else "normal",
                color=INK if bold else SOFT, annotation_clip=False)


def share_axis(ax, title):
    ax.set_ylim(-0.07, 1.03)
    ax.yaxis.set_major_formatter(PercentFormatter(1.0))
    ax.set_yticks([0, 0.25, 0.5, 0.75, 1])
    ax.grid(axis="x", visible=False)
    ax.set_title(title, loc="left", fontsize=8.5, fontweight="bold", pad=8)


def decision_rule():
    s = result("E03_defects")["summary"]
    fig, axes = plt.subplots(1, 2, figsize=(7.1, 2.35), sharey=True, gridspec_kw={"wspace": 0.42})
    rules = (("fixed limits", ORANGE, "Fixed limits"), ("two sigma", AQUA, "Two-sigma rule"), ("M1", BLUE, "This work (M1)"))
    for ax, key, title in ((axes[0], "worst_false_alarm", "Correct building accused (worst case)"),
                           (axes[1], "mean_share_of_violations_passed", "Violation passed (average)")):
        for rule, colour, label in rules:
            y = [s[rule][e][key] for e in ("0.02", "0.05", "0.1", "0.5")]
            line(ax, range(4), y, colour, rule == "M1")
            dy = {("two sigma", "worst_false_alarm"): -4, ("M1", "worst_false_alarm"): 6}.get((rule, key), 0)
            name_at_end(ax, 3, y[-1], label, rule == "M1", dy)
        share_axis(ax, title)
        ax.set_xticks(range(4), ["2 cm", "5 cm", "10 cm", "50 cm"])
        ax.set_xlim(-0.15, 3.15)
        ax.set_xlabel("Standard error of the survey")
    save(fig, "decision_rule")


def natural_key():
    r = result("E02_keys")["results"]
    names = {"M2: 50 cm cells, offset per corner": "This work (M2)", "centre and size in 3 m cells": "Centre and size", "50 cm cells, common shift (version 2)": "One common shift",
             "50 cm cells": "Plain 50 cm cells", "corners rounded to 10 cm": "Rounded to 10 cm"}
    fig, axes = plt.subplots(1, 2, figsize=(7.1, 2.5), sharey=True, gridspec_kw={"wspace": 0.5})
    for name, label in reversed(names.items()):
        ours = label.startswith("This work")
        a, b = r[name]["survives_survey_error_m"], r[name]["notices_moved_wall_m"]
        for ax, y in ((axes[0], [v["share"] for v in a.values()]), (axes[1], list(b.values()))):
            line(ax, range(5), y, BLUE if ours else GREY, ours)
    ends = {label: r[n]["survives_survey_error_m"]["0.1"]["share"] for n, label in names.items()}
    for label, dy in (("Centre and size", 0), ("This work (M2)", 0), ("One common shift", 8), ("Plain 50 cm cells", 0), ("Rounded to 10 cm", -8)):
        name_at_end(axes[0], 4, ends[label], label, label.startswith("This work"), dy)
    name_at_end(axes[1], 4, r["centre and size in 3 m cells"]["notices_moved_wall_m"]["2.0"], "Centre and size")
    name_at_end(axes[1], 4, 1.0, "This work and the others", True)
    share_axis(axes[0], "Key survives a new survey")
    share_axis(axes[1], "Key notices a moved wall")
    axes[0].set_xticks(range(5), ["1", "2", "3", "5", "10"])
    axes[0].set_xlabel("Standard error of the survey, cm")
    axes[1].set_xticks(range(5), ["10", "25", "50", "100", "200"])
    axes[1].set_xlabel("Wall moved by, cm")
    save(fig, "natural_key")


def flats():
    d, repeated = result("E07_units"), result("E07_repeat")["results"]
    again = {"M3: both models + optimiser": repeated["M3"], "network, Swiss plans only + optimiser": repeated["network, Swiss plans only + optimiser"]}
    plans = {"labels and doors": "Labels and doors", "doors only": "Doors only", "labels only": "Labels only", "shapes only": "Room shapes only"}
    simple = ("every neighbour", "doors and openings", "thin walls and doors")
    series = (("best simple rule", GREY, "Best simple rule"), ("trees + optimiser", ORANGE, "Trees + optimiser"),
              ("network, Swiss plans only + optimiser", AQUA, "Network, trained on Swiss plans only"),
              ("M3: both models + optimiser", BLUE, "This work (M3)"))
    fig, axes = plt.subplots(1, 2, figsize=(7.1, 2.3), sharey=True, gridspec_kw={"wspace": 0.08})
    for ax, table, title, test in ((axes[0], d["results"], "Real homes at unseen Swiss sites", "real homes"),
                                   (axes[1], d["invented_storeys"]["results"], "Invented tower storeys", "invented tower storeys")):
        for k, plan in enumerate(plans):
            values = {m: v["flats_recovered"] for m, v in table[plan].items()}
            values["best simple rule"] = max(values[m] for m in simple)
            ax.plot([min(values[m] for m, *_ in series), max(values[m] for m, *_ in series)], [k, k], color=GRID, lw=3, solid_capstyle="round", zorder=1)
            for method, colour, _ in series:
                ours = method.startswith("M3")
                if method in again:      # lowest and highest of several trainings
                    row, spread = k + (0.2 if ours else 0.36), again[method][test][plan]
                    ax.plot([spread["lowest"], spread["highest"]], [row, row], color=colour, lw=2.2, solid_capstyle="butt", zorder=3)
                ax.plot(values[method], k, "o", ms=8 if ours else 6.5, mfc=colour, mec="white", mew=1.2, zorder=4 + ours)
            ax.annotate(f"{values[series[-1][0]]:.0%}", (values[series[-1][0]], k), xytext=(0, 7), textcoords="offset points", ha="center", fontsize=7.5, fontweight="bold", color=INK)
        ax.set_yticks(range(4), plans.values(), color=INK)
        ax.set_ylim(3.5, -0.75)
        ax.set_xlim(-0.03, 1.03)
        ax.set_xticks([0, 0.25, 0.5, 0.75, 1])
        ax.xaxis.set_major_formatter(PercentFormatter(1.0))
        ax.grid(axis="y", visible=False)
        ax.spines["left"].set_visible(False)
        ax.set_title(title, loc="left", fontsize=8.5, fontweight="bold", pad=6)
        ax.set_xlabel("Flats recovered exactly. Bars: lowest to highest of several trainings" if ax is axes[1] else "Flats recovered exactly")
    marks = [plt.Line2D([], [], marker="o", ls="", ms=6.5, mfc=c, mec="white") for _, c, _ in series]
    fig.legend(marks, [t for *_, t in series], loc="lower center", bbox_to_anchor=(0.5, 1.0), ncol=4, frameon=False, handletextpad=0.2, columnspacing=1.4, fontsize=7.5)
    save(fig, "flats")


def calibration():
    fig, axes = plt.subplots(1, 2, figsize=(3.3, 1.75), sharey=True, gridspec_kw={"wspace": 0.22})
    rule = result("E04_provable")["calibration"]["one-sided"]
    model = result("E07_units")["confidence"]["M3: both models + optimiser"]["bins"]
    for ax, x, y, title, label in ((axes[0], [b["claimed"] for b in rule], [b["true_share"] for b in rule], "The rule is met", "Claimed probability"),
                                   (axes[1], [b["claimed"] for b in model], [b["right"] for b in model], "The flat is right", "Claimed confidence")):
        ax.plot([0, 1], [0, 1], color=SOFT, lw=1.2, ls=(0, (5, 3)), zorder=2)
        line(ax, x, y, BLUE)
        share_axis(ax, title)
        ax.grid(axis="x", visible=True)
        ax.set_xlim(-0.03, 1.03)
        ax.set_xticks([0, 0.5, 1])
        ax.xaxis.set_major_formatter(PercentFormatter(1.0))
        ax.set_xlabel(label)
    axes[0].set_ylabel("How often it was true")
    axes[0].annotate("perfect", (0.62, 0.62), xytext=(4, -11), textcoords="offset points", color=SOFT, fontsize=7.5)
    save(fig, "calibration")


if __name__ == "__main__":
    np.random.seed(0)
    for draw in (decision_rule, natural_key, flats, calibration):
        draw()
    print("figures written to docs/evaluation/figures and paper/figures")
