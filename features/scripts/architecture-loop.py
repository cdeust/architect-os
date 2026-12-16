"""The static reading of the README's images: the views generated from docs/diagrams/architecture/ (journal §204,
§205: the catalogue, the overview and the explanations) and the hand-drawn setup overview.

Each generated view is held equal to its generator by the scenarios of features/arch (architecture-diagram,
overview-diagram, explanation-diagrams); what is read here is what any image may hold (elements, attributes, colours,
references, ids), its typography, and, in a generated view, that each group with a mark shows that mark first.

The paper look (journal §258) adds a quiet motion, closed here: circles; SMIL animations of the opacity, the radius or
the dash offset, and motion along a path, each with numbers only, inside the one group of class `motion`; and the one
style sheet that hides that group from a reader who asks for less motion (architecture_typography.py holds its text).
Nothing an image holds can name another resource: no href, no url() but a marker of the image, no script, no font.

Usage: architecture-loop.py VIEW.svg [VIEW.svg ...] [--setup SETUP.svg] [--feature E1.svg]
The role of a file comes from the flag that names it, never from its title: --setup adds the check of its dashed notes,
--feature the obligation of the explanation of one feature to show that the host verifies each paged Spec write.
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from architecture_typography import check_typography, is_status, said

ns = {"s": "http://www.w3.org/2000/svg"}

class StaticDiagram(ET.TreeBuilder):
    def pi(self, target, text):
        raise ValueError("processing instructions are not part of the diagram")

    def doctype(self, name, pubid, system):
        raise ValueError("document types are not part of the diagram")


def read_static_diagram(path):
    assert path.is_file() and not path.is_symlink(), "expected a regular diagram file"
    root = ET.parse(path, parser=ET.XMLParser(target=StaticDiagram(insert_comments=True))).getroot()
    elements = {
        f"{{{ns['s']}}}{name}"
        for name in ("svg", "g", "title", "desc", "defs", "marker", "path", "rect", "text", "line", "polyline",
                     "circle", "style", "animate", "animateMotion")
    }
    markers = {f"url(#{marker.attrib['id']})" for marker in root.findall("s:defs/s:marker", ns)}
    attributes = set(
        "aria-label aria-labelledby data-components data-from data-to data-status data-type-role id role viewBox width height x x1 x2 y y1 y2 rx "
        "font-family font-size font-weight text-anchor transform d points fill stroke stroke-width "
        "stroke-dasharray marker-end marker-start markerHeight markerWidth orient refX refY "
        "cx cy r opacity stroke-linecap stroke-linejoin stroke-dashoffset class "
        "attributeName values keyTimes keyPoints calcMode dur repeatCount path".split()
    )
    for node in root.iter():
        if node.tag is ET.Comment:
            continue
        assert node.tag in elements, node.tag
        assert node.attrib.keys() <= attributes, (node.tag, node.attrib.keys() - attributes)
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

    # What no reader is shown holds nothing to read: one svg, the root; definitions only at the root, holding markers,
    # each drawn by paths alone. A text or a nested image there would pass the static reading unseen.
    assert root.tag == f"{{{ns['s']}}}svg" and len(list(root.iter(f"{{{ns['s']}}}svg"))) == 1, "an svg inside the image"
    for node in root.iter(f"{{{ns['s']}}}defs"):
        assert any(node is child for child in root), "definitions inside a drawn element"
        for marker in node:
            assert marker.tag == f"{{{ns['s']}}}marker", f"a {marker.tag} among the definitions; they hold markers only"
            for shape in marker:
                assert shape.tag == f"{{{ns['s']}}}path" and len(shape) == 0, f"a {shape.tag} in a marker; it holds paths only"
    assert all(any(marker is child for defs in root.iter(f"{{{ns['s']}}}defs") for child in defs)
               for marker in root.iter(f"{{{ns['s']}}}marker")), "a marker outside the definitions"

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
        if id(node) in inside:
            assert "data-status" not in node.attrib, "a mark inside the group of class motion"
            assert not (node.tag == f"{{{ns['s']}}}text" and is_status(node)), (
                f"a status {said(node)!r} inside the group of class motion"
            )
            # A dash in the motion only draws a line: its offset is animated. A dash that stays, whatever shape
            # carries it, is a note. Only an animate may name an attribute (MOTION_ONLY, and animateMotion names none).
            assert "stroke-dasharray" not in node.attrib or any(
                child.get("attributeName") == "stroke-dashoffset" for child in node
            ), "a dashed note inside the group of class motion"
        else:
            assert "opacity" not in node.attrib, f"opacity outside the group of class motion, on a {node.tag}"
        # A fill of none is inherited: on a text, or on a group around one, it leaves the text unseen.
        if node.attrib.get("fill") == "none":
            hidden = next(node.iter(f"{{{ns['s']}}}text"), None)
            assert hidden is None, f"a text with no fill: {hidden.text!r}"
        if node.tag in ANIMATIONS:
            assert id(node) in inside, "an animation outside the group of class motion"
            assert node.attrib.get("repeatCount") == "indefinite", ("repeatCount", node.attrib.get("repeatCount"))
            assert re.fullmatch(r"\d+(?:\.\d+)?s", node.attrib.get("dur", "")), ("dur", node.attrib.get("dur"))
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
        else:
            assert not (node.attrib.keys() & MOTION_ONLY), (node.tag, sorted(node.attrib.keys() & MOTION_ONLY))
        for key in ("opacity", "cx", "cy", "r", "stroke-dashoffset"):
            if key in node.attrib:
                assert re.fullmatch(NUMBER, node.attrib[key]), (key, node.attrib[key])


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


arguments = sys.argv[1:]
roles = {"--setup": None, "--feature": None}
views = []
while arguments:
    argument = arguments.pop(0)
    if argument in roles:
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
    said = " ".join(group.get("aria-label", "") for group in feature.iter(f"{{{ns['s']}}}g"))
    assert "verifies each paged Spec write" in said, "the feature explanation must show that the host verifies each paged Spec write"
if roles["--setup"] is not None:
    setup = read_static_diagram(Path(roles["--setup"]))
    check_typography(setup)
    # A dashed blue note says what is still to prove: the group that holds it carries its own next badge.
    for group in setup.iter(f"{{{ns['s']}}}g"):
        if any("stroke-dasharray" in shape.attrib for shape in group if shape.tag != f"{{{ns['s']}}}g"):
            badges = [node.text for node in group.findall("s:text[@data-type-role='badge']", ns)]
            assert "next" in badges, f"{roles['--setup']}: dashed note without its next badge"
