"""Runs inside the browser's Python: file conversion, and the sandboxed run of the model's code."""
import contextlib
import io
import os
import re
import shutil
import sys
import traceback
import zipfile
from xml.sax.saxutils import escape

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
ROOT = "/work"


def to_text(path, data):
    kind = path.rsplit(".", 1)[-1].lower()
    if kind == "xlsx":
        import openpyxl
        book = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
        out = []
        for sheet in book:
            out.append(f"--- sheet {sheet.title} ---")
            for row in sheet.iter_rows(values_only=True):
                if any(c is not None for c in row):
                    out.append(" | ".join("" if c is None else str(c) for c in row))
        return "\n".join(out)
    from xml.etree import ElementTree
    body = ElementTree.fromstring(zipfile.ZipFile(io.BytesIO(data)).read("word/document.xml"))[0]
    text = lambda n: "".join(t.text or "" if t.tag.endswith("}t") else "\t" for t in n.iter() if t.tag in (f"{{{W}}}t", f"{{{W}}}tab"))
    out = []
    for block in body:
        if block.tag == f"{{{W}}}tbl":
            out += [" | ".join(text(c).strip() for c in row.findall(f"{{{W}}}tc")) for row in block.findall(f"{{{W}}}tr")] + [""]
        elif block.tag == f"{{{W}}}p":
            out.append(text(block))
    return "\n".join(out)


def _runs(text, bold=False):
    out = []
    for i, part in enumerate(re.split(r"\*\*(.+?)\*\*", text)):
        if part:
            b = "<w:b/><w:bCs/>" if bold or i % 2 else ""
            out.append(f'<w:r><w:rPr>{b}</w:rPr><w:t xml:space="preserve">{escape(re.sub(r"`([^`]+)`", r"\1", part))}</w:t></w:r>')
    return "".join(out)


def _p(text, style="", bold=False):
    s = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    return f"<w:p>{s}{_runs(text, bold)}</w:p>"


def to_docx(markdown):
    body, rows = [], []

    def flush():
        if not rows:
            return
        n = max(map(len, rows))
        edge = "".join(f'<w:{e} w:val="single" w:sz="4" w:color="999999"/>' for e in ("top", "left", "bottom", "right", "insideH", "insideV"))
        cells = lambda r, b: "".join(f'<w:tc><w:tcPr><w:tcW w:w="{9000 // n}" w:type="dxa"/></w:tcPr>{_p(c, bold=b)}</w:tc>' for c in r + [""] * (n - len(r)))
        body.append(f'<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>{edge}</w:tblBorders></w:tblPr><w:tblGrid>{f"<w:gridCol w:w={chr(34)}{9000 // n}{chr(34)}/>" * n}</w:tblGrid>'
                    + "".join(f"<w:tr>{cells(r, i == 0)}</w:tr>" for i, r in enumerate(rows)) + "</w:tbl>" + _p(""))
        rows.clear()

    for line in markdown.splitlines():
        s = line.strip()
        if s.startswith("|") and s.endswith("|"):
            if not re.fullmatch(r"[|\s:-]+", s):
                rows.append([c.strip() for c in s.strip("|").split("|")])
            continue
        flush()
        if m := re.match(r"(#{1,3})\s+(.*)", s):
            body.append(_p(m[2].replace("**", ""), f"Heading{len(m[1])}"))
        elif m := re.match(r"[-*]\s+(.*)", s):
            body.append(_p("•  " + m[1], "List"))
        elif m := re.match(r"\d+[.)]\s+", s):
            body.append(_p(s, "List"))
        elif s and not re.fullmatch(r"[-*_]{3,}", s):
            body.append(_p(s))
    flush()
    font = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Nirmala UI"/>'
    style = lambda i, name, ppr, rpr: f'<w:style w:type="paragraph" w:styleId="{i}"><w:name w:val="{name}"/><w:basedOn w:val="Normal"/><w:pPr>{ppr}</w:pPr><w:rPr>{rpr}</w:rPr></w:style>'
    styles = (f'<w:styles xmlns:w="{W}"><w:docDefaults><w:rPrDefault><w:rPr>{font}<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>'
              '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
              + "".join(style(f"Heading{i}", f"heading {i}", f'<w:keepNext/><w:spacing w:before="{b}" w:after="80"/><w:outlineLvl w:val="{i - 1}"/>', f'<w:b/><w:bCs/><w:sz w:val="{z}"/><w:szCs w:val="{z}"/>')
                        for i, b, z in ((1, 240, 34), (2, 200, 28), (3, 160, 24)))
              + style("List", "List", '<w:ind w:left="360" w:hanging="260"/>', "") + "</w:styles>")
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    ct, rel = "application/vnd.openxmlformats-officedocument.wordprocessingml", "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    pkg = "http://schemas.openxmlformats.org/package/2006"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", f'{head}<Types xmlns="{pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   f'<Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="{ct}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="{ct}.styles+xml"/></Types>')
        z.writestr("_rels/.rels", f'{head}<Relationships xmlns="{pkg}/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/_rels/document.xml.rels", f'{head}<Relationships xmlns="{pkg}/relationships"><Relationship Id="rId1" Type="{rel}/styles" Target="styles.xml"/></Relationships>')
        z.writestr("word/styles.xml", head + styles)
        z.writestr("word/document.xml", f'{head}<w:document xmlns:w="{W}"><w:body>{"".join(body)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300"/></w:sectPr></w:body></w:document>')
    return buf.getvalue()


def _number(text):
    # A leading zero is kept as text, because it is usually a phone number or a code.
    if re.fullmatch(r"-?(0|[1-9][0-9]{0,14})", text, re.ASCII):
        return int(text)
    return float(text) if re.fullmatch(r"-?(0|[1-9][0-9]{0,14})[.][0-9]+", text, re.ASCII) else text


def to_xlsx(text):
    """One sheet from CSV text, with a bold heading row and real numbers."""
    import csv
    import openpyxl
    from openpyxl.styles import Alignment, Font
    book = openpyxl.Workbook()
    sheet = book.active
    for row in csv.reader(io.StringIO(text.strip())):
        sheet.append([_number(c.strip()) for c in row])
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for column in sheet.columns:
        width = max(len(str(c.value or "")) for c in column)
        sheet.column_dimensions[column[0].column_letter].width = min(60, width + 3)
        for c in column:
            c.alignment = Alignment(wrap_text=width > 57, vertical="top")
            if c.data_type == "f":  # text from a model never becomes a live formula
                c.data_type = "s"
    sheet.freeze_panes = "A2"
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def _snapshot():
    out = {}
    for folder, dirs, names in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d != "__pycache__" and not d.startswith(".")]
        for n in names:
            p = os.path.join(folder, n)
            with open(p, "rb") as f:
                out[os.path.relpath(p, ROOT)] = f.read()
    return out


def run(code, files, name="script.py"):
    """Run code with the files in the current folder. Returns (output, ok, changed files)."""
    os.chdir("/")  # the folder cannot be removed while it is the current one
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(ROOT, exist_ok=True)
    for path, data in files.items():
        full = os.path.join(ROOT, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "wb") as f:
            f.write(data)
    os.chdir(ROOT)
    before = _snapshot()
    for key, mod in list(sys.modules.items()):  # so that edited files are imported again
        if (getattr(mod, "__file__", None) or "").startswith(ROOT):
            del sys.modules[key]
    sys.path[:] = [ROOT] + [p for p in sys.path if p and not p.startswith(ROOT)] + sorted({os.path.join(ROOT, os.path.dirname(p)) for p in files if p.endswith(".py") and "/" in p})
    sys.dont_write_bytecode = True
    out, ok = io.StringIO(), True
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            exec(compile(code, name, "exec"), {"__name__": "__main__", "__file__": os.path.join(ROOT, name)})
        except SystemExit as e:
            ok = e.code in (None, 0, False)
        except ModuleNotFoundError as e:
            ok = False
            print(f"{e}. Only the standard library and openpyxl are available. Use csv for CSV files.")
        except BaseException as e:
            ok = False
            tb = e.__traceback__.tb_next
            print("".join(traceback.format_exception(type(e), e, tb)).strip())
    after = _snapshot()
    return out.getvalue(), ok, {p: d for p, d in after.items() if before.get(p) != d}


def convert(value):
    """JavaScript bytes, or a Map of path to bytes, as plain Python values."""
    if hasattr(value, "to_py"):
        value = value.to_py()
    if isinstance(value, dict):
        return {k: bytes(v) for k, v in value.items()}
    return bytes(value)
