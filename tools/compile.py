"""Turns ui/screen.html into web/screen.js: the screen as plain data, so the app needs no eval and no framework.

In screen.html, {{ name }} is a value, <sc-if value="{{ x }}"> shows its content when x is true, and
<sc-for list="{{ xs }}" as="x"> repeats it. web/dom.js draws the result.
"""
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VOID = {"br", "input", "img", "hr", "link", "meta"}
CAMEL = {n.lower(): n for n in ["viewBox", "contentEditable", "onBlur", "onChange", "onClick", "onDoubleClick", "onFocus", "onKeyDown", "onKeyUp",
         "onMouseDown", "onMouseEnter", "onMouseLeave", "onMouseUp", "onPointerDown", "onPointerLeave", "onPointerMove", "onPointerUp", "onSubmit", "onWheel", "onPaste",
         "onDragOver", "onDrop", "onScroll", "onInput", "onContextMenu"]}
HOLE = re.compile(r"\{\{\s*([\w.]+)\s*\}\}")


def parts(text):
    """'a {{ b }} c' -> ['a ', ['b'], ' c'], a lone hole -> ['b'] as a path, plain text -> itself."""
    found = HOLE.split(text)
    if len(found) == 1:
        return text
    if len(found) == 3 and not found[0] and not found[2]:
        return {"v": found[1].split(".")}
    return {"p": [{"v": f.split(".")} if i % 2 else f for i, f in enumerate(found) if i % 2 or f]}


class Reader(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = []
        self.stack = [("root", self.root)]

    def handle_starttag(self, tag, attrs, closed=False):
        a = {CAMEL.get(k, k): v if v is not None else "" for k, v in attrs}
        kids = []
        if tag == "sc-if":
            node = {"i": parts(a["value"])["v"], "k": kids}
        elif tag == "sc-for":
            node = {"f": parts(a["list"])["v"], "a": a["as"], "k": kids}
        else:
            node = {"t": tag, "k": kids}
            fixed = {k: parts(v) for k, v in a.items() if k != "suppresscontenteditablewarning"}
            if fixed:
                node["a"] = fixed
        self.stack[-1][1].append(node)
        if tag not in VOID and not closed:
            self.stack.append((tag, kids))

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs, closed=True)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        open_tag, _ = self.stack.pop()
        if open_tag != tag:
            sys.exit(f"screen.html, line {self.getpos()[0]}: </{tag}> closes <{open_tag}>")

    def handle_data(self, data):
        if not data.strip():
            if "\n" in data or not data:
                return
            data = " "
        self.stack[-1][1].append(parts(re.sub(r"\s+", " ", data)))


def build():
    reader = Reader()
    reader.feed((ROOT / "ui/screen.html").read_text("utf-8"))
    reader.close()
    if len(reader.stack) != 1:
        sys.exit(f"screen.html: <{reader.stack[-1][0]}> is never closed")
    data = json.dumps(reader.root, ensure_ascii=False, separators=(",", ":"))
    (ROOT / "web/screen.js").write_text(f"// Made from ui/screen.html by tools/compile.py. Change that file, not this one.\nexport default {data};\n", "utf-8")


if __name__ == "__main__":
    build()
