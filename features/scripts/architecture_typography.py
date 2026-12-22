"""Check the typography of the README diagrams.

The root names the family of the text; the comment that opens the file may name at most two more families by a key
(journal §258: the paper look draws its titles in a serif stack and its labels in a monospace one), and at most five
sizes are drawn. Every text names its role with `data-type-role`; the scale in that comment gives each role its size
and, when the role is drawn in a family of a key, that key. A text carries a font-family only when its role has a key,
and then exactly that family. The checks that read the drawing come first, so a diagram that drifted fails on the real
attributes before the declared scale is consulted.

Usage: architecture_typography.py DIAGRAM.svg (exit 0 when it holds, 1 and a reason when not).
"""
import re
import sys
from xml.etree import ElementTree as ET

ROLES = ("diagram-title", "brick-name", "brick-text", "badge")
# A view of sheets alone, as the image of a part of the catalogue, has no section and no legend (journal §414).
OPTIONAL_ROLES = ("section-title", "legend", "label")
MAX_SIZES = 5
MAX_KEYED_FAMILIES = 2
# The one style sheet an image may hold: it hides the motion from a reader who asks for less (paper-kit.ts).
MOTION_STYLE = "@media (prefers-reduced-motion:reduce){.motion{display:none}}"
SVG = "{http://www.w3.org/2000/svg}"
TEXT = SVG + "text"
FAMILY = re.compile(r"[A-Za-z][A-Za-z-]*(?: [A-Za-z][A-Za-z-]*)*(?:, [A-Za-z][A-Za-z-]*(?: [A-Za-z][A-Za-z-]*)*)*")
KEYED = re.compile(r"family ([a-z]+) = (.+)")
SIZE = re.compile(r"[1-9][0-9]*(?:\.[0-9]+)?")
ENTRY = re.compile(r"([a-z-]+) = ([1-9][0-9]*(?:\.[0-9]+)?)(?: ([a-z]+))?")
PLACEMENT = re.compile(r"(?:(?:translate|rotate)\([-+.\d\s,]+\)\s*)+")
STATUS_WORDS = ("ready", "next", "n/a")
# The characters an image may hold, in what it draws, in what it tells a screen reader, in its attributes and comments:
# printable ASCII, the white space a file is written with, and the three signs the views draw (the middle dot of a list, the
# triangle of a branch, the section sign of the journal). A character outside it can draw a word the static reading
# does not read: one of no width, a joiner, a mark of direction, a letter of another script that looks the same.
READABLE = frozenset(map(chr, range(0x20, 0x7F))) | frozenset("\t\n\r\u00b7\u25b2\u00a7")


def said(node):
    """What a text says to a reader: all its characters, any run of white space (a no-break space too) read as one
    space, without case. A status is told by what is read, never by the exact characters that draw it."""
    return " ".join("".join(node.itertext()).split()).casefold()


def is_status(node):
    """A status word, or a gap with or without its id (architecture-loop.py reads it too)."""
    words = said(node)
    return words in STATUS_WORDS or words == "gap" or words.startswith("gap ")


def check_style(root):
    """At most one style sheet, and it is the constant that hides the motion: a style sheet can set a second family or
    size, hide a mark or load a resource. Read by every image, whatever its role (architecture-loop.py calls it)."""
    sheets = list(root.iter(SVG + "style"))
    assert len(sheets) <= 1, f"{len(sheets)} style sheets; the one admitted hides the motion"
    for node in sheets:
        assert node.text == MOTION_STYLE and len(node) == 0 and not node.attrib, (
            "a style sheet can set a second family or size; the one admitted hides the motion"
        )


def check_typography(root):
    check_drawing(root)
    sizes, families = read_scale(root)
    used = set()
    for node in root.iter(TEXT):
        role = node.get("data-type-role")
        assert role in sizes, f"missing or unknown type role for {node.text!r}"
        assert node.get("font-size") == sizes[role], f"{node.text!r}: {role} requires {sizes[role]}"
        assert node.get("font-family") == families[role], (
            f"{node.text!r}: {role} requires the family {families[role] or 'of the SVG root'}"
        )
        if is_status(node):
            assert role == "badge", f"status {said(node)!r} must use the badge role"
        used.add(role)
    assert used == set(sizes), f"unused typography roles: {sorted(set(sizes) - used)}"


def check_drawing(root):
    family = root.get("font-family", "")
    assert FAMILY.fullmatch(family), f"expected one font family on the root, got {family!r}"
    check_style(root)
    drawn = set()
    for node in root.iter():
        # Every character of the file, its comments too: one rule, and no place where an unread character may sit.
        for value in (node.text, node.tail, *node.attrib.values()):
            unreadable = sorted(set(value or "") - READABLE)
            assert not unreadable, f"a character outside the closed set: U+{ord(unreadable[0]):04X}"
        if node.tag is ET.Comment:
            continue
        if node.tag == SVG + "style":
            continue
        if node is not root and node.tag != TEXT:
            assert "font-family" not in node.attrib, "the font family belongs on the SVG root or on a text of a keyed role"
        assert "style" not in node.attrib, "a style attribute can set a second family or size"
        if "transform" in node.attrib and next(node.iter(TEXT), None) is not None:
            assert PLACEMENT.fullmatch(node.attrib["transform"]), "a transform resizes or distorts text"
        if node.tag != TEXT:
            assert "font-size" not in node.attrib and "data-type-role" not in node.attrib, (
                "only text may declare a type role or size"
            )
            continue
        # A text holds its characters and their animation only: a title or any other element inside it would carry
        # characters a reader sees beside what the static reading reads.
        assert all(child.tag == SVG + "animate" for child in node), "a text holds an element other than its animation"
        size = node.get("font-size", "")
        assert SIZE.fullmatch(size), f"{node.text!r}: expected a font-size, got {size!r}"
        drawn.add(float(size))
    assert len(drawn) <= MAX_SIZES, f"{len(drawn)} sizes drawn, at most {MAX_SIZES}: {sorted(drawn)}"


def read_scale(root):
    """The size of each role, and the family each role's text must carry (None: the root's, written nowhere else)."""
    header = root[0] if len(root) else None
    assert header is not None and header.tag is ET.Comment, "the SVG must open with its typography scale"
    lines = [line.strip() for line in header.text.strip().splitlines()]
    assert lines[0] == "Typography (SVG units)", "missing typography scale"
    family = root.get("font-family")
    assert lines[1:2] == [f"family = {family}"], "declared and rendered font families differ"
    keyed = {}
    rest = lines[2:]
    while rest and KEYED.fullmatch(rest[0]):
        key, stack = KEYED.fullmatch(rest.pop(0)).groups()
        assert FAMILY.fullmatch(stack), f"invalid family stack for {key}: {stack!r}"
        assert key not in keyed and stack not in keyed.values() and stack != family, f"repeated family: {key}"
        keyed[key] = stack
    assert len(keyed) <= MAX_KEYED_FAMILIES, f"the scale declares more than {MAX_KEYED_FAMILIES} families beside the root's"
    sizes, families = {}, {}
    for line in rest:
        entry = ENTRY.fullmatch(line)
        assert entry, f"invalid typography declaration: {line}"
        role, size, key = entry.groups()
        assert role not in sizes, f"repeated typography role: {role}"
        assert key is None or key in keyed, f"{role} names the family {key}, which the scale does not declare"
        sizes[role] = size
        families[role] = None if key is None else keyed[key]
    assert set(ROLES) <= sizes.keys() <= set(ROLES + OPTIONAL_ROLES), (
        f"expected {', '.join(ROLES)}, and {', '.join(OPTIONAL_ROLES)} at most beside them, got {sorted(sizes)}"
    )
    assert len(set(sizes.values())) <= MAX_SIZES, f"the scale declares more than {MAX_SIZES} sizes"
    assert set(families.values()) - {None} == set(keyed.values()), "a declared family no role draws"
    return sizes, families


class _Tree(ET.TreeBuilder):
    """The same static reading as architecture-loop.py: no document type, no processing instruction."""

    def __init__(self):
        super().__init__(insert_comments=True)

    def pi(self, target, text):
        raise AssertionError("processing instructions are not part of the diagram")

    def doctype(self, name, pubid, system):
        raise AssertionError("document types are not part of the diagram")


if __name__ == "__main__":
    assert len(sys.argv) == 2, "usage: architecture_typography.py DIAGRAM.svg"
    try:
        check_typography(ET.parse(sys.argv[1], parser=ET.XMLParser(target=_Tree())).getroot())
    except AssertionError as failure:
        print(f"{sys.argv[1]}: {failure}", file=sys.stderr)
        sys.exit(1)
