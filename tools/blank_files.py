"""Makes the empty Word, Excel and PowerPoint files that a new document starts from (web/office/blank.*). Run by hand when their look should change."""
from pathlib import Path

import docx
import openpyxl
import pptx
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor
from pptx.util import Emu

OUT = Path(__file__).resolve().parent.parent / "web/office"
WINE = RGBColor(0x6E, 0x0F, 0x2C)


def fonts(rpr):
    f = rpr.get_or_add_rFonts()
    for k in list(f.attrib):
        del f.attrib[k]
    for k, v in {"ascii": "Calibri", "hAnsi": "Calibri", "eastAsia": "Calibri", "cs": "Nirmala UI"}.items():
        f.set(qn("w:" + k), v)


def word():
    d = docx.Document()
    s = d.sections[0]
    s.page_width, s.page_height = Mm(210), Mm(297)
    s.left_margin = s.right_margin = Mm(24)
    s.top_margin = s.bottom_margin = Mm(22)
    looks = {"Normal": (11, None), "Title": (26, WINE), "Heading 1": (18, WINE), "Heading 2": (14, WINE), "Heading 3": (12, WINE)}
    for name, (size, color) in looks.items():
        st = d.styles[name]
        fonts(st.element.get_or_add_rPr())
        st.font.size = Pt(size)
        if color is not None:
            st.font.color.rgb = color
            st.font.bold = name != "Title"
    d.settings.element.find(qn("w:zoom")).set(qn("w:percent"), "100")  # Word asks for it, python-docx leaves it out
    d.styles["Normal"].paragraph_format.space_after = Pt(8)
    d.styles["Normal"].paragraph_format.line_spacing = 1.15
    border = d.styles["Title"].element.pPr.find(qn("w:pBdr"))
    if border is not None:
        border.getparent().remove(border)
    d.core_properties.author = d.core_properties.comments = d.core_properties.title = ""
    d.save(OUT / "blank.docx")


def excel():
    w = openpyxl.Workbook()
    w.active.title = "Sheet1"
    w.properties.creator = ""
    w.save(OUT / "blank.xlsx")


def slides():
    p = pptx.Presentation()
    wide = Emu(12192000)
    ratio = wide / p.slide_width
    p.slide_width = wide
    size = p.part._element.sldSz
    size.attrib.pop("type", None)
    master = p.slide_master
    keep = {"Title Slide", "Title and Content", "Two Content", "Title Only", "Blank"}
    for lay in list(master.slide_layouts):
        if lay.name not in keep:
            master.slide_layouts.remove(lay)
    for page in [master, *master.slide_layouts]:
        for sh in page.placeholders:
            if sh._element.spPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}xfrm") is not None:
                left, width = sh.left, sh.width
                sh.left, sh.width = Emu(round(left * ratio)), Emu(round(width * ratio))
    theme = next(r.target_part for r in master.part.rels.values() if r.reltype.endswith("/theme"))
    xml = theme.blob.decode()
    import re
    for name, color in {"dk2": "4A0A1E", "lt2": "FDEEF1", "accent1": "6E0F2C", "accent2": "E2577B", "accent3": "2F6284", "accent4": "93651F", "accent5": "2D6A4F", "accent6": "6D4651"}.items():
        xml = re.sub(rf"(<a:{name}>).*?(</a:{name}>)", rf'\1<a:srgbClr val="{color}"/>\2', xml, flags=re.S)
    xml = re.sub(r'(<a:cs typeface=")[^"]*"', r'\1Nirmala UI"', xml)
    theme._blob = xml.encode()
    for level in master.slide_layouts[0]._element.iter("{http://schemas.openxmlformats.org/drawingml/2006/main}lvl1pPr"):
        level.set("algn", "l")
    # Titles stand on the left in the colour of the theme.
    M = master._element
    A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
    P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
    level = M.find(f"{P}txStyles/{P}titleStyle/{A}lvl1pPr")
    level.set("algn", "l")
    run = level.find(f"{A}defRPr")
    run.set("sz", "3600")
    run.set("b", "1")
    run.find(f"{A}solidFill/{A}schemeClr").set("val", "accent1")
    p.core_properties.author = p.core_properties.title = ""
    p.save(OUT / "blank.pptx")


word(), excel(), slides()
