"""The static reading of the README's images: the views generated from docs/diagrams/architecture/ (journal §204,
§205: the catalogue, the overview and the explanations) and the view the three repositories share.

Each generated view is held equal to its generator by the scenarios of features/arch (architecture-diagram,
overview-diagram, explanation-diagrams); what is read here is what any image may hold (elements, attributes, colours,
references, ids), its typography, that each group with a mark in the catalogue and the overview shows that mark first,
and that the views which say how the loop works hold no mark (journal §410).

The paper look (journal §258) adds a quiet motion, closed here: circles; SMIL animations of the opacity, the radius or
the dash offset, and motion along a path, each with numbers only, inside the one group of class `motion`; and the one
style sheet that hides that group from a reader who asks for less motion (architecture_typography.py holds its text).
Nothing an image holds can name another resource: no href, no url() but a marker of the image, no script, no font.

Usage: architecture-loop.py VIEW.svg [VIEW.svg ...] [--unmarked VIEW.svg ...] [--feature E1.svg]
The role of a file comes from the flag that names it, never from its title: --unmarked, once
per view, names one that holds no mark of a brick, and adds the check of the dashed notes;
--feature the obligation of the explanation of one feature to show that the host verifies each file Spec
writes, whole and by its digest.
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from architecture_typography import check_typography, is_status, said

ns = {"s": "http://www.w3.org/2000/svg"}


def local(node):
    return "comment" if node.tag is ET.Comment else node.tag.removeprefix(f"{{{ns['s']}}}")


DRAWN = {"g", "path", "rect", "line", "polyline", "circle", "text", "title", "desc"}
SHAPES = {"path", "rect", "line", "polyline", "circle", "text"}
# The children each element may hold (journal §258).
CHILDREN = {
    "svg": DRAWN | {"defs", "style"},
    "g": DRAWN | {"animate", "animateMotion"},
    "defs": {"marker"},
    "marker": {"path"},
    **{shape: {"animate"} for shape in SHAPES},
    **{leaf: set() for leaf in ("title", "desc", "style", "animate", "animateMotion")},
}

class StaticDiagram(ET.TreeBuilder):
    def pi(self, target, text):
        raise ValueError("processing instructions are not part of the diagram")

    def doctype(self, name, pubid, system):
        raise ValueError("document types are not part of the diagram")


ELEMENTS = {
    f"{{{ns['s']}}}{name}"
    for name in ("svg", "g", "title", "desc", "defs", "marker", "path", "rect", "text", "line", "polyline",
                 "circle", "style", "animate", "animateMotion")
}
ATTRIBUTES = set(
    "aria-label aria-labelledby data-components data-from data-to data-status data-type-role id role viewBox width height x x1 x2 y y1 y2 rx "
    "font-family font-size font-weight text-anchor transform d points fill stroke stroke-width "
    "stroke-dasharray marker-end marker-start markerHeight markerWidth orient refX refY "
    "cx cy r opacity stroke-linecap stroke-linejoin stroke-dashoffset class "
    "attributeName values keyTimes keyPoints calcMode dur repeatCount path".split()
)


def check_attributes(node, markers):
    assert node.tag in ELEMENTS, node.tag
    assert node.attrib.keys() <= ATTRIBUTES, (node.tag, node.attrib.keys() - ATTRIBUTES)
    # The components a group depicts (features/repository/diagram-components.feature): on a group only, and a list of
    # component paths, nothing that a renderer could read as a reference.
    if "data-components" in node.attrib:
        assert node.tag == f"{{{ns['s']}}}g", (node.tag, "data-components")
        assert re.fullmatch(r"[a-z][a-z0-9-]*(/[a-z][a-z0-9-]*)?( [a-z][a-z0-9-]*(/[a-z][a-z0-9-]*)?)*", node.attrib["data-components"]), node.attrib["data-components"]
    for key in ("fill", "stroke"):
        if key in node.attrib:
            assert re.fullmatch(r"none|#[0-9a-fA-F]{6}", node.attrib[key]), (key, node.attrib[key])
    for key in ("marker-start", "marker-end"):
        if key in node.attrib:
            reference = node.attrib[key]
            assert re.fullmatch(r"url\(#[A-Za-z_][\w.-]*\)", reference) and reference in markers, (key, reference)


def check_children(node, root):
    held = CHILDREN[local(node)]
    for child in node:
        name = local(child)
        allowed = held | ({"comment"} if node is root else set())
        assert name in allowed, f"{name} inside {local(node)}; {local(node)} holds {', '.join(sorted(allowed)) or 'no element'}"
        if local(node) == "marker":
            assert len(child) == 0, f"{local(child[0])} in a path of a marker; it holds no element"


def read_static_diagram(path):
    assert path.is_file() and not path.is_symlink(), "expected a regular diagram file"
    root = ET.parse(path, parser=ET.XMLParser(target=StaticDiagram(insert_comments=True))).getroot()
    markers = {f"url(#{marker.attrib['id']})" for marker in root.findall("s:defs/s:marker", ns)}
    for node in root.iter():
        if node.tag is ET.Comment:
            continue
        check_attributes(node, markers)

    # What each element may hold is closed: a reader sees what a group or the root draws, and nothing that a title, a
    # description, a shape or a definition holds. A text or a mark there would pass the static reading unseen. So the
    # root is the one svg, the definitions sit at the root and hold markers drawn by paths alone, and a comment sits at
    # the root, where the scale is.
    assert root.tag == f"{{{ns['s']}}}svg", "the image is an svg"
    for node in root.iter():
        if node.tag is ET.Comment:
            continue
        check_children(node, root)
    # A marker is drawn solid: what it holds inherits from the definitions and the marker, not from the shape that
    # names it, so a dash there would draw a dashed note on that shape, in the group of class motion too.
    for definitions in root.findall("s:defs", ns):
        for node in definitions.iter():
            assert "stroke-dasharray" not in node.attrib, (
                f"a dash on {local(node)}, which a marker draws on every shape that names it"
            )

    check_motion(root)
    ids_in_image = [node.attrib['id'] for node in root.iter() if 'id' in node.attrib]
    assert len(ids_in_image) == len(set(ids_in_image)), "duplicate SVG id"

    return root


NUMBER = r"-?\d+(?:\.\d+)?"
NUMBERS = re.compile(rf"{NUMBER}(?:;{NUMBER})*")
GEOMETRY = re.compile(r"[MLHVCQZ][-\d. MLHVCQZ]*")
ANIMATED = {"opacity", "r", "stroke-dashoffset"}
ANIMATIONS = {f"{{{ns['s']}}}animate", f"{{{ns['s']}}}animateMotion"}
MOTION_ONLY = {"attributeName", "values", "keyTimes", "keyPoints", "calcMode", "dur", "repeatCount", "path"}
MAX_DURATION = 60
# A lit path is written as features/support/overview-image.ts writes its track: a move, then lines and cubics.
LIT_PATH = re.compile(rf"M{NUMBER} {NUMBER}(?:L{NUMBER} {NUMBER}|C{NUMBER} {NUMBER} {NUMBER} {NUMBER} {NUMBER} {NUMBER})*")
# The samples of each cubic, as overview-image.ts measures the track it lights.
SAMPLES = 400


def written_length(d):
    """The length of a lit path as it is written: each line exactly, each cubic by its chords at SAMPLES steps, a
    length the cubic is never shorter than. None for a path written otherwise."""
    if not LIT_PATH.fullmatch(d):
        return None
    total = 0.0
    for command, written in re.findall(r"([MLC])([^MLC]*)", d):
        numbers = [float(number) for number in written.split()]
        points = list(zip(numbers[0::2], numbers[1::2]))
        if command == "M":
            at = points[0]
            continue
        steps = SAMPLES if command == "C" else 1
        last = at
        for step in range(1, steps + 1):
            u = step / steps
            weights = ((1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u**2, u**3) if command == "C" else (0, 1)
            here = tuple(sum(w * p[axis] for w, p in zip(weights, [at, *points])) for axis in (0, 1))
            total += ((here[0] - last[0]) ** 2 + (here[1] - last[1]) ** 2) ** 0.5
            last = here
        at = points[-1]
    return total


def check_lit_dash(node):
    """A dash in the motion only lights a path: one stroke as long as the path at least, its gap as long, hidden at
    the start, and an offset that moves between hidden and drawn, with no jump. Any other dash, on any shape, draws a
    note that comes and goes with the motion."""
    if "stroke-dasharray" not in node.attrib:
        return
    refused = "a dashed note inside the group of class motion"
    assert local(node) == "path", f"{refused}: only a path is lit, not a {local(node)}"
    dash = re.fullmatch(rf"({NUMBER}) ({NUMBER})", node.attrib["stroke-dasharray"])
    assert dash and dash[1] == dash[2], f"{refused}: no single stroke"
    stroke = float(dash[1])
    assert node.get("stroke-dashoffset") == dash[1], f"{refused}: not hidden at the start"
    lights = [child for child in node if child.get("attributeName") == "stroke-dashoffset"]
    assert len(lights) == 1, f"{refused}: not one animation of its offset"
    values = lights[0].get("values", "")
    assert NUMBERS.fullmatch(values), ("values", values)
    offsets = [float(value) for value in values.split(";")]
    assert offsets[0] == stroke and len(set(offsets)) > 1 and all(0 <= offset <= stroke for offset in offsets), (
        f"{refused}: its offset does not move from hidden toward drawn"
    )
    assert lights[0].get("calcMode") == "linear", f"{refused}: its offset jumps"
    length = written_length(node.get("d", ""))
    assert length is not None, f"{refused}: its path is not of plain geometry"
    # The stroke is rounded up from the same measure; 1e-6 absorbs the order of the floating additions alone.
    assert stroke >= length - 1e-6, f"{refused}: its stroke is shorter than its path"


def check_animation(node):
    assert node.attrib.get("repeatCount") == "indefinite", ("repeatCount", node.attrib.get("repeatCount"))
    assert re.fullmatch(r"\d+(?:\.\d+)?s", node.attrib.get("dur", "")), ("dur", node.attrib.get("dur"))
    # A motion slower than a reader waits for is a still image: its first frame is what is seen.
    assert 0 < float(node.attrib["dur"][:-1]) <= MAX_DURATION, ("dur", node.attrib["dur"])
    assert node.attrib.get("calcMode") in ("linear", "discrete"), ("calcMode", node.attrib.get("calcMode"))
    for key in ("values", "keyTimes", "keyPoints"):
        if key in node.attrib:
            assert NUMBERS.fullmatch(node.attrib[key]), (key, node.attrib[key])
    if node.tag == f"{{{ns['s']}}}animate":
        assert node.attrib.get("attributeName") in ANIMATED, ("attributeName", node.attrib.get("attributeName"))
        assert "path" not in node.attrib and "keyPoints" not in node.attrib, "animate moves nothing along a path"
    else:
        assert "attributeName" not in node.attrib and "values" not in node.attrib, "animateMotion animates no attribute"
        assert GEOMETRY.fullmatch(node.attrib.get("path", "")), ("path", node.attrib.get("path"))


def check_motion_node(node, inside):
    if id(node) in inside:
        assert "data-status" not in node.attrib, "a mark inside the group of class motion"
        assert not (node.tag == f"{{{ns['s']}}}text" and is_status(node)), (
            f"a status {said(node)!r} inside the group of class motion"
        )
        # Nothing in it is read: a title or a description there would say a status no reader is sure to see.
        assert local(node) not in ("title", "desc"), f"{local(node)} inside the group of class motion"
        check_lit_dash(node)
    else:
        assert "opacity" not in node.attrib, f"opacity outside the group of class motion, on a {node.tag}"
    # A dash on a group or on the root is inherited by every shape it holds, which then carries no dash to read.
    assert not (local(node) in ("g", "svg") and "stroke-dasharray" in node.attrib), (
        f"a dash on {local(node)} is inherited by every shape it holds"
    )
    # A fill of none is inherited: on a text, or on a group around one, it leaves the text unseen.
    if node.attrib.get("fill") == "none":
        hidden = next(node.iter(f"{{{ns['s']}}}text"), None)
        assert hidden is None, f"a text with no fill: {hidden.text!r}"
    if node.tag in ANIMATIONS:
        assert id(node) in inside, "an animation outside the group of class motion"
        check_animation(node)
    else:
        assert not (node.attrib.keys() & MOTION_ONLY), (node.tag, sorted(node.attrib.keys() & MOTION_ONLY))
    for key in ("opacity", "cx", "cy", "r", "stroke-dashoffset"):
        if key in node.attrib:
            assert re.fullmatch(NUMBER, node.attrib[key]), (key, node.attrib[key])


def check_motion(root):
    """Every animation sits in the one group of class motion, animates a closed list of attributes with numbers only,
    and moves along a path of plain geometry; no other element carries an attribute of an animation.

    A reader who asks for less motion does not see that group, and what it animates comes and goes: so no mark, no
    status word and no dashed note sits in it, and nothing outside it carries an opacity. A text drawn with no fill
    says nothing either. A mark is shown still, whatever the reader asks."""
    groups = [node for node in root.iter() if "class" in node.attrib]
    for node in groups:
        assert node.tag == f"{{{ns['s']}}}g", f"class {node.attrib['class']!r} on a {node.tag}: only a group holds the motion"
        assert node.attrib["class"] == "motion", f"class {node.attrib['class']!r}: the one class is motion"
    assert len(groups) <= 1, "one group of class motion at most"
    inside = {id(node) for group in groups for node in group.iter()}
    for node in root.iter():
        if node.tag is ET.Comment:
            continue
        check_motion_node(node, inside)


# What the explanation of one feature must say of the host, in these words.
WHOLE_WRITES = "checks, by its digest, that each file Spec writes arrived complete"

MARKS = {"ready": "ready", "next": "next", "na": "n/a"}


def check_marks(root, name):
    """Each group with a mark shows, as its first badge, the mark it declares (a gap with its id)."""
    groups = [group for group in root.iter(f"{{{ns['s']}}}g") if "data-status" in group.attrib]
    assert groups, f"{name} holds no mark"
    for group in groups:
        status = group.attrib["data-status"]
        assert status in ("ready", "next", "gap", "na"), (group.get("id"), status)
        badges = [node.text for node in group.findall("s:text[@data-type-role='badge']", ns)]
        assert badges, f"{group.get('id')}: mark without its badge"
        if status == "gap":
            assert re.fullmatch(r"gap [A-Z][A-Za-z0-9-]*( [A-Z][A-Za-z0-9-]*)*", badges[0]), f"{group.get('id')}: gap badge {badges[0]!r}"
        else:
            assert badges[0] == MARKS[status], f"{group.get('id')}: badge {badges[0]!r} does not say {status}"


def badge_words(group):
    return [node.text for node in group if local(node) == "text" and node.get("data-type-role") == "badge"]


def check_dashed_notes(drawing, name):
    parent_of = {child: node for node in drawing.iter() for child in node}
    for shape in drawing.iter():
        if shape.tag is ET.Comment or "stroke-dasharray" not in shape.attrib:
            continue
        group = parent_of.get(shape)
        assert group is not None and local(group) == "g" and "next" in badge_words(group), (
            f"{name}: dashed note without its next badge"
        )


arguments = sys.argv[1:]
roles = {"--feature": None}
views, unmarked = [], []
while arguments:
    argument = arguments.pop(0)
    if argument == "--unmarked":
        assert arguments, "--unmarked names a file"
        unmarked.append(arguments.pop(0))
    elif argument in roles:
        assert arguments and roles[argument] is None, f"{argument} names one file"
        roles[argument] = arguments.pop(0)
    else:
        views.append(argument)
assert views, "expected at least one generated view"
for view in views:
    drawing = read_static_diagram(Path(view))
    check_typography(drawing)
    check_marks(drawing, view)
if roles["--feature"] is not None:
    feature = read_static_diagram(Path(roles["--feature"]))
    labels = " ".join(group.get("aria-label", "") for group in feature.iter(f"{{{ns['s']}}}g"))
    assert WHOLE_WRITES in labels, f"the feature explanation must show that the host {WHOLE_WRITES}"
for view in unmarked:
    marked = [group.get("id") for group in read_static_diagram(Path(view)).iter() if "data-status" in group.attrib]
    assert marked == [], f"{view} holds the mark of a brick, which the catalogue and the overview alone show: {marked}"
for view in unmarked:
    drawing = read_static_diagram(Path(view))
    check_typography(drawing)
    # A dashed note says what is still to prove: the group it sits in, directly, carries the next badge beside it,
    # whatever the shape and wherever the group (no group carries a dash, read_static_diagram holds it).
    check_dashed_notes(drawing, view)
