#!/usr/bin/env python3
"""Build talk/slides.pptx. Every measured number comes from the result files, through the same list as the paper (docs/claims.yaml).

    python scripts/slides.py        (needs `pip install -e .[talk]`)

Edit the finished file in PowerPoint if you like: scripts/check_claims.py still compares its numbers with the results. Running this script again
overwrites such edits, so for the final version either change the script or stop running it.
"""
import copy
import json
import math
import re

import yaml
from lxml import etree
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_MARKER_STYLE, XL_TICK_LABEL_POSITION, XL_TICK_MARK
from pptx.enum.dml import MSO_LINE, MSO_THEME_COLOR
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt

from check_claims import LIST, ROOT, value, written

TARGET = ROOT / "talk" / "slides.pptx"
PICTURES = ROOT / "talk" / "pictures"
CLAIMS = yaml.safe_load(LIST.read_text(encoding="utf-8"))["results"]
C = MSO_THEME_COLOR
INK, WHITE, SOFT, PALE = C.TEXT_1, C.BACKGROUND_1, C.TEXT_2, C.BACKGROUND_2
BLUE, ORANGE, GREEN, GREY = C.ACCENT_1, C.ACCENT_2, C.ACCENT_3, C.ACCENT_4
THEME = {"dk1": "141414", "lt1": "FFFFFF", "dk2": "555555", "lt2": "F1F2F4", "accent1": "257DE0", "accent2": "E0601C", "accent3": "00997A",
         "accent4": "A6A6A6", "accent5": "7FB3EE", "accent6": "F6B58F", "hlink": "257DE0", "folHlink": "555555"}
LEFT, WIDE = 0.65, 12.03


def n(name):
    """A measured number as the documents and the paper write it."""
    return written(value(CLAIMS[name]["from"]), CLAIMS[name]["as"])


def raw(name):
    return value(CLAIMS[name]["from"])


# ---------------------------------------------------------------------------------------------------- the frame
def new_deck():
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    master = prs.slide_master
    theme = master.part.part_related_by(RT.THEME)
    xml = etree.fromstring(theme.blob)
    a = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    xml.set("name", "3D ULPIN")
    for name, colour in THEME.items():
        slot = xml.find(f".//{a}clrScheme/{a}{name}")
        for child in list(slot):
            slot.remove(child)
        etree.SubElement(slot, f"{a}srgbClr").set("val", colour)
    for kind in ("majorFont", "minorFont"):
        xml.find(f".//{a}{kind}/{a}latin").set("typeface", "Arial")
    theme._blob = etree.tostring(xml, xml_declaration=True, encoding="UTF-8", standalone=True)

    layouts = {layout.name: layout for layout in prs.slide_layouts}
    light, dark = layouts["Title Only"], layouts["Title Slide"]
    for layout in list(prs.slide_layouts):
        if layout not in (light, dark):
            prs.slide_layouts.remove(layout)
    light.name, dark.name = "Content", "Dark"
    fill = dark.background.fill
    fill.solid()
    fill.fore_color.theme_color = INK
    for owner in (master, light, dark):
        for shape in list(owner.placeholders):
            kind = shape.placeholder_format.type
            if "TITLE" in str(kind) and "SUB" not in str(kind):
                shape.left, shape.top, shape.width, shape.height = (Inches(v) for v in (LEFT, 0.42, WIDE, 1.05))
                shape.text_frame.vertical_anchor = MSO_ANCHOR.TOP
                shape.text_frame.word_wrap = True
                body = shape.text_frame._txBody.find(qn("a:bodyPr"))
                for side in ("lIns", "rIns", "tIns", "bIns"):
                    body.set(side, "0")
                for auto in body.findall(qn("a:normAutofit")):
                    body.remove(auto)
            elif "SLIDE_NUMBER" in str(kind):
                shape.left, shape.top, shape.width, shape.height = (Inches(v) for v in (12.05, 6.98, 0.63, 0.3))
            elif owner is not master:
                shape._element.getparent().remove(shape._element)
    style = master._element.find(qn("p:txStyles")).find(qn("p:titleStyle")).find(qn("a:lvl1pPr"))
    style.set("algn", "l")
    run = style.find(qn("a:defRPr"))
    run.set("sz", "3000")
    run.set("b", "1")
    prs.core_properties.title = "What can a survey prove?"
    prs.core_properties.author = "The 3D ULPIN Team"
    return prs, light, dark


def add_slide(prs, layout, title, notes, dark=False):
    slide = prs.slides.add_slide(layout)
    slide.shapes.title.text_frame.text = title
    if dark:
        slide.shapes.title.text_frame.paragraphs[0].runs[0].font.color.theme_color = WHITE
    for shape in layout.placeholders:
        if "SLIDE_NUMBER" in str(shape.placeholder_format.type):
            number = copy.deepcopy(shape._element)
            slide.shapes._spTree.append(number)
    slide.notes_slide.notes_text_frame.text = notes.strip()
    return slide


# ---------------------------------------------------------------------------------------------------- pieces
def flat(shape):
    """No shadow, whatever the theme says."""
    for effect in shape._element.iter(qn("a:effectRef")):
        effect.set("idx", "0")


def paint(shape, fill=None, line=None, width=1.0):
    if fill is None:
        shape.fill.background()
    else:
        shape.fill.solid()
        shape.fill.fore_color.theme_color = fill
    if line is None:
        shape.line.fill.background()
    else:
        shape.line.color.theme_color = line
        shape.line.width = Pt(width)
    flat(shape)
    return shape


def text(slide, x, y, w, h, parts, size=18, colour=INK, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, gap=6):
    """`parts`: a string, or a list of paragraphs; a paragraph is a string or a list of (text, {bold, colour, size})."""
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    write(box.text_frame, parts, size, colour, bold, align, anchor, gap)
    return box


def write(frame, parts, size, colour, bold, align, anchor, gap=6, inset=0.0):
    frame.word_wrap = True
    frame.vertical_anchor = anchor
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = Inches(inset)
    for k, part in enumerate([parts] if isinstance(parts, str) else parts):
        p = frame.paragraphs[0] if k == 0 else frame.add_paragraph()
        p.alignment = align
        if k:
            p.space_before = Pt(gap)
        for piece, look in [(part, {})] if isinstance(part, str) else part:
            r = p.add_run()
            r.text = piece
            r.font.size = Pt(look.get("size", size))
            r.font.bold = look.get("bold", bold)
            r.font.color.theme_color = look.get("colour", colour)


def box(slide, x, y, w, h, fill=PALE, line=None, parts=None, size=16, colour=INK, bold=False, align=PP_ALIGN.CENTER, shape=MSO_SHAPE.RECTANGLE,
        anchor=MSO_ANCHOR.MIDDLE, inset=0.1, width=1.0, gap=4):
    s = paint(slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h)), fill, line, width)
    if parts is not None:
        write(s.text_frame, parts, size, colour, bold, align, anchor, gap, inset)
    return s


def rule(slide, x1, y1, x2, y2, colour=INK, width=1.5, dashed=False, arrow=False):
    s = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(x1), Inches(y1), Inches(x2), Inches(y2))
    s.line.color.theme_color = colour
    s.line.width = Pt(width)
    flat(s)
    if dashed:
        s.line.dash_style = MSO_LINE.DASH
    if arrow:
        ln = s.line._get_or_add_ln()
        etree.SubElement(ln, qn("a:tailEnd")).set("type", "triangle")
    return s


def error_bar(slide, x, y, half, colour, size=0.2, width=3.5):
    """A measured value with its error: the sign that runs through the whole talk."""
    rule(slide, x - half, y, x + half, y, colour, width)
    for end in (x - half, x + half):
        rule(slide, end, y - size * 0.6, end, y + size * 0.6, colour, width)
    paint(slide.shapes.add_shape(MSO_SHAPE.OVAL, Inches(x - size / 2), Inches(y - size / 2), Inches(size), Inches(size)), colour)


def tidy(chart, low, high, step, form, size=14):
    chart.font.size = Pt(size)
    chart.font.color.theme_color = SOFT
    chart.has_legend = False
    chart.has_title = False
    v, c = chart.value_axis, chart.category_axis
    v.minimum_scale, v.maximum_scale, v.major_unit = low, high, step
    v.tick_labels.number_format, v.tick_labels.number_format_is_linked = form, False
    v.major_gridlines.format.line.color.rgb = RGBColor.from_string("E3E3E3")
    v.major_gridlines.format.line.width = Pt(0.75)
    v.format.line.fill.background()
    v.major_tick_mark = c.major_tick_mark = XL_TICK_MARK.NONE
    c.format.line.color.rgb = RGBColor.from_string("BDBDBD")
    c.tick_label_position = XL_TICK_LABEL_POSITION.LOW


def lines(slide, x, y, w, h, categories, series, high=1.0):
    """`series`: (name, values, colour, thick)."""
    data = CategoryChartData(number_format="0%")
    data.categories = categories
    for name, values, *_ in series:
        data.add_series(name, values)
    chart = slide.shapes.add_chart(XL_CHART_TYPE.LINE_MARKERS, Inches(x), Inches(y), Inches(w), Inches(h), data).chart
    tidy(chart, 0, high, 0.25, "0%")
    for s, (_, _, colour, thick) in zip(chart.plots[0].series, series):
        s.smooth = False
        s.format.line.color.theme_color = colour
        s.format.line.width = Pt(4 if thick else 2.5)
        s.marker.style, s.marker.size = XL_MARKER_STYLE.CIRCLE, 9 if thick else 7
        s.marker.format.fill.solid()
        s.marker.format.fill.fore_color.theme_color = colour
        s.marker.format.line.color.theme_color = WHITE
    return chart


def bars(slide, x, y, w, h, names, values, colours, form, high, across=True, size=14, gap=45):
    data = CategoryChartData(number_format=form)
    data.categories = names
    data.add_series("Result", values)
    kind = XL_CHART_TYPE.BAR_CLUSTERED if across else XL_CHART_TYPE.COLUMN_CLUSTERED
    chart = slide.shapes.add_chart(kind, Inches(x), Inches(y), Inches(w), Inches(h), data).chart
    tidy(chart, 0, high, high / 4, form, size)
    chart.value_axis.has_major_gridlines = False
    chart.value_axis.visible = False
    chart.category_axis.tick_labels.font.color.theme_color = INK
    if across:
        chart.category_axis.reverse_order = True
    plot = chart.plots[0]
    plot.gap_width = gap
    plot.has_data_labels = True
    labels = plot.data_labels
    labels.position, labels.number_format, labels.number_format_is_linked = XL_LABEL_POSITION.OUTSIDE_END, form, False
    labels.font.size, labels.font.bold = Pt(size + 2), True
    labels.font.color.theme_color = INK
    for k, colour in enumerate(colours):
        point = plot.series[0].points[k]
        point.format.fill.solid()
        point.format.fill.fore_color.theme_color = colour
    return chart


def table(slide, x, y, widths, rows, size=14, height=0.42, strong_first=True):
    shape = slide.shapes.add_table(len(rows), len(widths), Inches(x), Inches(y), Inches(sum(widths)), Inches(height * len(rows)))
    t = shape.table
    shape._element.graphic.graphicData.tbl.tblPr.find(qn("a:tableStyleId")).text = "{2D5ABB26-0587-4C30-8999-92F81FD0307C}"  # no style, no grid
    t.first_row = True
    t.horz_banding = False
    for k, w in enumerate(widths):
        t.columns[k].width = Inches(w)
    for i, row in enumerate(rows):
        t.rows[i].height = Inches(height)
        for j, cell_text in enumerate(row):
            cell = t.cell(i, j)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.fill.solid()
            cell.fill.fore_color.theme_color = INK if i == 0 else (PALE if i % 2 == 0 else WHITE)
            cell.margin_left = cell.margin_right = Inches(0.12)
            cell.margin_top = cell.margin_bottom = Inches(0.05)
            write(cell.text_frame, cell_text, size, WHITE if i == 0 else INK, i == 0 or (strong_first and j == 0), PP_ALIGN.LEFT, MSO_ANCHOR.MIDDLE, 2)
            cell.margin_left = cell.margin_right = Inches(0.12)
    return t


def floor_plan(slide, x, y, w, rooms, colour_of, names=False):
    """A storey as native shapes. Returns its height in inches."""
    points = [p for r in rooms for p in r["polygon"]]
    x0, x1, y0, y1 = (f(p[k] for p in points) for k in (0, 1) for f in (min, max))
    scale = w / (x1 - x0)
    for r in rooms:
        ring = [(x + (px - x0) * scale, y + (y1 - py) * scale) for px, py in r["polygon"]]
        builder = slide.shapes.build_freeform(Inches(ring[0][0]), Inches(ring[0][1]), scale=1.0)
        builder.add_line_segments([(Inches(a), Inches(b)) for a, b in ring[1:]], close=True)
        fill = colour_of(r)
        paint(builder.convert_to_shape(), fill, WHITE if fill != PALE else GREY, 1.0)
    return (y1 - y0) * scale


# ---------------------------------------------------------------------------------------------------- the talk
def storey():
    """The real storey that the site and the demo show."""
    source = (ROOT / "frontend/src/data/exampleStoreys.js").read_text(encoding="utf-8")
    block = re.search(r"export const REAL = (\{.*?\n\});", source, re.S).group(1)
    block = re.sub(r"^(  )(rooms|doors):", r'\1"\2":', block, flags=re.M)
    return json.loads(re.sub(r",(\s*[\]}])", r"\1", block))["rooms"]


def talk(prs, light, dark):
    # 1 ------------------------------------------------------------------------------------------------ title
    s = add_slide(prs, dark, "What can a survey prove?", """
(30 seconds)
Good morning. We are the 3D ULPIN team.
When somebody measures a building and finds a violation, there is one question that is almost never asked: could this survey prove it at all?
This talk is about that question, and about a system that asks it every time.
""", dark=True)
    title = s.shapes.title
    title.left, title.top, title.width, title.height = Inches(0.9), Inches(2.0), Inches(11.4), Inches(1.1)
    title.text_frame.paragraphs[0].runs[0].font.size = Pt(50)
    text(s, 0.9, 3.1, 9.0, 0.9, "Identifying and checking flats, floors and tunnels when every measurement has an error", 22, C.ACCENT_4)
    rule(s, 9.6, 4.35, 9.6, 6.55, WHITE, 2.5)
    text(s, 9.75, 4.33, 2.4, 0.4, "the limit", 16, C.ACCENT_4)
    error_bar(s, 8.75, 5.45, 1.65, ORANGE, 0.3, 5)
    text(s, 5.0, 5.22, 2.0, 0.5, "the survey", 16, C.ACCENT_4, align=PP_ALIGN.RIGHT)
    text(s, 0.9, 5.95, 5, 0.7, ["The 3D ULPIN Team", "Names, affiliations and conference to be added"], 14, C.ACCENT_4, gap=3)

    # 2 ------------------------------------------------------------------------------------------------ problem
    s = add_slide(prs, light, "The land has a number. The flats above it have none", """
(1 minute)
India gives every land parcel a number, the ULPIN. It has 14 characters and is computed from the corners of the parcel.
But most people in a city do not own a parcel. They own a flat, one of many above the same piece of land. That flat has no number of its own.
Two members of the Survey of India write that the ULPIN applies to vertical properties too. We searched, and found no published method for units inside a building.
At the same time, the NAKSHA programme now surveys towns with drones. So we can measure what stands, and compare it with what was approved.
That is where errors start to matter.
""")
    for storey_no in range(7):
        for flat in range(4):
            mine = (storey_no, flat) == (4, 2)
            box(s, 1.55 + flat * 1.0, 5.05 - storey_no * 0.5, 0.94, 0.44, BLUE if mine else PALE, None if mine else GREY, "?" if mine else None, 18, WHITE, True, width=0.75)
    ground = s.shapes.build_freeform(Inches(0.75), Inches(6.25), scale=1.0)
    ground.add_line_segments([(Inches(a), Inches(b)) for a, b in ((1.45, 5.55), (5.6, 5.55), (6.3, 6.25))], close=True)
    paint(ground.convert_to_shape(), GREY)
    text(s, 0.75, 6.35, 5.55, 0.4, "one parcel, one number", 16, SOFT, align=PP_ALIGN.CENTER)
    text(s, 7.1, 1.75, 5.55, 4.6, [
        [("28 flats, one number. ", {"bold": True}), ("India's parcel number (ULPIN) has 14 characters and is computed from the corners of the parcel.", {})],
        [("Meant for flats too. ", {"bold": True}), ("Two members of the Survey of India say it applies to vertical property. We found no published method for units inside a building.", {})],
        [("Now it can be checked. ", {"bold": True}), ("NAKSHA surveys towns with drones. What stands can be compared with what was approved.", {})]], 20, gap=20)
    text(s, 7.1, 6.55, 4.9, 0.4, "DoLR concept paper; Gupta & Shekhawat 2023; Satyarthi et al. 2026", 11, SOFT)

    # 3 ------------------------------------------------------------------------------------------------ question
    s = add_slide(prs, light, "The wall stands at 2.90 m. The rule says 3.00 m. A violation?", """
(1 minute 15 seconds)
Here is the whole idea in one picture.
The rule says the wall has to stay 3 metres away from the boundary. Somebody measures 2 metres 90.
Is that a violation? It depends on the survey.
With an error of 2 centimetres, yes. The wall cannot reasonably stand at 3 metres.
With 5 centimetres, still yes, but only just.
With 10 centimetres, we cannot tell. The true position may well be on the good side.
All three surveys measured the same number. Most systems would give all three the same answer. We think a system that may lead to a demolition order has to see the difference.
""")
    left, right, low, high = LEFT, 8.95, 2.65, 3.20
    at = lambda metres: left + (metres - low) / (high - low) * (right - left)  # noqa: E731
    box(s, left, 1.75, at(3.0) - left, 4.05, C.ACCENT_6)
    s.shapes[-1].fill.fore_color.brightness = 0.72
    box(s, at(3.0), 1.75, right - at(3.0), 4.05, PALE)
    rule(s, at(3.0), 1.75, at(3.0), 5.8, INK, 3)
    text(s, left + 0.12, 1.83, 3, 0.4, "too close", 15, SOFT)
    text(s, at(3.0) + 0.12, 1.83, 3, 0.4, "allowed", 15, SOFT)
    for k, (error, verdict, colour) in enumerate((("2 cm", "Proven", ORANGE), ("5 cm", "Proven", ORANGE), ("10 cm", "Cannot tell", SOFT))):
        y = 2.75 + k * 1.1
        error_bar(s, at(2.90), y, 1.645 * float(error.split()[0]) / 100 / (high - low) * (right - left), colour, 0.24, 4)
        text(s, 9.35, y - 0.42, 3.4, 0.85, [[(verdict, {"bold": True, "size": 24, "colour": colour})], f"survey error {error}"], 16, SOFT, gap=0, anchor=MSO_ANCHOR.MIDDLE)
    for metres in (2.7, 2.8, 2.9, 3.0, 3.1):
        text(s, at(metres) - 0.6, 5.88, 1.2, 0.35, f"{metres:.2f} m", 14, INK if metres in (2.9, 3.0) else SOFT, metres in (2.9, 3.0), PP_ALIGN.CENTER)
    text(s, left, 6.45, 11.6, 0.4, "Bar: the true position lies here with 90% probability, so 5% lie beyond each end.", 14, SOFT)

    # 4 ------------------------------------------------------------------------------------------------ workflow
    s = add_slide(prs, light, "Models propose, rules decide, people sign", """
(1 minute)
This is the workflow. Read it from left to right, in two rows.
Every file first gets a source and a label: real, stand-in, invented. Then coordinates and heights are fixed, with their errors.
Plans become one model, surveys become another, and they are aligned.
Orange steps use learned models. They only make proposals. Blue is rules. Black is people.
Two things are forbidden everywhere. A check that did not run is never a pass. And nothing a model says reaches the registry until a person has signed it by name.
""")
    steps = [("Intake", "source, licence, label", BLUE), ("Coordinates", "zone, height, error", BLUE), ("Plan", "what was approved", BLUE), ("Survey", "what stands", ORANGE),
             ("Align", "one common offset", BLUE), ("Units", "rooms become flats", ORANGE), ("Sign", "a person approves", INK), ("Identity", "ID and natural key", BLUE),
             ("Checks", "T0 to T4", BLUE), ("Examiner", "decides open cases", INK), ("Registry", "versions, signed log", BLUE), ("Export", "CityJSON, IFC, LADM", BLUE)]
    for k, (name, what, colour) in enumerate(steps):
        row, col = divmod(k, 6)
        x, y = LEFT + col * 2.03, 2.0 + row * 1.95
        box(s, x, y, 1.72, 1.35, colour, None, [[(name, {"bold": True, "size": 18})], [(what, {"size": 13})]], 14, WHITE, shape=MSO_SHAPE.ROUNDED_RECTANGLE, inset=0.06)
        s.shapes[-1].adjustments[0] = 0.09
        if col < 5:
            rule(s, x + 1.74, y + 0.68, x + 2.01, y + 0.68, SOFT, 2, arrow=True)
    for k, (colour, name) in enumerate(((ORANGE, "a model proposes"), (BLUE, "a rule decides"), (INK, "a person signs"))):
        box(s, LEFT + k * 2.75, 6.1, 0.28, 0.28, colour)
        text(s, LEFT + 0.4 + k * 2.75, 6.06, 2.3, 0.36, name, 16, anchor=MSO_ANCHOR.MIDDLE)
    text(s, 8.95, 6.06, 3.75, 0.36, "A check that did not run is never a pass.", 15, SOFT, anchor=MSO_ANCHOR.MIDDLE)

    # 5 ------------------------------------------------------------------------------------------------ rule
    s = add_slide(prs, light, f"Fixed limits accuse correct buildings. Ours: at most {n('oursAccusedTwo')}", f"""
(1 minute 15 seconds)
We simulated surveys of buildings where we know the truth, and compared three rules.
Left: a building that just keeps the limit. How often is it accused? With a fixed limit, in {n('fixedAccusedTwo')} of surveys with a very good survey, and always with a poor one. Our rule stays near the 5% we allow.
The highest value is {n('oursAccusedTwo')}. With {n('ruleRepeats')} surveys per case, two points up or down are noise.
The green line, a tolerance of two standard errors, looks just as good here. But look at the right side.
Right: how many real violations are passed as fine? The two-sigma rule rewards bad surveys: at 50 centimetres it passes {n('sigmaPassedFifty')} of the violations. Ours passes {n('oursPassedFifty')}.
The price: many cases stay open. That is honest, and the next slide shows how we make it useful.
""")
    summary = json.loads((ROOT / "results/E03_defects.json").read_text())["summary"]
    errors = ["0.02", "0.05", "0.1", "0.5"]
    for x, key, title in ((LEFT, "worst_false_alarm", "Correct building accused"), (6.85, "mean_share_of_violations_passed", "Real violation passed as fine")):
        text(s, x, 1.62, 5.6, 0.4, title, 20, bold=True)
        lines(s, x - 0.1, 2.05, 4.75, 4.0, ["2 cm", "5 cm", "10 cm", "50 cm"],
              [(name, [summary[rule_][e][key] for e in errors], colour, rule_ == "M1") for rule_, name, colour in
               (("fixed limits", "Fixed limit", ORANGE), ("two sigma", "Two-sigma tolerance", GREEN), ("M1", "This work", BLUE))])
        text(s, x, 6.05, 4.7, 0.35, "standard error of the survey", 14, SOFT, align=PP_ALIGN.CENTER)
    for x, y, name, colour in ((5.32, 2.12, "Fixed limit", ORANGE), (5.32, 5.05, "This work", BLUE), (5.32, 5.36, "Two sigma", GREEN), (11.52, 3.1, "Two sigma", GREEN), (11.52, 4.85, "Fixed limit", ORANGE), (11.52, 5.3, "This work", BLUE)):
        text(s, x, y, 1.5, 0.35, name, 15, colour, name == "This work", anchor=MSO_ANCHOR.MIDDLE)
    text(s, LEFT, 6.52, 11.2, 0.35, f"Simulated surveys, {n('ruleRepeats')} per case. Left: worst of four checks. Right: average over violations of 5 cm to 2 m.", 12, SOFT)

    # 6 ------------------------------------------------------------------------------------------------ provable
    s = add_slide(prs, light, "The smallest violation that a survey could prove", f"""
(1 minute)
"Cannot tell" alone does not help an examiner. So each result also carries one number: the smallest violation this survey could have proved.
It is about three times the error of the measured value. Geodesy has known this number for decades, as the minimal detectable bias. We found nobody who reports it for property rules.
A survey with 2 centimetres error proves violations from {n('provableTwo')} centimetres. With 10 centimetres error it takes {n('provableTen')}.
And satellites? The published height error for Asia is 5.9 metres. That proves nothing below {n('provableAsia')} metres. An illegal storey of 3 metres stays invisible.
An office can use this before it pays for a flight: tell us what you need to prove, and we tell you how good the survey has to be.
One warning: the stated error has to be true. If a survey is really twice as inexact as it says, false accusations rise to {n('understatedTwice')}.
""")
    text(s, LEFT, 1.65, 6.4, 0.4, "Smallest provable violation, by error of the survey", 18, bold=True)
    centimetres = [100 * raw(k) for k in ("provableTwo", "provableFive", "provableTen")]
    bars(s, LEFT - 0.1, 2.05, 6.4, 2.75, ["2 cm", "5 cm", "10 cm"], [round(v) for v in centimetres], [BLUE] * 3, '0" cm"', 36, size=16)
    text(s, LEFT, 5.0, 6.2, 1.3, [[("2.93 × error", {"bold": True, "size": 26, "colour": BLUE})],
                                  "found with 90% certainty, at most 5% false accusations"], 16, SOFT, gap=2)
    box(s, 7.35, 1.65, 5.33, 4.7, INK)
    text(s, 7.65, 1.82, 4.7, 0.6, "Heights from satellites, Asia: error 5.9 m", 17, WHITE, True)
    for k in range(6):
        box(s, 8.0, 5.6 - k * 0.5, 1.7, 0.45, ORANGE if k == 5 else SOFT, None, "illegal?" if k == 5 else None, 13, WHITE)
    rule(s, 10.05, 6.05, 10.05, 3.23, WHITE, 2)
    for y in (6.05, 3.23):
        rule(s, 9.95, y, 10.15, y, WHITE, 2)
    text(s, 10.3, 3.85, 2.2, 1.6, [[(f"{n('provableAsia')} m", {"bold": True, "size": 34})], "smallest provable violation"], 14, WHITE, gap=0)
    text(s, LEFT, 6.52, 11.2, 0.35, "Known in geodesy as the minimal detectable bias (Teunissen 2024). Satellite error: Zhu et al. 2025. Tower: 6 storeys of 3 m, about to scale.", 12, SOFT)

    # 7 ------------------------------------------------------------------------------------------------ key
    s = add_slide(prs, light, "A key made from the walls survives a new survey", f"""
(1 minute 15 seconds)
Now identity. We want a key that anybody can compute from the shape of a flat. Then a lost ID can be found again, and nobody can register the same flat twice.
The problem: two surveys never agree exactly, and a hash changes with the smallest difference. If you round, a corner near the edge of a grid cell falls into the next cell.
Our trick is old and comes from cryptography. At registration we store, for each corner, where it lies inside its cell. The next survey subtracts that, so each corner starts in the middle of its cell.
With 5 centimetres of error the key survives {n('keyFive')} of new surveys. Rounding to 10 centimetres survives almost never.
Be fair to the grey line: a key from centre and size survives longer. But it notices only {n('keyBoxSeesHalf')} of walls that moved by half a metre. Ours notices {n('keySeesHalf')}.
The outlines are real. The surveys are simulated, and they find the same corners. Real ones will do worse.
""")
    keys = json.loads((ROOT / "results/E02_keys.json").read_text())["results"]
    noise = ["0.01", "0.02", "0.03", "0.05", "0.1"]
    chosen = (("M2: 50 cm cells, offset per corner", "This work", BLUE), ("centre and size in 3 m cells", "Centre and size", GREY), ("corners rounded to 10 cm", "Rounded to 10 cm", ORANGE))
    text(s, LEFT, 1.62, 6, 0.4, "Same key after a new survey", 20, bold=True)
    lines(s, LEFT - 0.1, 2.05, 5.3, 4.0, ["1 cm", "2 cm", "3 cm", "5 cm", "10 cm"],
          [(name, [keys[k]["survives_survey_error_m"][e]["share"] for e in noise], colour, colour == BLUE) for k, name, colour in chosen])
    text(s, LEFT, 6.05, 5.2, 0.35, "standard error of the survey", 14, SOFT, align=PP_ALIGN.CENTER)
    for y, name, colour in ((2.92, "Centre and size", SOFT), (3.82, "This work", BLUE), (5.25, "Rounded to 10 cm", ORANGE)):
        text(s, 5.85, y, 1.75, 0.35, name, 15, colour, name == "This work", anchor=MSO_ANCHOR.MIDDLE)
    text(s, 8.0, 1.62, 4.7, 0.4, "Notices a wall moved by 50 cm", 20, bold=True)
    bars(s, 7.9, 2.05, 4.75, 2.5, ["This work", "Centre and size", "Rounded to 10 cm"], [keys[k]["notices_moved_wall_m"]["0.5"] for k, *_ in chosen], [BLUE, GREY, ORANGE], "0.0%", 1.25)
    box(s, 8.0, 4.8, 4.68, 1.45, PALE, None, [[("The ID itself never changes. ", {"bold": True}), ("The key finds it again. A random public ID hides the place.", {})]], 16, align=PP_ALIGN.LEFT, inset=0.2)
    text(s, LEFT, 6.52, 11.2, 0.35, f"{n('keyFlats')} real Swiss flat outlines, simulated surveys. Method after Dodis et al. 2008.", 12, SOFT)

    # 8 ------------------------------------------------------------------------------------------------ flats
    s = add_slide(prs, light, f"From rooms to flats: {n('flatsBoth')} of real flats found exactly", f"""
(1 minute 15 seconds)
Plans show rooms. Property needs flats. Somebody has to say which rooms belong together, and in a tower that is a lot of work.
A small graph network and boosted trees judge every pair of neighbouring rooms. These judgements contradict each other, so an optimiser finds the grouping that fits best.
We tested on {n('flatsTest')} real flats at places no model had seen. {n('flatsBoth')} came out exactly right, with every room in place. The best simple rule reaches {n('simpleBoth')}.
From bare room shapes, without names and doors, it is still {n('flatsShapes')}.
We also drew {n('drawnStoreys')} storeys of towers ourselves, in another style. There, five trainings of the same network gave between {n('repMDrawnBothLow')} and {n('repMDrawnBothHigh')}%. So on a new kind of plan the result is partly luck. How it works on Indian plans, nobody has measured.
That is why a proposal is never registered on its own. A person signs it.
""")
    rooms = storey()
    flats = {f: c for f, c in zip(sorted({r["flat"] for r in rooms} - {0}), (BLUE, ORANGE, GREEN))}
    text(s, LEFT, 1.5, 5.0, 0.4, f"{len(rooms)} rooms …", 18, bold=True)
    height = floor_plan(s, LEFT, 1.92, 4.65, rooms, lambda r: PALE)
    text(s, LEFT, 2.05 + height, 5.0, 0.4, f"… are {len(flats)} flats and common space", 18, bold=True)
    floor_plan(s, LEFT, 2.47 + height, 4.65, rooms, lambda r: flats.get(r["flat"], GREY))
    text(s, 6.6, 1.5, 6.0, 0.4, "Flats recovered exactly", 18, bold=True)
    bars(s, 6.5, 1.9, 6.2, 3.2, ["This work", "Trees + optimiser", "Best simple rule", "Our old code"], [raw(k) for k in ("flatsBoth", "treesBoth", "simpleBoth", "oldBoth")],
         [BLUE, GREY, GREY, GREY], "0.0%", 1.25, size=15)
    text(s, 6.6, 5.2, 6.0, 1.2, [[("From bare room shapes: ", {"bold": True}), (n("flatsShapes"), {})], [("On towers we invented, 5 trainings: ", {"bold": True}), (f"{n('repMDrawnBothLow')} to {n('repMDrawnBothHigh')}%", {})],
                                 [("On Indian plans: not measured", {"bold": True, "colour": ORANGE})]], 17, gap=4)
    text(s, LEFT, 6.52, 11.2, 0.35, f"{n('flatsTest')} flats, {n('sitesTest')} unseen sites. Plan and data: Swiss Dwellings, Archilyse AG, CC BY 4.0", 12, SOFT)

    # 9 ------------------------------------------------------------------------------------------------ failures
    s = add_slide(prs, light, "What did not work", f"""
(1 minute)
We report what failed, because it may save you the time.
First: counting floors from outside. In New York our range holds the truth in {n('floorHolds')} of cases, as promised. In Mumbai and Bengaluru only in {n('indiaHolds')}. A promise made in one city does not hold in another.
Second: a photo model almost seven times larger found buildings no better. The difference is {n('largeGain')} points, and the interval contains zero.
Third, the most useful one. The Swiss data lists most entrance doors more than once. Our first network had learned to see that, instead of the plan. Its score was excellent, and it failed on every plan we drew ourselves. If you have only one source of data, draw a few examples by hand.
Fourth: one training is not enough. From the first ones we had concluded that our way of training makes the method work elsewhere. Then we repeated them, and most of that was luck. What stayed: the worst case is much better.
""")
    cards = ((n("indiaHolds"), "instead of 95%", "Floor counts from outside hold their promise in New York, but not in Mumbai and Bengaluru."),
             (f"+{n('largeGain')} points", f"interval {n('largeGainLow').replace('-', '−')} to +{n('largeGainHigh')}", "A photo model almost seven times larger does not find buildings measurably better."),
             ("76%", "of entrance doors listed more than once", "Our first network learned this quirk of the data instead of the plan, and failed on every normal drawing."),
             (f"{n('repMDrawnBothLow')} to {n('repMDrawnBothHigh')}%", "in five trainings", "On towers we drew ourselves the random start moves the result by ten points. At home you do not see it."))
    for k, (big, small, what) in enumerate(cards):
        x, y = LEFT + (k % 2) * 6.13, 1.65 + (k // 2) * 2.45
        box(s, x, y, 5.9, 2.2, PALE)
        text(s, x + 0.3, y + 0.22, 5.3, 0.75, [[(big, {"bold": True, "size": 34, "colour": ORANGE}), ("   " + small, {"size": 16, "colour": SOFT})]], 16)
        text(s, x + 0.3, y + 1.05, 5.3, 1.0, what, 17)
    text(s, LEFT, 6.52, 11.2, 0.35, f"{n('indiaBuildings')} buildings in India (volunteer data), {n('floorTest')} in New York; {n('squares')} squares in the Netherlands; {n('drawnFlats')} flats drawn by us.", 12, SOFT)

    # 10 ----------------------------------------------------------------------------------------------- demo
    s = add_slide(prs, dark, "Demo: the same 30 cm, two surveys, two answers", """
(3 to 5 minutes live, or 75 seconds as video)
Switch to the browser now. The route is in talk/demo.md. If anything goes wrong, play the video or stay on this slide: it shows the end of the demo.
What to say at the end:
The flat is planned 3 metres high. Somebody measures 3 metres 30.
The phone scan cannot tell. It could only prove 41 centimetres.
The laser scan proves it.
The building did not change. The evidence did.
""", dark=True)
    for y, name, picture, colour in ((1.65, "Phone scan, error 10 cm", "demo_phone.png", C.ACCENT_4), (4.05, "Laser scan, error 2 cm", "demo_scan.png", ORANGE)):
        text(s, LEFT, y, 6, 0.4, name, 20, colour, True)
        s.shapes.add_picture(str(PICTURES / picture), Inches(LEFT), Inches(y + 0.5), width=Inches(12.03))
    text(s, LEFT, 6.45, 11.2, 0.45, "The building did not change. The evidence did.", 22, WHITE, True)

    # 11 ----------------------------------------------------------------------------------------------- limits
    s = add_slide(prs, light, "What is missing is one Indian building", """
(1 minute)
Here is what we do not know.
None of this was measured on an Indian building whose true shape is known. We found no open data that has both an approved plan and a survey.
Our surveys are simulated. The limits in the system are our own choice, and an authority has to set them. A lawyer has to read our mapping of the law. No examiner has used it yet.
So the next step is not a better network. It is one building with its approved plan, a drone survey and an indoor scan, open to everybody.
If you have access to one, a hostel, an office, a college, please talk to us.
""")
    text(s, LEFT, 1.65, 5.6, 0.4, "What we do not know", 20, ORANGE, True)
    text(s, LEFT, 2.15, 5.5, 4.2, ["Nothing was measured on an Indian building with known truth.", "Surveys are simulated: normal errors, the same corners.",
                                  "The limits are ours. An authority has to set them.", "The reading of the law needs a lawyer.", "No examiner or land office has tried it. The server has no login."], 18, gap=13)
    text(s, 6.95, 1.65, 5.6, 0.4, "What comes next", 20, BLUE, True)
    for k, (head, what) in enumerate((("One building", "approved plan, drone survey, indoor scan"), ("A lawyer", "tunnels, airspace, who sets the limits"),
                                      ("Indian plans", "retrain if the first building shows a drop"), ("Examiners", "2 or 3 people, 200 real decisions"))):
        y = 2.2 + k * 1.02
        box(s, 6.95, y, 0.62, 0.62, BLUE, None, str(k + 1), 18, WHITE, True, shape=MSO_SHAPE.OVAL, inset=0)
        text(s, 7.8, y - 0.06, 4.9, 0.8, [[(head, {"bold": True, "size": 19})], what], 16, SOFT, gap=1)
        for r in s.shapes[-1].text_frame.paragraphs[0].runs:
            r.font.color.theme_color = INK

    # 12 ----------------------------------------------------------------------------------------------- end
    s = add_slide(prs, dark, "Ask what the survey can prove, before you ask what the building did", """
(30 seconds, then questions. Leave this slide on.)
Three things to remember.
A system that checks property needs a third answer: cannot tell.
A key from the walls can survive a new survey, if you store where each corner lies in its cell.
And models may propose, but a person signs.
Code, data, results and everything that failed are public. Thank you. We are happy to take questions.
Backup slides follow: checks, all results on flats, the law, GPU modes, similar projects, data.
""", dark=True)
    title = s.shapes.title
    title.left, title.top, title.width, title.height = Inches(LEFT), Inches(0.85), Inches(11.6), Inches(1.4)
    title.text_frame.paragraphs[0].runs[0].font.size = Pt(38)
    for k, (head, what) in enumerate((("Three answers", f"Pass, fail, or cannot tell. False accusations: at most {n('oursAccusedTwo')} in simulated surveys."),
                                      ("A lasting key", f"Survives {n('keyFive')} of new surveys with 5 cm error."),
                                      ("Flats from rooms", f"{n('flatsBoth')} exactly right on real Swiss homes. A person signs."))):
        x = LEFT + k * 4.1
        text(s, x, 2.75, 3.7, 0.5, head, 24, WHITE, True)
        text(s, x, 3.35, 3.7, 1.7, what, 18, C.ACCENT_4)
    error_bar(s, 2.3, 5.65, 1.6, ORANGE, 0.26, 4)
    rule(s, 3.15, 5.2, 3.15, 6.1, WHITE, 2.5)
    text(s, 4.75, 5.3, 7.9, 0.8, ["github.com/piyushshukla11/3D_ULPIN", "Identifiers are proposals. They are not official ULPINs."], 18, C.ACCENT_4, gap=4)


def backup(prs, light):
    s = add_slide(prs, light, "Backup: the checks T0 to T4", "Tiers marked with 'yes' use the decision rule. All others compare exact data, or look whether something exists.")
    table(s, LEFT, 1.6, [0.8, 6.5, 2.2, 2.5], [["", "What is checked", "Decision rule", "Without evidence"],
          ["T0", "Source label, coordinate system, height reference, hash chain", "no", "cannot tell"],
          ["T1", "Closed solid, positive volume, one piece, no face through another", "no", "fail"],
          ["T2", "No overlap with neighbours, inside the parent, no unowned space, storey order", "yes", "cannot tell"],
          ["T3", "Storey heights, building height, extra or missing levels, outline, setbacks", "yes", "cannot tell"],
          ["T4", "Shares sum to 100%, shares follow from private areas, carpet area, legal basis", "carpet area", "cannot tell"]], 16, 0.72)
    text(s, LEFT, 6.2, 11.8, 0.7, "A check that did not run is never a pass. Checks of one kind share the 5% of false alarms, so a tower with many storeys is not accused by chance.", 15, SOFT)

    s = add_slide(prs, light, "Backup: flats recovered exactly, by what the plan shows", f"""
Real homes: {n('flatsTest')} flats at {n('sitesTest')} sites. Invented towers: {n('drawnFlats')} flats on {n('drawnStoreys')} storeys.
Each line is the first training. Repeated on the towers, with names and doors: this work {n('repMDrawnBothLow')} to {n('repMDrawnBothHigh')}%, the network with Swiss plans only {n('repPlainDrawnBothLow')} to {n('repPlainDrawnBothHigh')}%. From shapes: {n('repMDrawnShapesLow')} to {n('repMDrawnShapesHigh')}% against {n('repPlainDrawnShapesLow')} to {n('repPlainDrawnShapesHigh')}%.
On Swiss homes the two look the same. A test at home does not show how a model behaves elsewhere.
""")
    head = ["Method", "Names + doors", "Names", "Doors", "Shapes"]
    methods = (("Best simple rule", "simple"), ("Trees + optimiser", "trees"), ("Network, Swiss plans only", "plain"), ("Network + optimiser", "network"), ("This work: both + optimiser", "flats"))
    kinds = ("Both", "Labels", "Doors", "Shapes")
    invented = {"flats": "drawn"}
    text(s, LEFT, 1.5, 6, 0.4, "Real homes in Switzerland, places never seen", 17, bold=True)
    table(s, LEFT, 1.9, [4.4, 1.95, 1.9, 1.9, 1.88], [head] + [[name] + [n(key + k) for k in kinds] for name, key in methods], 14, 0.36)
    text(s, LEFT, 4.25, 8, 0.4, "Tower storeys that we drew ourselves", 17, bold=True)
    table(s, LEFT, 4.65, [4.4, 1.95, 1.9, 1.9, 1.88], [head] + [[name] + [n(invented.get(key, "drawn" + key.capitalize()) + k) for k in kinds] for name, key in methods], 14, 0.36)
    text(s, LEFT, 6.92, 11.2, 0.3, f"First training of each. All {n('repM')} on towers, names + doors: {n('repMDrawnBothLow')} to {n('repMDrawnBothHigh')}%; Swiss plans only ({n('repPlain')}): {n('repPlainDrawnBothLow')} to {n('repPlainDrawnBothHigh')}%.", 12, SOFT)

    s = add_slide(prs, light, "Backup: which law each kind of object rests on", """
Our own reading, not legal advice. A lawyer has to check it. Sources: research/legal/statutes.md.
Karnataka: the Act of 1972 was replaced; the new one is in force since 5 December 2026, which we saw in a secondary source only.
""")
    table(s, LEFT, 1.6, [2.0, 6.6, 3.43], [["Object", "Law", "How sure are we"],
          ["Flat", "Maharashtra Apartment Ownership Act, 1970, s. 6: share stated in the declaration", "Provision read as quoted by a court"],
          ["Flat", "Karnataka Act 45 of 2026: share = private area ÷ all private areas", "Read in a copy of the Gazette"],
          ["Tunnel, viaduct", "Metro Railways (Construction of Works) Act, 1978: a right of user", "Own 3D title: our assumption"],
          ["Airspace", "Bharatiya Vayuyan Adhiniyam, 2024: height limits", "Restricts, does not create a right"],
          ["Pipes, cables", "Indian Telegraph Act, 1885, being replaced", "Not confirmed"],
          ["Storey, building", "Planning Acts of the states", "Not read"]], 15, 0.62)

    s = add_slide(prs, light, "Backup: Normal and High-end GPU mode", f"""
The mode is chosen in the Performance menu. It never changes a rule. A test makes sure that no rule can even ask for the mode.
The large model needed {n('tileLarge')} seconds per tile on the processor, the small one {n('tileSmall')}.
""")
    table(s, LEFT, 1.6, [4.2, 3.9, 3.93], [["Step", "Normal GPU, or none", "High-end GPU (NVIDIA, 8 GB)"],
          ["Drone photos to 3D", "on the processor", "on the card, finest profile"],
          ["Buildings in photos", "small model, 121 MB", "large model, 810 MB"],
          ["Rooms to flats, floor counts", "same small models", "same small models"],
          ["IDs, checks, rights, exports", "the same", "the same"]], 17, 0.66)
    text(s, LEFT, 5.25, 11.9, 1.2, [[("The large model is not measurably better", {"bold": True}), (f": {n('iouLarge')} against {n('iouSmall')} overlap with the official register.", {})],
                                   [("High-end mode has not run on an NVIDIA card yet.", {"bold": True, "colour": ORANGE})]], 18)

    s = add_slide(prs, light, "Backup: what 73 similar public projects mention", """
We searched GitHub on 24 December 2026 for "3D ULPIN" and the number of the problem statement. This is a scan of the README files, not a review of the code. A project may do more than its README says.
""")
    names = ["Overlap checks", "ID from geometry or a hash", "Tests", "Evaluation metrics", "Uncertainty or tolerance", "A result \"cannot be decided\""]
    bars(s, LEFT - 0.1, 1.55, 11.9, 4.6, names, [23, 16, 15, 12, 4, 0], [GREY] * 5 + [ORANGE], "0", 27, size=17)
    text(s, LEFT, 6.35, 11.2, 0.4, "Number of projects whose README mentions it. Generating a 3D ID or checking overlaps is not new. Measuring how well it works is rare.", 14, SOFT)

    s = add_slide(prs, light, "Backup: data", "All datasets and licences: docs/specification/data.md. No open dataset was found with an approved plan and a survey of the same Indian building.")
    table(s, LEFT, 1.6, [3.6, 3.6, 2.7, 2.13], [["Data", "Used for", "Test size", "Licence"],
          ["Swiss Dwellings 3.0", "Rooms to flats, shapes of flats", f"{n('flatsTest')} flats", "CC BY 4.0"],
          ["New York: outlines, tax lots", "Floor counts", f"{n('floorTest')} buildings", "open data"],
          ["OpenStreetMap: Mumbai, Bengaluru", "Do floor counts transfer?", f"{n('indiaBuildings')} buildings", "ODbL"],
          ["Netherlands: heights, photos, register", "Buildings from photos", f"{n('blocks')} blocks", "CC0, CC BY 4.0"],
          ["Simulated surveys", "Decision rule", f"{n('ruleRepeats')} per case", "ours"],
          ["Tower storeys, drawn by us", "Another drawing style", f"{n('drawnFlats')} flats", "ours"]], 15, 0.6)


def sections(prs, first_backup):
    ids = [i.get("id") for i in prs.slides._sldIdLst]
    p14 = "http://schemas.microsoft.com/office/powerpoint/2010/main"
    parts = "".join(f'<p14:section name="{name}" id="{{{guid}}}"><p14:sldIdLst>' + "".join(f'<p14:sldId id="{i}"/>' for i in some) + "</p14:sldIdLst></p14:section>"
                    for name, guid, some in (("Talk", "0B1D4A57-1F0E-4C55-9C0B-6D3A0C2F1A01", ids[:first_backup]), ("Backup", "0B1D4A57-1F0E-4C55-9C0B-6D3A0C2F1A02", ids[first_backup:])))
    ext = etree.fromstring(f'<p:extLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:ext uri="{{521415D9-36F7-43E2-AB2F-B90AF26B5E84}}">'
                           f'<p14:sectionLst xmlns:p14="{p14}">{parts}</p14:sectionLst></p:ext></p:extLst>')
    old = prs.part._element.find(qn("p:extLst"))
    if old is not None:
        prs.part._element.remove(old)
    prs.part._element.append(ext)


def main():
    assert math.isclose(1.645 + 1.2816, 2.93, abs_tol=0.01)
    prs, light, dark = new_deck()
    talk(prs, light, dark)
    first_backup = len(prs.slides)
    backup(prs, light)
    sections(prs, first_backup)
    width, height = prs.slide_width, prs.slide_height
    for number, slide in enumerate(prs.slides, 1):
        for shape in slide.shapes:
            if shape.left < 0 or shape.top < 0 or shape.left + shape.width > width + Emu(9) or shape.top + shape.height > height + Emu(9):
                raise ValueError(f"slide {number}: '{shape.name}' reaches over the edge")
    TARGET.parent.mkdir(exist_ok=True)
    prs.save(TARGET)
    print(f"wrote {TARGET.relative_to(ROOT)}: {first_backup} slides and {len(prs.slides) - first_backup} for questions")


if __name__ == "__main__":
    main()
