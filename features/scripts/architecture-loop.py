"""The static reading of the README's images: the architecture (generated, journal §204) and the two overviews.

The architecture is held equal to its generator by features/arch/architecture-diagram.feature; what is read here is
what any of the three images may hold (elements, attributes, colours, references, ids), their typography, and, in the
architecture, that each brick shows the mark its group declares. The geometry of the hand-drawn loop that this file
checked before §204 is now computed by the generator from one file per brick.
"""
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from architecture_typography import check_typography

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
        for name in ("svg", "g", "title", "desc", "defs", "marker", "path", "rect", "text", "line", "polyline")
    }
    markers = {f"url(#{marker.attrib['id']})" for marker in root.findall("s:defs/s:marker", ns)}
    attributes = set(
        "aria-label aria-labelledby data-components data-from data-to data-status data-type-role id role viewBox width height x x1 x2 y y1 y2 rx "
        "font-family font-size font-weight text-anchor transform d points fill stroke stroke-width "
        "stroke-dasharray marker-end marker-start markerHeight markerWidth orient refX refY".split()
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

    ids_in_image = [node.attrib['id'] for node in root.iter() if 'id' in node.attrib]
    assert len(ids_in_image) == len(set(ids_in_image)), "duplicate SVG id"

    return root


# The caller supplies both README overviews in setup, workflow order, or only
# the architecture. A title in the diagram cannot select a weaker check.
assert len(sys.argv) in (2, 4), "expected architecture, optionally followed by setup and workflow"
root = read_static_diagram(Path(sys.argv[1]))
check_typography(root)
for role, overview in zip(("setup", "workflow"), sys.argv[2:]):
    drawing = read_static_diagram(Path(overview))
    check_typography(drawing)
    if role == "workflow":
        define = drawing.find("s:g[@aria-label='Define and plan']", ns)
        assert define is not None, "workflow is missing Define and Plan"
        assert "Verify paged Spec writes." in [node.text for node in define.findall("s:text", ns)], (
            "workflow must show verification of Spec writes in Define and Plan"
        )
    # A dashed blue note says what is still to prove: the group that holds it carries its own next badge.
    for group in drawing.iter(f"{{{ns['s']}}}g"):
        if any("stroke-dasharray" in rect.attrib for rect in group.findall("s:rect", ns)):
            badges = [node.text for node in group.findall("s:text[@data-type-role='badge']", ns)]
            assert "next" in badges, f"{overview}: dashed note without its next badge"

# Each brick of the architecture shows, as its first badge, the mark its group declares (a gap with its id).
MARKS = {"ready": "ready", "next": "next", "na": "n/a"}
bricks = [group for group in root.iter(f"{{{ns['s']}}}g") if "data-status" in group.attrib]
assert bricks, "the architecture holds no brick"
for group in bricks:
    status = group.attrib["data-status"]
    assert status in ("ready", "next", "gap", "na"), (group.get("id"), status)
    badges = [node.text for node in group.findall("s:text[@data-type-role='badge']", ns)]
    assert badges, f"{group.get('id')}: brick without its badge"
    if status == "gap":
        assert re.fullmatch(r"gap [A-Z][A-Za-z0-9-]*( [A-Z][A-Za-z0-9-]*)*", badges[0]), f"{group.get('id')}: gap badge {badges[0]!r}"
    else:
        assert badges[0] == MARKS[status], f"{group.get('id')}: badge {badges[0]!r} does not say {status}"
