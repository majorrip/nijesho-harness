//! Word and Excel files: reading them as text, and making them from Markdown and CSV.
use std::fmt::Write as _;
use std::io::{Cursor, Read, Write as _};
use std::sync::LazyLock;

use calamine::{Data, DataType, Reader, open_workbook_auto_from_rs};
use regex::Regex;
use rust_xlsxwriter::{Format, FormatAlign, Formula, Workbook};

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DAMAGED: &str = "This file could not be opened. It may be damaged or password protected.";

pub fn xlsx_text(data: &[u8]) -> Result<String, String> {
    let mut book = open_workbook_auto_from_rs(Cursor::new(data)).map_err(|_| DAMAGED)?;
    let mut out = Vec::new();
    for name in book.sheet_names() {
        let Ok(sheet) = book.worksheet_range(&name) else { continue };
        out.push(format!("--- sheet {name} ---"));
        let formulas = book.worksheet_formula(&name).unwrap_or_default();
        let (top, left) = sheet.start().unwrap_or_default();
        for (r, row) in sheet.rows().enumerate().filter(|(_, r)| r.iter().any(|c| !c.is_empty())) {
            // A formula that no program has worked out yet is shown as the formula.
            let row = row.iter().enumerate().map(|(c, d)| match cell(d) {
                s if s.is_empty() => formulas.get_value((top + r as u32, left + c as u32)).filter(|f| !f.is_empty()).map(|f| format!("={f}")).unwrap_or_default(),
                s => s,
            }).collect::<Vec<_>>().join(" | ");
            out.push(row);
        }
    }
    Ok(out.join("\n"))
}

/// The rows of the first sheet that has any, with the first filled row as the names of the columns.
pub fn xlsx_rows(data: &[u8]) -> Result<Vec<Vec<(String, String)>>, String> {
    let mut book = open_workbook_auto_from_rs(Cursor::new(data)).map_err(|_| DAMAGED)?;
    for name in book.sheet_names() {
        let Ok(sheet) = book.worksheet_range(&name) else { continue };
        let mut rows = sheet.rows().filter(|r| r.iter().filter(|c| !c.is_empty()).count() > usize::from(sheet.width() > 1)); // a title above the table is no row
        let Some(head) = rows.next() else { continue };
        let head: Vec<String> = head.iter().enumerate().map(|(i, c)| Some(cell(c)).filter(|c| !c.is_empty()).unwrap_or_else(|| format!("Column {}", i + 1))).collect();
        return Ok(rows.map(|r| head.iter().zip(r).map(|(h, c)| (h.clone(), cell(c))).collect()).collect());
    }
    Ok(vec![])
}

fn cell(c: &Data) -> String {
    if let Data::DateTime(d) = c
        && d.is_datetime()
        && let Some(t) = c.as_datetime()
    {
        return t.to_string().trim_end_matches(" 00:00:00").to_string();
    }
    match c {
        Data::Empty => String::new(),
        Data::String(s) => s.trim().to_string(),
        other => other.to_string(),
    }
}

pub fn docx_text(data: &[u8]) -> Result<String, String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(data)).map_err(|_| DAMAGED)?;
    let mut xml = String::new();
    zip.by_name("word/document.xml").map_err(|_| DAMAGED)?.take(200_000_000).read_to_string(&mut xml).map_err(|_| DAMAGED)?;
    let doc = roxmltree::Document::parse(&xml).map_err(|_| DAMAGED)?;
    let mut out = Vec::new();
    if let Some(body) = doc.descendants().find(|n| n.has_tag_name((W, "body"))) {
        blocks(body, &mut out);
    }
    Ok(out.join("\n"))
}

fn blocks(parent: roxmltree::Node, out: &mut Vec<String>) {
    for n in parent.children().filter(|n| n.is_element()) {
        match n.tag_name().name() {
            "p" => out.push(plain(n)),
            "tbl" => {
                for row in n.children().filter(|r| r.has_tag_name((W, "tr"))) {
                    let cells: Vec<_> = row.children().filter(|c| c.has_tag_name((W, "tc"))).map(|c| plain(c).trim().to_string()).collect();
                    out.push(cells.join(" | "));
                }
                out.push(String::new());
            }
            "sdt" | "sdtContent" | "ins" => blocks(n, out),
            _ => {}
        }
    }
}

fn plain(n: roxmltree::Node) -> String {
    let mut s = String::new();
    for x in n.descendants().filter(|x| x.tag_name().namespace() == Some(W)) {
        match x.tag_name().name() {
            "t" => s.push_str(x.text().unwrap_or("")),
            "tab" if x.parent().is_some_and(|p| p.has_tag_name((W, "r"))) => s.push('\t'),
            "br" => s.push('\n'),
            _ => {}
        }
    }
    s
}

/// The slides of a PowerPoint file in their order: the path of each part.
fn slide_paths<R: Read + std::io::Seek>(zip: &mut zip::ZipArchive<R>) -> Result<Vec<String>, String> {
    let mut part = |name: &str| -> Result<String, String> {
        let mut xml = String::new();
        zip.by_name(name).map_err(|_| DAMAGED)?.take(50_000_000).read_to_string(&mut xml).map_err(|_| DAMAGED)?;
        Ok(xml)
    };
    let (book, links) = (part("ppt/presentation.xml")?, part("ppt/_rels/presentation.xml.rels")?);
    let (book, links) = (roxmltree::Document::parse(&book).map_err(|_| DAMAGED)?, roxmltree::Document::parse(&links).map_err(|_| DAMAGED)?);
    let id = |n: roxmltree::Node| n.attribute(("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id")).map(str::to_string);
    Ok(book.descendants().filter(|n| n.tag_name().name() == "sldId").filter_map(id)
        .filter_map(|id| links.descendants().find(|r| r.attribute("Id") == Some(&id)).and_then(|r| r.attribute("Target")).map(|t| t.strip_prefix('/').map_or_else(|| format!("ppt/{t}"), Into::into))).collect())
}

pub fn pptx_text(data: &[u8]) -> Result<String, String> {
    const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
    let mut zip = zip::ZipArchive::new(Cursor::new(data)).map_err(|_| DAMAGED)?;
    let mut out = Vec::new();
    for (i, path) in slide_paths(&mut zip)?.iter().enumerate() {
        out.push(format!("--- slide {} ---", i + 1));
        let mut xml = String::new();
        let Ok(part) = zip.by_name(path) else { continue };
        part.take(50_000_000).read_to_string(&mut xml).map_err(|_| DAMAGED)?;
        let doc = roxmltree::Document::parse(&xml).map_err(|_| DAMAGED)?;
        for p in doc.descendants().filter(|n| n.has_tag_name((A, "p"))) {
            let line: String = p.descendants().filter(|n| n.has_tag_name((A, "t"))).filter_map(|n| n.text()).collect();
            if !line.trim().is_empty() {
                out.push(line);
            }
        }
    }
    Ok(out.join("\n"))
}

/// Slides from Markdown: each heading starts a slide, and the lines below it are its points.
pub fn make_pptx(markdown: &str) -> Result<Vec<u8>, String> {
    let mut slides: Vec<(String, Vec<(usize, String)>)> = Vec::new();
    for line in markdown.lines().filter(|l| !l.trim().is_empty() && l.trim() != "---") {
        let clean = |s: &str| s.trim().replace("**", "").replace('`', "");
        if let Some(t) = line.strip_prefix('#') {
            slides.push((clean(t.trim_start_matches('#')), vec![]));
        } else {
            let deep = (line.len() - line.trim_start().len()) / 2;
            let t = line.trim();
            let t = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).or_else(|| t.strip_prefix("• ")).unwrap_or(t);
            if slides.is_empty() {
                slides.push((String::new(), vec![]));
            }
            if let Some(last) = slides.last_mut() {
                last.1.push((deep.min(4), clean(t)));
            }
        }
    }
    if slides.is_empty() {
        return Err("Write the slides as Markdown: a heading for each slide, and its points below it.".into());
    }
    let base = include_bytes!("../../web/office/blank.pptx");
    let mut old = zip::ZipArchive::new(Cursor::new(&base[..])).map_err(|_| DAMAGED)?;
    // The first layout is for the opening slide, the second for a title with points.
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opt = zip::write::SimpleFileOptions::default();
    let fail = |_| "The slides could not be made.".to_string();
    for i in 0..old.len() {
        let mut f = old.by_index(i).map_err(|_| DAMAGED)?;
        let name = f.name().map_err(|_| DAMAGED)?.to_string();
        let mut data = Vec::new();
        f.read_to_end(&mut data).map_err(|_| DAMAGED)?;
        let mut add = |mark: &str, more: String| data = String::from_utf8_lossy(&data).replacen(mark, &format!("{more}{mark}"), 1).into_bytes();
        match name.as_str() {
            "[Content_Types].xml" => add("</Types>", (1..=slides.len()).map(|n| format!(r#"<Override PartName="/ppt/slides/slide{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>"#)).collect()),
            "ppt/_rels/presentation.xml.rels" => add("</Relationships>", (1..=slides.len()).map(|n| format!(r#"<Relationship Id="rIdS{n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide{n}.xml"/>"#)).collect()),
            "ppt/presentation.xml" => data = String::from_utf8_lossy(&data).replacen("<p:sldIdLst/>", &format!("<p:sldIdLst>{}</p:sldIdLst>", (1..=slides.len()).map(|n| format!(r#"<p:sldId id="{}" r:id="rIdS{n}"/>"#, 255 + n)).collect::<String>()), 1).into_bytes(),
            _ => {}
        }
        out.start_file(name, opt).map_err(fail)?;
        out.write_all(&data).map_err(|_| "The slides could not be made.")?;
    }
    for (i, (title, points)) in slides.iter().enumerate() {
        let n = i + 1;
        let first = i == 0 && points.len() < 3;
        let para = |deep: usize, t: &str| format!(r#"<a:p>{}<a:r><a:rPr lang="{}"/><a:t>{}</a:t></a:r></a:p>"#, if deep > 0 { format!(r#"<a:pPr lvl="{deep}"/>"#) } else { String::new() }, if t.chars().any(|c| ('\u{980}'..='\u{9ff}').contains(&c)) { "bn-BD" } else { "en-GB" }, escape(t));
        let shape = |id: usize, name: &str, ph: &str, body: String| format!(r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph {ph}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>{}</p:txBody></p:sp>"#, if body.is_empty() { "<a:p/>".into() } else { body });
        let xml = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{}{}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#,
            shape(2, "Title", if first { r#"type="ctrTitle""# } else { r#"type="title""# }, para(0, title)),
            shape(3, "Text", if first { r#"type="subTitle" idx="1""# } else { r#"idx="1""# }, points.iter().map(|(d, t)| para(*d, t)).collect()));
        out.start_file(format!("ppt/slides/slide{n}.xml"), opt).map_err(fail)?;
        out.write_all(xml.as_bytes()).map_err(|_| "The slides could not be made.")?;
        out.start_file(format!("ppt/slides/_rels/slide{n}.xml.rels"), opt).map_err(fail)?;
        write!(out, r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout{}.xml"/></Relationships>"#, if first { 1 } else { 2 }).map_err(|_| "The slides could not be made.")?;
    }
    Ok(out.finish().map_err(fail)?.into_inner())
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\t' => out.push('\t'),
            c if (c as u32) < 32 || matches!(c, '\u{fffe}' | '\u{ffff}') => {} // not allowed in XML
            c => out.push(c),
        }
    }
    out
}

fn runs(text: &str, bold: bool) -> String {
    static BOLD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\*\*(.+?)\*\*").unwrap());
    static CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"`([^`]+)`").unwrap());
    let mut out = String::new();
    let mut run = |part: &str, b: bool| {
        if !part.is_empty() {
            let mark = if b { "<w:b/><w:bCs/>" } else { "" };
            let _ = write!(out, r#"<w:r><w:rPr>{mark}</w:rPr><w:t xml:space="preserve">{}</w:t></w:r>"#, escape(&CODE.replace_all(part, "$1")));
        }
    };
    let mut at = 0;
    for m in BOLD.captures_iter(text) {
        let all = m.get(0).unwrap();
        run(&text[at..all.start()], bold);
        run(&m[1], true);
        at = all.end();
    }
    run(&text[at..], bold);
    out
}

fn para(text: &str, style: &str, bold: bool) -> String {
    let s = if style.is_empty() { String::new() } else { format!(r#"<w:pPr><w:pStyle w:val="{style}"/></w:pPr>"#) };
    format!("<w:p>{s}{}</w:p>", runs(text, bold))
}

fn table(rows: &[Vec<String>]) -> String {
    let n = rows.iter().map(Vec::len).max().unwrap_or(1).max(1);
    let width = 9000 / n;
    let edges: String = ["top", "left", "bottom", "right", "insideH", "insideV"].iter().map(|e| format!(r#"<w:{e} w:val="single" w:sz="4" w:color="999999"/>"#)).collect();
    let mut out = format!(r#"<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>{edges}</w:tblBorders></w:tblPr><w:tblGrid>{}</w:tblGrid>"#,
        format!(r#"<w:gridCol w:w="{width}"/>"#).repeat(n));
    // A column with only numbers under its heading stands at the right.
    let number = |t: &str| t.chars().any(|c| c.is_numeric()) && t.chars().all(|c| c.is_numeric() || " .,%-+()৳$€£".contains(c));
    let right: Vec<bool> = (0..n).map(|k| {
        let mut below = rows.iter().skip(1).filter_map(|r| r.get(k)).map(|t| t.trim_matches('*')).filter(|t| !t.is_empty()).peekable();
        below.peek().is_some() && below.all(number)
    }).collect();
    for (i, row) in rows.iter().enumerate() {
        out.push_str("<w:tr>");
        for k in 0..n {
            let text = row.get(k).map_or("", String::as_str);
            let _ = write!(out, r#"<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/></w:tcPr>{}</w:tc>"#, if right[k] { para(text, "", i == 0).replacen("<w:p>", r#"<w:p><w:pPr><w:jc w:val="right"/></w:pPr>"#, 1) } else { para(text, "", i == 0) });
        }
        out.push_str("</w:tr>");
    }
    out + "</w:tbl>" + &para("", "", false)
}

pub fn make_docx(markdown: &str) -> Result<Vec<u8>, String> {
    static HEAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(#{1,6})\s+(.*)").unwrap());
    static BULLET: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[-*]\s+(.*)").unwrap());
    static NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d+[.)]\s+").unwrap());
    static RULE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[-*_]{3,}$").unwrap());
    static DIVIDER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[|\s:-]+$").unwrap());
    let (mut body, mut rows) = (String::new(), Vec::<Vec<String>>::new());
    for line in markdown.lines().chain([""]) {
        let s = line.trim();
        if s.len() > 1 && s.starts_with('|') && s.ends_with('|') {
            if !DIVIDER.is_match(s) {
                rows.push(s[1..s.len() - 1].split('|').map(|c| c.trim().to_string()).collect());
            }
            continue;
        }
        if !rows.is_empty() {
            body.push_str(&table(&rows));
            rows.clear();
        }
        if let Some(m) = HEAD.captures(s) {
            body.push_str(&para(&m[2].replace("**", ""), &format!("Heading{}", m[1].len().min(3)), false));
        } else if RULE.is_match(s) || s.is_empty() {
        } else if let Some(m) = BULLET.captures(s) {
            body.push_str(&para(&format!("•  {}", &m[1]), "List", false));
        } else {
            body.push_str(&para(s, if NUMBER.is_match(s) { "List" } else { "" }, false));
        }
    }
    let style = |id: &str, name: &str, ppr: String, rpr: String| {
        format!(r#"<w:style w:type="paragraph" w:styleId="{id}"><w:name w:val="{name}"/><w:basedOn w:val="Normal"/><w:pPr>{ppr}</w:pPr><w:rPr>{rpr}</w:rPr></w:style>"#)
    };
    let headings: String = [(1, 240, 34), (2, 200, 28), (3, 160, 24)].iter().map(|(i, before, size)| {
        style(&format!("Heading{i}"), &format!("heading {i}"),
            format!(r#"<w:keepNext/><w:spacing w:before="{before}" w:after="80"/><w:outlineLvl w:val="{}"/>"#, i - 1),
            format!(r#"<w:b/><w:bCs/><w:sz w:val="{size}"/><w:szCs w:val="{size}"/>"#))
    }).collect();
    let styles = format!(r#"<w:styles xmlns:w="{W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Nirmala UI"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>{headings}{}</w:styles>"#,
        style("List", "List", r#"<w:ind w:left="360" w:hanging="260"/>"#.into(), String::new()));
    const HEADER: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
    const TYPE: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml";
    const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const PKG: &str = "http://schemas.openxmlformats.org/package/2006";
    let parts = [
        ("[Content_Types].xml", format!(r#"<Types xmlns="{PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="{TYPE}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="{TYPE}.styles+xml"/></Types>"#)),
        ("_rels/.rels", format!(r#"<Relationships xmlns="{PKG}/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="word/document.xml"/></Relationships>"#)),
        ("word/_rels/document.xml.rels", format!(r#"<Relationships xmlns="{PKG}/relationships"><Relationship Id="rId1" Type="{REL}/styles" Target="styles.xml"/></Relationships>"#)),
        ("word/styles.xml", styles),
        ("word/document.xml", format!(r#"<w:document xmlns:w="{W}"><w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1300" w:bottom="1300" w:left="1300"/></w:sectPr></w:body></w:document>"#)),
    ];
    let fail = |_| "The Word file could not be made.".to_string();
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, xml) in parts {
        zip.start_file(name, zip::write::SimpleFileOptions::default()).map_err(|e| fail(e.to_string()))?;
        zip.write_all(format!("{HEADER}{xml}").as_bytes()).map_err(|e| fail(e.to_string()))?;
    }
    Ok(zip.finish().map_err(|e| fail(e.to_string()))?.into_inner())
}

/// A formula made of cells, numbers and harmless functions. All others stay text, because CSV can hold what a stranger
/// wrote, and a formula can send data out (WEBSERVICE, HYPERLINK, another file).
fn sum(value: &str) -> bool {
    static PARTS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"^=(?:"[^"]*"|[A-Z]+\(|\$?[A-Z]{1,3}\$?[0-9]{1,7}|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|TRUE|FALSE|[0-9.]+|[-+*/^%&=<>:,() ])+$"#).unwrap());
    static CALL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""[^"]*"|([A-Z]+)\("#).unwrap());
    const SAFE: [&str; 27] = ["SUM", "SUMIF", "SUMIFS", "SUMPRODUCT", "AVERAGE", "AVERAGEIF", "MEDIAN", "COUNT", "COUNTA", "COUNTBLANK", "COUNTIF", "COUNTIFS", "MIN", "MAX", "IF", "IFERROR", "AND", "OR", "NOT",
        "ROUND", "ROUNDUP", "ROUNDDOWN", "ABS", "INT", "MOD", "PRODUCT", "RANK"];
    PARTS.is_match(value) && CALL.captures_iter(value).filter_map(|c| c.get(1)).all(|f| SAFE.contains(&f.as_str()))
}

/// One sheet from CSV text, with a bold heading row and real numbers. Only plain sums become formulas (see `sum`).
pub fn make_xlsx(text: &str) -> Result<Vec<u8>, String> {
    // A leading zero is kept as text, because it is usually a phone number or a code.
    static NUMBER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^-?(0|[1-9][0-9]{0,14})([.][0-9]+)?$").unwrap());
    let mut book = Workbook::new();
    let sheet = book.add_worksheet();
    let mut widths: Vec<usize> = Vec::new();
    let mut rows = Vec::new();
    for record in csv::ReaderBuilder::new().has_headers(false).flexible(true).from_reader(text.trim().as_bytes()).records() {
        let record = record.map_err(|_| "The content is not valid CSV.")?;
        for (i, c) in record.iter().enumerate() {
            if i == widths.len() {
                widths.push(0);
            }
            widths[i] = widths[i].max(c.trim().chars().count());
        }
        rows.push(record);
    }
    let bad = |e: rust_xlsxwriter::XlsxError| format!("The Excel file could not be made: {e}");
    for (r, record) in rows.iter().enumerate() {
        for (c, value) in record.iter().enumerate() {
            let mut format = Format::new().set_align(FormatAlign::Top);
            if r == 0 {
                format = format.set_bold();
            }
            if widths[c] > 57 {
                format = format.set_text_wrap();
            }
            let (value, r, c) = (value.trim(), r as u32, c as u16);
            match value.parse::<f64>() {
                Ok(n) if NUMBER.is_match(value) => sheet.write_number_with_format(r, c, n, &format),
                _ if sum(value) => sheet.write_formula_with_format(r, c, Formula::new(value).set_result(" "), &format),
                _ => sheet.write_string_with_format(r, c, value, &format),
            }.map_err(bad)?;
        }
    }
    for (c, w) in widths.iter().enumerate() {
        sheet.set_column_width(c as u16, (w + 3).min(60) as f64).map_err(bad)?;
    }
    sheet.set_freeze_panes(1, 0).map_err(bad)?;
    book.save_to_buffer().map_err(bad)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slides_can_be_made_and_read_again() {
        let data = make_pptx("# মাসের রিপোর্ট\nJanuary\n\n## Sales\n- Up **12%**\n  - Dhaka < Khulna\n- Costs").unwrap();
        assert_eq!(pptx_text(&data).unwrap(), "--- slide 1 ---\nমাসের রিপোর্ট\nJanuary\n--- slide 2 ---\nSales\nUp 12%\nDhaka < Khulna\nCosts");
        if let Ok(p) = std::env::var("NIJESHO_KEEP") { std::fs::write(p, data).unwrap(); }
        assert!(pptx_text(b"no").is_err() && make_pptx("\n").is_err());
    }

    #[test]
    fn word_round_trip() {
        let text = docx_text(&make_docx("# রিপোর্ট\n\n| শাখা | মোট |\n|---|---|\n| ঢাকা | 519,620 |\n\n- **মোট** <ঠিক> & ভালো").unwrap()).unwrap();
        assert!(text.contains("রিপোর্ট") && text.contains("ঢাকা | 519,620") && text.contains("•  মোট <ঠিক> & ভালো"), "{text}");
    }

    #[test]
    fn excel_round_trip() {
        let data = make_xlsx("নাম,ফোন,টাকা\n\"রহিম, করিম\",01711,1250.5\nx,=1+1,7\ny,\"=SUM(C2:C3)\",=WEBSERVICE(A1)").unwrap();
        let formulas = open_workbook_auto_from_rs(Cursor::new(&data[..])).unwrap().worksheet_formula("Sheet1").unwrap();
        assert_eq!(formulas.cells().filter(|c| !c.2.is_empty()).map(|c| c.2.as_str()).collect::<Vec<_>>(), ["1+1", "SUM(C2:C3)"]);
        for bad in ["=HYPERLINK(\"http://x\",A1)", "=cmd|'/c calc'!A1", "='[x.xlsx]S'!A1", "=Sheet2!A1", "=INDIRECT(A1)"] {
            assert!(!sum(bad), "{bad}");
        }
        assert_eq!(xlsx_text(&data).unwrap(), "--- sheet Sheet1 ---\nনাম | ফোন | টাকা\nরহিম, করিম | 01711 | 1250.5\nx | =1+1 | 7\ny | =SUM(C2:C3) | =WEBSERVICE(A1)");
    }

    #[test]
    fn reads_the_sample_workbook() {
        assert!(xlsx_text(include_bytes!("../../tests/files/invoices.xlsx")).unwrap().contains("NT-1041 | Karim Traders | 2026-10-28 | 2026-11-27 | 86250 | No"));
    }

    #[test]
    fn damaged_files_are_reported() {
        assert!(xlsx_text(b"nonsense").is_err() && docx_text(b"nonsense").is_err());
    }
}
