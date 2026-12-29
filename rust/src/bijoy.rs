//! Old Bangla. Before Unicode, Bijoy fonts such as SutonnyMJ kept Bangla under the codes of Latin letters, in the order in
//! which the shapes stand on paper. This turns such text into normal Bangla, also inside Word files, which keep their look.
//! The table of letters comes from three MIT projects: bijoy2unicode (Md. Jehad), unicode2ascii (Md. Nimuzzaman) and
//! @codesigntheory/bnbijoy2unicode (Utsob Roy). The order of the letters is worked out here.
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::sync::LazyLock;

use regex::Regex;

const JOIN: char = '\u{9cd}'; // hasanta
const SEEN: char = '\u{e001}'; // a hasanta that was typed to be seen
const REPH: char = '\u{e002}';

/// Is this one of the fonts with the old codes? Names that end in OMJ are their Unicode sisters.
pub fn old_font(name: &str) -> bool {
    static OLD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)sutonny|bijoy|(^|[^a-z])[a-z]+mj([^a-z]|$)|boishakhi").unwrap());
    static NEW: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)omj|unicode").unwrap());
    OLD.is_match(name) && !NEW.is_match(name)
}

fn letters(c: char) -> &'static str {
    match c {
        'A' => "অ", 'B' => "ই", 'C' => "ঈ", 'D' => "উ", 'E' => "ঊ", 'F' => "ঋ", 'G' => "এ", 'H' => "ঐ", 'I' => "ও", 'J' => "ঔ", 'K' => "ক", 'L' => "খ", 'M' => "গ", 'N' => "ঘ",
        'O' => "ঙ", 'P' => "চ", 'Q' => "ছ", 'R' => "জ", 'S' => "ঝ", 'T' => "ঞ", 'U' => "ট", 'V' => "ঠ", 'W' => "ড", 'X' => "ঢ", 'Y' => "ণ", 'Z' => "ত", '_' => "থ", '`' => "দ",
        'a' => "ধ", 'b' => "ন", 'c' => "প", 'd' => "ফ", 'e' => "ব", 'f' => "ভ", 'g' => "ম", 'h' => "য", 'i' => "র", 'j' => "ল", 'k' => "শ", 'l' => "ষ", 'm' => "স", 'n' => "হ",
        'o' => "\u{9dc}", 'p' => "\u{9dd}", 'q' => "\u{9df}", 'r' => "ৎ", 's' => "ং", 't' => "ঃ", 'u' => "ঁ", 'v' => "া", 'w' => "ি", 'x' => "ী", 'y' => "ু", 'z' => "ু", '“' => "ু", '–' => "ু",
        'æ' => "ু", '~' => "ূ", 'ƒ' => "ূ", '‚' => "ূ", '„' => "ৃ", '…' => "ৃ", '†' => "ে", '‡' => "ে", 'ˆ' => "ৈ", '‰' => "ৈ", 'Š' => "ৗ", '¨' => "্য", 'ª' => "্র",
        '«' => "্র", 'Ö' => "্র", '^' => "্ব", 'Ÿ' => "্ব", '¡' => "্ব", '¦' => "্ব", '¬' => "্ল", '\u{ad}' => "্ল", '¥' => "্ম", '§' => "্ম", 'œ' => "্ন", 'è' => "্ন",
        '‹' => "্ক", 'Œ' => "্ক্র", '—' => "্ত", 'Í' => "্ত", '‘' => "্তু", '’' => "্থ", '¢' => "্ভ", '£' => "্ভ্র", 'ú' => "্প", '¿' => "্ত্র", '•' => "ঙ্", '”' => "চ্",
        '˜' => "দ্", '™' => "দ্", 'š' => "ন্", '›' => "ন্", '¤' => "ম্", '®' => "ষ্", '¯' => "স্", '°' => "ক্ক", '±' => "ক্ট", '´' => "ক্ম", 'µ' => "ক্র", '¶' => "ক্ষ",
        'ÿ' => "ক্ষ", '·' => "ক্স", '¸' => "গু", 'º' => "গ্দ", '»' => "গ্ধ", '¼' => "ঙ্ক", '½' => "ঙ্গ", '¾' => "জ্জ", 'À' => "জ্ঝ", 'Á' => "জ্ঞ", 'Â' => "ঞ্চ", 'Ã' => "ঞ্ছ",
        'Ä' => "ঞ্জ", 'Å' => "ঞ্ঝ", 'Æ' => "ট্ট", 'Ç' => "ড্ড", 'È' => "ণ্ট", 'É' => "ণ্ঠ", 'Ê' => "ণ্ড", 'Ë' => "ত্ত", 'Ì' => "ত্থ", 'Î' => "ত্র", 'Ï' => "দ্দ", '×' => "দ্ধ",
        'Ø' => "দ্ব", 'Ù' => "দ্ম", 'Ú' => "ন্ঠ", 'Û' => "ন্ড", 'Ü' => "ন্ধ", 'Ý' => "ন্স", 'Þ' => "প্ট", 'ß' => "প্ত", 'à' => "প্প", 'á' => "প্স", 'â' => "ব্জ", 'ã' => "ব্দ",
        'ä' => "ব্ধ", 'å' => "ভ্র", 'ç' => "ম্ফ", 'é' => "ল্ক", 'ê' => "ল্গ", 'ë' => "ল্ট", 'ì' => "ল্ড", 'í' => "ল্প", 'î' => "ল্ফ", 'ï' => "শু", 'ð' => "শ্চ", 'ñ' => "শ্ছ",
        'ò' => "ষ্ণ", 'ó' => "ষ্ট", 'ô' => "ষ্ঠ", 'õ' => "ষ্ফ", 'ö' => "স্খ", '÷' => "স্ট", 'ø' => "স্ন", 'ù' => "স্ফ", 'û' => "হু", 'ü' => "হৃ", 'ý' => "হ্ন", 'þ' => "হ্ম",
        'Ò' => "“", 'Ó' => "”", 'Ô' => "‘", 'Õ' => "’", 'Ð' => "-", 'Ñ' => "-",
        '²' => "ক্ষ্ণ", '³' => "ক্ত", '¹' => "জ্ঞ",
        _ => "",
    }
}

fn is_letter(c: char) -> bool {
    matches!(c, 'ক'..='হ' | '\u{9dc}' | '\u{9dd}' | '\u{9df}')
}

fn is_base(c: char) -> bool {
    is_letter(c) || matches!(c, 'অ'..='ঔ')
}

fn before(c: char) -> bool {
    matches!(c, 'ি' | 'ে' | 'ৈ')
}

fn after(c: char) -> bool {
    matches!(c, 'া' | 'ী' | 'ু' | 'ূ' | 'ৃ' | 'ৗ')
}

fn sign(c: char) -> bool {
    matches!(c, 'ঁ' | 'ং' | 'ঃ')
}

/// Codes that some programs wrote in place of the letters of Windows.
fn windows(c: char) -> char {
    const HIGH: [char; 32] = ['€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ'];
    match c as u32 {
        0x80..=0x9f => HIGH[c as usize - 0x80],
        n @ 0xf020..=0xf0ff => windows(char::from(n as u8)), // a symbol font
        _ => c,
    }
}

/// Text from the bytes of an old file without Unicode.
pub fn from_windows(data: &[u8]) -> String {
    data.iter().map(|b| windows(char::from(*b))).collect()
}

/// Bangla in the order in which it is spoken. Each piece knows the place of its first letter in the old text.
fn pieces(old: &str) -> Vec<(usize, String)> {
    let old: Vec<char> = old.chars().map(windows).collect();
    let mut t: Vec<(char, usize)> = Vec::with_capacity(old.len());
    let mut i = 0;
    while i < old.len() {
        let (c, next, last) = (old[i], old.get(i + 1), t.last().map(|x| x.0));
        let mut put = |s: &str| for x in s.chars() {
            // Half a letter and a tail each bring a hasanta. One is enough.
            if !(x == JOIN && t.last().is_some_and(|l| l.0 == JOIN)) { t.push((x, i)) }
        };
        match (c, next) {
            ('A', Some('v')) => { put("আ"); i += 1 }
            ('i', Some('¨')) => { put("র\u{200d}্য"); i += 1 }
            ('„', Some('„')) => { put("ৃ"); i += 1 }
            ('M' | 'c' | 'e' | 'j' | 'k' | '¤' | '¯' | '®', Some('ø')) => { put(letters(c)); put("্ল"); i += 1 }
            ('0'..='9', _) => put(&char::from_u32('০' as u32 + c as u32 - '0' as u32).unwrap_or(c).to_string()),
            ('&', _) => put(&SEEN.to_string()),
            ('©', _) => put(&REPH.to_string()),
            ('\\', _) => {}
            ('|', _) => put("।"),
            // These are real quotation marks and dashes when no letter stands before them.
            ('“' | '–' | '—' | '‘' | '’', _) if !last.is_some_and(|l| is_base(l) || l == JOIN || after(l)) => put(&c.to_string()),
            _ => match letters(c) { "" => put(&c.to_string()), s => put(s) },
        }
        i += 1;
    }
    let mut out: Vec<(usize, String)> = Vec::new();
    let mut i = 0;
    let at = |i: usize| t.get(i).map_or('\0', |x| x.0);
    while i < t.len() {
        let start = t[i].1;
        let (mut lead, mut signs) = (None, String::new());
        let mut k = i;
        if before(at(k)) {
            // The sign stands left of its letter on paper, and after it in the text.
            let mut z = k + 1;
            while sign(at(z)) { z += 1 }
            if is_letter(at(z)) {
                lead = Some(at(k));
                signs.extend(t[k + 1..z].iter().map(|x| x.0));
                k = z;
            }
        }
        if !is_base(at(k)) {
            let c = at(k);
            let prev = out.last().and_then(|p| p.1.chars().last()).unwrap_or(' ');
            let c = match c {
                SEEN => JOIN,
                'ঃ' if !('\u{985}'..='\u{9e3}').contains(&prev) => ':', // the key of the visarga was also used for a colon
                c => c,
            };
            if c != REPH { out.push((start, c.into())) } else { out.push((start, "র্".into())) }
            i += 1;
            continue;
        }
        let mut text = String::from(at(k));
        k += 1;
        let (mut reph, mut tail) = (false, String::new());
        loop {
            let c = at(k);
            if c == JOIN && is_letter(at(k + 1)) {
                text.push(JOIN);
                text.push(at(k + 1));
                k += 2;
            } else if c == '\u{200d}' {
                text.push(c);
                k += 1;
            } else if c == REPH && !reph {
                reph = true;
                k += 1;
            } else if after(c) && !tail.contains(c) {
                tail.push(c);
                k += 1;
            } else if sign(c) && !signs.contains(c) && !(c == 'ঃ' && at(k + 1).is_ascii_digit()) {
                signs.push(c);
                k += 1;
            } else if c == SEEN {
                text.push(JOIN);
                if is_letter(at(k + 1)) || before(at(k + 1)) { text.push('\u{200c}') }
                k += 1;
                break;
            } else {
                break;
            }
        }
        if let Some(l) = lead {
            match (l, tail.chars().next()) {
                ('ে', Some('া')) => tail.replace_range(..'া'.len_utf8(), "ো"),
                ('ে', Some('ৗ')) => tail.replace_range(..'ৗ'.len_utf8(), "ৌ"),
                _ => tail.insert(0, l),
            }
        }
        let first = if reph { "র্" } else { "" };
        // The moon dot comes before the other signs.
        let moon = if signs.contains('ঁ') { "ঁ" } else { "" };
        out.push((start, format!("{first}{text}{tail}{moon}{}", signs.replace('ঁ', ""))));
        i = k;
    }
    out
}

pub fn convert(old: &str) -> String {
    // A visarga between two digits is a colon, as in 10:30.
    pieces(old).into_iter().map(|p| p.1).collect()
}

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const FONT: &str = "Nirmala UI"; // comes with every Windows since version 8
/// Letters of the old fonts are small. This makes the new ones look as large.
const SMALLER: f64 = 0.86;
const ORDER: [&str; 40] = ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath", "rPrChange"];

#[derive(Clone, Default)]
struct Look {
    font: Option<String>,
    size: Option<f64>,
    bold: Option<bool>,
    italic: Option<bool>,
}

type Node<'a, 'b> = roxmltree::Node<'a, 'b>;

fn kid<'a, 'b>(n: Node<'a, 'b>, name: &str) -> Option<Node<'a, 'b>> {
    n.children().find(|c| c.has_tag_name((W, name)))
}

fn val<'a>(n: Node<'a, '_>) -> Option<&'a str> {
    n.attribute((W, "val"))
}

impl Look {
    fn of(props: Option<Node>) -> Look {
        let Some(p) = props else { return Look::default() };
        let on = |name| kid(p, name).map(|n| !matches!(val(n), Some("0" | "false" | "off")));
        let font = kid(p, "rFonts").and_then(|f| match f.attribute((W, "asciiTheme")) {
            Some(_) => Some(String::new()),
            None => f.attribute((W, "ascii")).or(f.attribute((W, "hAnsi"))).map(Into::into),
        });
        Look { font, size: kid(p, "sz").and_then(|n| val(n)?.parse().ok()), bold: on("b"), italic: on("i") }
    }

    fn over(self, under: &Look) -> Look {
        Look { font: self.font.or_else(|| under.font.clone()), size: self.size.or(under.size), bold: self.bold.or(under.bold), italic: self.italic.or(under.italic) }
    }
}

/// What each style looks like, with what it takes from the styles below it. The empty name is the document itself.
fn styles(xml: &str) -> HashMap<String, Look> {
    let mut out = HashMap::from([(String::new(), Look::default())]);
    let Ok(doc) = roxmltree::Document::parse(xml) else { return out };
    let root = doc.root_element();
    let base = Look::of(kid(root, "docDefaults").and_then(|d| kid(d, "rPrDefault")).and_then(|d| kid(d, "rPr")));
    let all: HashMap<&str, Node> = root.children().filter(|s| s.has_tag_name((W, "style"))).filter_map(|s| Some((s.attribute((W, "styleId"))?, s))).collect();
    for (id, s) in &all {
        let (mut look, mut now) = (Look::default(), Some(*s));
        for _ in 0..20 {
            let Some(s) = now else { break };
            look = look.over(&Look::of(kid(s, "rPr")));
            now = kid(s, "basedOn").and_then(val).and_then(|b| all.get(b).copied());
        }
        if s.attribute((W, "type")) == Some("paragraph") && matches!(s.attribute((W, "default")), Some("1" | "true")) {
            out.insert(String::new(), look.clone().over(&base));
        }
        out.insert(id.to_string(), look);
    }
    if out[""].font.is_none() && out[""].size.is_none() {
        out.insert(String::new(), base);
    }
    out
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// One part of a Word file. None: nothing in it is in an old font.
fn part(xml: &str, styles: &HashMap<String, Look>) -> Option<(String, usize)> {
    let doc = roxmltree::Document::parse(xml).ok()?;
    let mut edits: Vec<(std::ops::Range<usize>, String)> = Vec::new();
    let mut props_new: Vec<(std::ops::Range<usize>, String)> = Vec::new();
    let mut count = 0;
    let look = |id: Option<&str>| id.and_then(|i| styles.get(i)).cloned().unwrap_or_default();
    for p in doc.descendants().filter(|n| n.has_tag_name((W, "p"))) {
        let under = look(kid(p, "pPr").and_then(|x| kid(x, "pStyle")).and_then(val)).over(&styles[""]);
        // Text of the old font that belongs together, over the borders of runs.
        let mut group: Vec<(Node, String)> = Vec::new();
        let mut end = |group: &mut Vec<(Node, String)>| {
            if group.is_empty() { return }
            let all: String = group.iter().map(|g| g.1.as_str()).collect();
            let mut new = vec![String::new(); group.len()];
            let ends: Vec<usize> = group.iter().scan(0, |n, g| { *n += g.1.chars().count(); Some(*n) }).collect();
            for (at, text) in pieces(&all) {
                new[ends.iter().position(|e| at < *e).unwrap_or(group.len() - 1)] += &text;
            }
            for ((n, _), text) in group.drain(..).zip(new) {
                count += 1;
                edits.push((n.range(), format!(r#"<w:t xml:space="preserve">{}</w:t>"#, escape(&text))));
            }
        };
        for r in p.descendants().filter(|n| n.has_tag_name((W, "r")) && n.ancestors().find(|a| a.has_tag_name((W, "p"))) == Some(p)) {
            let props = kid(r, "rPr");
            let mine = Look::of(props).over(&look(props.and_then(|x| kid(x, "rStyle")).and_then(val))).over(&under);
            let symbols = r.children().any(|c| c.has_tag_name((W, "sym")) && c.attribute((W, "font")).is_some_and(old_font));
            let old = mine.font.as_deref().is_some_and(old_font);
            let mut any = false;
            for c in r.children().filter(|c| c.is_element()) {
                match c.tag_name().name() {
                    "rPr" => {}
                    "t" if old => { group.push((c, c.text().unwrap_or("").into())); any = true }
                    "sym" if old || c.attribute((W, "font")).is_some_and(old_font) => {
                        let ch = c.attribute((W, "char")).and_then(|x| char::from_u32(u32::from_str_radix(x, 16).ok()?)).unwrap_or(' ');
                        group.push((c, ch.into()));
                        any = true;
                    }
                    "lastRenderedPageBreak" | "delText" | "proofErr" => {}
                    _ => end(&mut group),
                }
            }
            if !any { continue }
            if !old && !symbols { continue }
            let size = |n: f64| ((n * SMALLER).round().max(8.0)) as i64;
            let mut kids: Vec<(&str, String)> = props.into_iter().flat_map(|x| x.children()).filter(|c| c.is_element() && !matches!(c.tag_name().name(), "rFonts" | "bCs" | "iCs" | "sz" | "szCs" | "cs" | "rtl"))
                .map(|c| (c.tag_name().name(), xml[c.range()].to_string())).collect();
            kids.push(("rFonts", format!(r#"<w:rFonts w:ascii="{FONT}" w:hAnsi="{FONT}" w:cs="{FONT}"/>"#)));
            let n = size(mine.size.unwrap_or(20.0));
            kids.push(("sz", format!(r#"<w:sz w:val="{n}"/>"#)));
            kids.push(("szCs", format!(r#"<w:szCs w:val="{n}"/>"#)));
            if mine.bold == Some(true) { kids.push(("bCs", "<w:bCs/>".into())) }
            if mine.italic == Some(true) { kids.push(("iCs", "<w:iCs/>".into())) }
            kids.sort_by_key(|k| ORDER.iter().position(|o| *o == k.0).unwrap_or(ORDER.len()));
            let new = format!("<w:rPr>{}</w:rPr>", kids.into_iter().map(|k| k.1).collect::<String>());
            match props {
                Some(x) => props_new.push((x.range(), new)),
                None => {
                    let first = r.first_child()?.range().start;
                    props_new.push((first..first, new));
                }
            }
        }
        end(&mut group);
    }
    edits.append(&mut props_new);
    if edits.is_empty() {
        return None;
    }
    edits.sort_by_key(|e| (e.0.start, e.0.end));
    let (mut out, mut at) = (String::with_capacity(xml.len() * 2), 0);
    for (range, new) in edits {
        if range.start < at { continue }
        out += &xml[at..range.start];
        out += &new;
        at = range.end;
    }
    out += &xml[at..];
    Some((out, count))
}

/// A Word file with its old Bangla made new. Everything else in it stays as it was. None: there is no old Bangla in it.
pub fn word(data: &[u8]) -> Result<Option<Vec<u8>>, String> {
    static PART: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^word/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$").unwrap());
    static NAMES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"<w:rFonts [^>]*>"#).unwrap());
    static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"="([^"]*)""#).unwrap());
    let bad = |_: zip::result::ZipError| "This Word file can't be opened. It may be damaged or protected with a password.".to_string();
    let fail = |_: std::io::Error| "This Word file can't be opened. It may be damaged.".to_string();
    let mut zip = zip::ZipArchive::new(Cursor::new(data)).map_err(bad)?;
    let read = |zip: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str| -> Result<String, String> {
        let mut s = String::new();
        zip.by_name(name).map_err(bad)?.take(200_000_000).read_to_string(&mut s).map_err(fail)?;
        Ok(s)
    };
    let sheet = read(&mut zip, "word/styles.xml").unwrap_or_default();
    let looks = styles(&sheet);
    let mut new: HashMap<String, String> = HashMap::new();
    let names: Vec<String> = zip.file_names().filter_map(|n| Some(n.ok()?.into_owned())).collect();
    // New text that someone types later must not land in the old font.
    let fonts = |xml: &str| NAMES.replace_all(xml, |c: &regex::Captures| NAME.replace_all(&c[0], |f: &regex::Captures| if old_font(&f[1]) { format!(r#"="{FONT}""#) } else { f[0].to_string() }).into_owned()).into_owned();
    for name in names.iter().filter(|n| PART.is_match(n)) {
        let xml = read(&mut zip, name)?;
        if let Some((out, _)) = part(&xml, &looks) {
            new.insert(name.clone(), fonts(&out));
        }
    }
    if new.is_empty() {
        return Ok(None);
    }
    if !sheet.is_empty() { new.insert("word/styles.xml".into(), fonts(&sheet)); }
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i).map_err(bad)?;
        let name = f.name().map_err(bad)?.into_owned();
        match new.get(&name) {
            Some(xml) => {
                drop(f);
                out.start_file(name, zip::write::SimpleFileOptions::default()).map_err(bad)?;
                out.write_all(xml.as_bytes()).map_err(fail)?;
            }
            None => out.raw_copy_file(f).map_err(bad)?,
        }
    }
    Ok(Some(out.finish().map_err(bad)?.into_inner()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letters_come_in_the_order_they_are_spoken() {
        let mut wrong = Vec::new();
        for (old, new) in [
            ("Avgvi †mvbvi evsjv", "আমার সোনার বাংলা"),
            ("Kg©KZ©vi e¨w³MZ I PvKzix msµvšÍ Z_¨vw`", "কর্মকর্তার ব্যক্তিগত ও চাকুরী সংক্রান্ত তথ্যাদি"),
            ("evsjv‡`k", "বাংলাদেশ"), ("wek¦we`¨vjq", "বিশ্ববিদ্যালয়"), ("†cŠimfv", "পৌরসভা"), ("Pvu`", "চাঁদ"), ("i¨ve", "র\u{200d}্যাব"), ("mKvj 10t30", "সকাল ১০:৩০"),
            ("¯‹zj", "স্কুল"), ("cÖwZôvb", "প্রতিষ্ঠান"), ("ag©", "ধর্ম"), ("Av‡e`b|", "আবেদন।"),
            ("gš¿Yvjq", "মন্ত্রণালয়"), ("ivóªcwZ", "রাষ্ট্রপতি"), ("¯^v¯’¨", "স্বাস্থ্য"), ("e½eÜz", "বঙ্গবন্ধু"), ("gyw³‡hv×v", "মুক্তিযোদ্ধা"), ("wk¶v", "শিক্ষা"),
            ("weÁvb", "বিজ্ঞান"), ("cÖkœ", "প্রশ্ন"), ("wPý", "চিহ্ন"), ("c~e©", "পূর্ব"), ("ˆeVK", "বৈঠক"), ("†PŠayix", "চৌধুরী"), ("m~h©", "সূর্য"), ("nVvr", "হঠাৎ"),
            ("K…lK", "কৃষক"), ("ü`q", "হৃদয়"), ("ïiæ", "শুরু"), ("¸iæ", "গুরু"), ("ûKzg", "হুকুম"), ("kªwgK", "শ্রমিক"), ("wbe©vnx Kg©KZ©v", "নির্বাহী কর্মকর্তা"),
            ("KZ©„c¶", "কর্তৃপক্ষ"), ("¯úó", "স্পষ্ট"), ("cuvP", "পাঁচ"), ("†ivMx", "রোগী"), ("KzwgjøvÕi", "কুমিল্লা’র"), ("ÒAvBbÓ", "“আইন”"), ("17B gvP© – 1998", "১৭ই মার্চ – ১৯৯৮"),
        ] {
            use unicode_normalization::UnicodeNormalization;
            let got: String = convert(old).nfc().collect();
            if got != new.nfc().collect::<String>() { wrong.push(format!("{old}: {got}, not {new}")) }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
        assert!(old_font("SutonnyMJ") && old_font("Bijoy Baijayanta") && !old_font("SutonnyOMJ") && !old_font("Calibri"));
    }
}
