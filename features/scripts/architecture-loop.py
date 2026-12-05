"""Check the reading order, containment and connectors of the README's hand-drawn loop."""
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
        "aria-label aria-labelledby data-components data-from data-to data-type-role id role viewBox width height x x1 x2 y y1 y2 rx "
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

# The first view traces calls. Only the isolation view draws the host and its two runtimes.
gateway = root.find("s:g[@id='gateway-call']", ns)
assert gateway is not None, "missing gateway call flow"
nodes = {node.get('id') for node in gateway.findall('s:g', ns)}
routes = {(edge.get('data-from'), edge.get('data-to')) for edge in gateway.findall('s:path', ns)}
assert ('gateway-client', 'gateway-service') in routes, "missing client to gateway call"
assert ('gateway-worker', 'gateway-broker') in routes, "missing worker to broker call"
assert all(start in nodes and end in nodes for start, end in routes), "gateway route has no endpoint"

loop = root.find(".//s:g[@id='orchestration-loop']", ns)
assert loop is not None, "missing orchestration loop"
names = ["brief", "scouts", "build", "checks", "replay", "reviews", "gate", "delivery"]
phases = loop.findall("s:g", ns)
ids = [phase.attrib["id"] for phase in phases]
assert ids == [f"loop-{name}" for name in names], ids

# Spec's paged writes and replay receipts are implemented on the same host route as Define.
# Keep them on that card, not in the live-session qualification to its right.
define = phases[0].find("s:g[@data-components='tools/define']", ns)
assert define is not None, "Brief is missing the Define host"
assert "Verify paged writes and replay SHA-256 receipts." in [node.text for node in define.findall("s:text", ns)], (
    "Brief must show the implemented Spec write verification and receipt replay on the Define host"
)


def bounds(rect):
    x, y, w, h = (float(rect.attrib[key]) for key in ("x", "y", "width", "height"))
    return x, y, x + w, y + h


frames = {}
for phase in phases:
    name = phase.attrib["id"]
    left, top, right, bottom = bounds(phase.find("s:rect", ns))
    frames[name] = (left, top, right, bottom)
    assert phase.find("s:text[@id='" + phase.attrib["aria-labelledby"] + "']", ns) is not None, name
    badges = []
    for node in phase.iter():
        if node.tag == "{" + ns["s"] + "}rect":
            x1, y1, x2, y2 = bounds(node)
            assert left <= x1 < x2 <= right and top <= y1 < y2 <= bottom, (name, node.attrib)
        elif node.tag == "{" + ns["s"] + "}text":
            x, y = (float(node.attrib[key]) for key in ("x", "y"))
            assert left < x < right and top < y < bottom, (name, node.text)
            assert float(node.attrib["font-size"]) * 920 / 1400 >= 11, (name, node.text)
            if node.text in {"ready", "next"}:
                badges.append(node.text)
    assert "ready" in badges and "next" in badges, name
    columns = {"ready": [], "next": []}
    for card in phase.findall("s:g", ns):
        label = card.get("aria-label", "")
        assert label.endswith(" · ready") or label.endswith(" · next"), (
            f"{name}: card missing status suffix: {label!r}"
        )
        status = "ready" if label.endswith(" · ready") else "next"
        card_badges = [node.text for node in card.findall("s:text[@data-type-role='badge']", ns)]
        assert card_badges == [status], f"{name}: {label} badge mismatch: {card_badges}"
        card_rects = card.findall("s:rect", ns)
        assert card_rects, f"{name}: {label} missing outer card rect"
        frame = card_rects[0]
        fx1, fy1, fx2, fy2 = bounds(frame)
        for child_rect in card_rects[1:]:
            rx1, ry1, rx2, ry2 = bounds(child_rect)
            assert fx1 <= rx1 and fy1 <= ry1 and rx2 <= fx2 and ry2 <= fy2, (
                f"{name}: {label} outer card rect does not enclose child rect"
            )
        for child_text in card.findall("s:text", ns):
            tx, ty = float(child_text.attrib["x"]), float(child_text.attrib["y"])
            assert fx1 < tx < fx2 and fy1 < ty < fy2, (
                f"{name}: {label} outer card rect does not enclose text {child_text.text!r}"
            )
        if status == "ready":
            assert float(frame.attrib["x"]) == 269, (
                f"{name}: {label} ready card must be in left column (x=269), got x={frame.attrib['x']}"
            )
            assert float(frame.attrib["width"]) == 570, (
                f"{name}: {label} ready card must have width=570, got {frame.attrib['width']}"
            )
            assert frame.get("stroke") == "#1a7f37", (
                f"{name}: {label} ready card must have green border (#1a7f37), got {frame.get('stroke')!r}"
            )
            assert "stroke-dasharray" not in frame.attrib, (
                f"{name}: {label} ready card must not have stroke-dasharray"
            )
        else:
            assert float(frame.attrib["x"]) == 854, (
                f"{name}: {label} next card must be in right column (x=854), got x={frame.attrib['x']}"
            )
            assert float(frame.attrib["width"]) == 505, (
                f"{name}: {label} next card must have width=505, got {frame.attrib['width']}"
            )
            assert frame.get("stroke") == "#0969da", (
                f"{name}: {label} next card must have blue border (#0969da), got {frame.get('stroke')!r}"
            )
            assert frame.get("stroke-dasharray") == "5 4", (
                f"{name}: {label} next card must have dashed border ('5 4'), got {frame.get('stroke-dasharray')!r}"
            )
        columns[status].append((fy1, fy2, label))
    for status, boxes in columns.items():
        boxes.sort()
        for (t1, b1, l1), (t2, b2, l2) in zip(boxes, boxes[1:]):
            assert b1 + 8 <= t2, (
                f"{name}: overlapping {status} cards {l1!r} (bottom={b1}) and {l2!r} (top={t2})"
            )

edges = loop.findall("s:path", ns)
assert [(e.get("data-from"), e.get("data-to")) for e in edges] == list(zip(ids, ids[1:]))
for edge in edges:
    src, dst = frames[edge.attrib["data-from"]], frames[edge.attrib["data-to"]]
    path = re.fullmatch(r"M([\d.]+) ([\d.]+) V([\d.]+)", edge.attrib["d"])
    assert path and edge.get("marker-end"), edge.attrib
    x, start, end = map(float, path.groups())
    assert max(src[0], dst[0]) < x < min(src[2], dst[2]), edge.attrib
    assert start == src[3] and start < end <= dst[1] and dst[1] - end <= 3, edge.attrib
assert not loop.findall("s:rect", ns), "unowned cards in the loop"

# bench/sbx/native-builder.feature runs the production route for Astra and Sol; the trial on the subscription is open.
# Each card says what it shows, in its accessible label and in its badge.
for card, status in (("build-sbx-integration", "ready"), ("build-sbx-trial", "next")):
    group = loop.find(f"s:g[@id='loop-build']/s:g[@id='{card}']", ns)
    assert group is not None and group.get("aria-label", "").endswith(f" · {status}"), f"{card} status"
    assert [node.text for node in group.findall("s:text[@data-type-role='badge']", ns)] == [status], (
        f"{card} must display its accessible status"
    )

# A host broker drawn inside a guest, or an SBX VM nested inside SRT, would
# misstate which process can hold the subscription credential.
isolation = root.find(".//s:g[@id='runtime-isolation']", ns)
assert isolation is not None, "missing runtime isolation diagram"

# Section coordinates are local to this translated group. Checking only
# sibling cards misses the collision between Delivery and Runtime isolation.
isolation_band = next((group for group in root.findall("s:g", ns) if isolation in list(group)), None)
assert isolation_band is not None, "missing isolation section placement"
offset = re.fullmatch(r"translate\(0 ([\d.]+)\)", isolation_band.get("transform", ""))
assert offset, "expected a vertical isolation section placement"
delta = float(offset.group(1))
section_start = float(isolation.find("s:line", ns).attrib["y1"]) + delta
section_end = max(bounds(rect)[3] for rect in isolation.iter(f"{{{ns['s']}}}rect")) + delta
next_divider = next(item for item in list(root)[list(root).index(isolation_band) + 1 :] if item.tag == f"{{{ns['s']}}}line")
assert frames["loop-delivery"][3] + 24 <= section_start, "runtime isolation overlaps delivery"
assert section_end + 24 <= float(next_divider.attrib["y1"]), "runtime isolation overlaps verification"


def labeled_group(parent, group_id):
    group = parent.find(f"s:g[@id='{group_id}']", ns)
    assert group is not None, group_id
    label = group.get("aria-labelledby")
    assert label and group.find(f"s:text[@id='{label}']", ns) is not None, group_id
    return group


host, srt, sbx = (labeled_group(isolation, name) for name in ("isolation-host", "runtime-srt", "runtime-sbx"))
broker = labeled_group(host, "sbx-account-broker")
client = labeled_group(sbx, "sbx-native-client")
host_box, srt_box, sbx_box, broker_box, client_box = (
    bounds(group.find("s:rect", ns)) for group in (host, srt, sbx, broker, client)
)
for index, box in enumerate((host_box, srt_box, sbx_box)):
    for other in (host_box, srt_box, sbx_box)[:index]:
        assert box[2] <= other[0] or other[2] <= box[0] or box[3] <= other[1] or other[3] <= box[1], "overlapping isolation boundaries"
for owner, child in ((host_box, broker_box), (sbx_box, client_box)):
    assert owner[0] < child[0] < child[2] < owner[2] and owner[1] < child[1] < child[3] < owner[3]

connection = isolation.find("s:path[@id='sbx-responses-http']", ns)
assert connection is not None and connection.get("data-from") == broker.get("id") and connection.get("data-to") == client.get("id")
assert connection.get("marker-start") and connection.get("marker-end"), "bidirectional SBX Responses HTTP connection"
segment = re.fullmatch(r"M([\d.]+) ([\d.]+) H([\d.]+)", connection.attrib["d"])
assert segment, connection.attrib["d"]
start, y, end = map(float, segment.groups())
assert start == broker_box[2] and end == client_box[0]
assert max(broker_box[1], client_box[1]) < y < min(broker_box[3], client_box[3])
