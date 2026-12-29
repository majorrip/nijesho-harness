//! Text from PDF files that stays correct for Bangla.
//!
//! Many PDF writers draw one Bangla syllable as several glyphs and attach the real text once, in an
//! /ActualText mark. PDFium repeats that text for some glyphs and inserts false spaces, so its own
//! page text is unusable for Bangla. This module reads each mark once and rebuilds lines from positions.
//! Scans and old Bangla fonts are read as pictures (scan.rs).
use std::collections::HashMap;
use std::ffi::{c_char, c_double, c_float, c_int, c_uint, c_ulong, c_void};
use std::path::PathBuf;
use std::ptr::null_mut;
use std::sync::{LazyLock, Mutex};

use libloading::Library;
use regex::Regex;
use unicode_normalization::UnicodeNormalization;

use crate::{bijoy::old_font, scan::{self, Gray}};

type P = *mut c_void;
const MAX_PAGES: c_int = 1000;

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Rect {
    left: c_float,
    top: c_float,
    right: c_float,
    bottom: c_float,
}

#[repr(C)]
#[derive(Default)]
struct Matrix {
    a: c_float,
    b: c_float,
    c: c_float,
    d: c_float,
    e: c_float,
    f: c_float,
}

/// The PDFium functions used here, loaded from the library file beside the program.
macro_rules! pdfium {
    ($($field:ident = $name:literal ($($arg:ty),*) $(-> $ret:ty)?;)*) => {
        struct Pdfium { _library: Library, $($field: unsafe extern "C" fn($($arg),*) $(-> $ret)?,)* }
        impl Pdfium {
            unsafe fn from(library: Library) -> Result<Self, libloading::Error> {
                unsafe { Ok(Self { $($field: *library.get(concat!($name, "\0").as_bytes())?,)* _library: library }) }
            }
        }
    };
}
pdfium! {
    init = "FPDF_InitLibrary"();
    open = "FPDF_LoadMemDocument64"(*const u8, usize, *const c_char) -> P;
    close = "FPDF_CloseDocument"(P);
    last_error = "FPDF_GetLastError"() -> c_ulong;
    page_count = "FPDF_GetPageCount"(P) -> c_int;
    load_page = "FPDF_LoadPage"(P, c_int) -> P;
    close_page = "FPDF_ClosePage"(P);
    load_text = "FPDFText_LoadPage"(P) -> P;
    close_text = "FPDFText_ClosePage"(P);
    count_chars = "FPDFText_CountChars"(P) -> c_int;
    is_generated = "FPDFText_IsGenerated"(P, c_int) -> c_int;
    unicode = "FPDFText_GetUnicode"(P, c_int) -> c_uint;
    text_object = "FPDFText_GetTextObject"(P, c_int) -> P;
    loose_box = "FPDFText_GetLooseCharBox"(P, c_int, *mut Rect) -> c_int;
    origin = "FPDFText_GetCharOrigin"(P, c_int, *mut c_double, *mut c_double) -> c_int;
    font_size = "FPDFText_GetFontSize"(P, c_int) -> c_double;
    count_marks = "FPDFPageObj_CountMarks"(P) -> c_int;
    get_mark = "FPDFPageObj_GetMark"(P, c_ulong) -> P;
    mark_text = "FPDFPageObjMark_GetParamStringValue"(P, *const c_char, *mut c_void, c_ulong, *mut c_ulong) -> c_int;
    count_objects = "FPDFPage_CountObjects"(P) -> c_int;
    get_object = "FPDFPage_GetObject"(P, c_int) -> P;
    object_type = "FPDFPageObj_GetType"(P) -> c_int;
    object_bounds = "FPDFPageObj_GetBounds"(P, *mut c_float, *mut c_float, *mut c_float, *mut c_float) -> c_int;
    object_matrix = "FPDFPageObj_GetMatrix"(P, *mut Matrix) -> c_int;
    object_font = "FPDFTextObj_GetFont"(P) -> P;
    font_name = "FPDFFont_GetBaseFontName"(P, *mut c_char, usize) -> usize;
    width = "FPDF_GetPageWidthF"(P) -> c_float;
    height = "FPDF_GetPageHeightF"(P) -> c_float;
    new_bitmap = "FPDFBitmap_Create"(c_int, c_int, c_int) -> P;
    fill = "FPDFBitmap_FillRect"(P, c_int, c_int, c_int, c_int, c_ulong) -> c_int;
    render = "FPDF_RenderPageBitmap"(P, P, c_int, c_int, c_int, c_int, c_int, c_int);
    pixels = "FPDFBitmap_GetBuffer"(P) -> *mut u8;
    stride = "FPDFBitmap_GetStride"(P) -> c_int;
    free_bitmap = "FPDFBitmap_Destroy"(P);
}

/// PDFium must not be used from two threads at once.
static PDFIUM: LazyLock<Mutex<Option<Pdfium>>> = LazyLock::new(|| {
    let name = if cfg!(windows) { "pdfium.dll" } else if cfg!(target_os = "macos") { "libpdfium.dylib" } else { "libpdfium.so" };
    let load = || unsafe {
        let lib = Pdfium::from(Library::new(beside(name)?).ok()?).ok()?;
        (lib.init)();
        Some(lib)
    };
    Mutex::new(load())
});

/// A file that came with the program. Always a full path, so that no other folder is searched.
pub fn beside(name: &str) -> Option<PathBuf> {
    let path = match std::env::var_os("NIJESHO_PARTS") {
        Some(dir) => PathBuf::from(dir),
        None => std::env::current_exe().ok()?.parent()?.to_path_buf(),
    }.join(name);
    path.exists().then_some(path)
}

pub fn text(data: &[u8]) -> Result<String, String> {
    let guard = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
    let Some(lib) = guard.as_ref() else { return Err("PDF files cannot be read, because a part of the app is missing. Install it again.".into()) };
    unsafe {
        let doc = (lib.open)(data.as_ptr(), data.len(), std::ptr::null());
        if doc.is_null() {
            return Err(if (lib.last_error)() == 4 { "This PDF is password protected. Remove the password first." } else { "This PDF could not be opened. The file may be damaged." }.into());
        }
        let result = pages(lib, doc);
        (lib.close)(doc);
        result
    }
}

unsafe fn pages(lib: &Pdfium, doc: P) -> Result<String, String> {
    let count = unsafe { (lib.page_count)(doc) };
    if count > MAX_PAGES {
        return Err(format!("This PDF has {count} pages. The limit is {MAX_PAGES}."));
    }
    let reader = scan::here();
    let (mut out, mut scanned, mut unread) = (Vec::new(), Vec::new(), Vec::new());
    for i in 0..count {
        let n = i + 1;
        let page = unsafe { (lib.load_page)(doc, i) };
        if page.is_null() {
            unread.push(n);
            continue;
        }
        let (mut text, legacy) = unsafe { page_text(lib, page) };
        if text.chars().count() < 20 || legacy || broken_bangla(&text) {
            let read = if reader { unsafe { picture(lib, page) }.and_then(|g| scan::read(&g).ok()).map(|l| scan::plain(&l)) } else { None };
            if read.is_some() { scanned.push(n) } else { unread.push(n) }
            text = read.unwrap_or_default();
        }
        unsafe { (lib.close_page)(page) };
        out.push(format!("--- page {n} ---\n{text}"));
    }
    let mut notes = String::new();
    if !scanned.is_empty() {
        notes += &format!("Read by OCR, so check numbers against the page: {}.\n", ranges(&scanned));
    }
    if !unread.is_empty() {
        notes += &format!("Not readable without the program Tesseract (scan or old Bangla font): {}.\n", ranges(&unread));
    }
    Ok(notes + &out.join("\n\n"))
}

/// Identity of the /ActualText mark around a text object.
unsafe fn mark_id(lib: &Pdfium, obj: P) -> Option<usize> {
    unsafe {
        for i in 0..(lib.count_marks)(obj).max(0) {
            let (mark, mut need) = ((lib.get_mark)(obj, i as c_ulong), 0);
            if (lib.mark_text)(mark, c"ActualText".as_ptr(), null_mut(), 0, &mut need) != 0 && need > 0 {
                return Some(mark as usize);
            }
        }
        None
    }
}

/// Left and right edge of everything drawn inside each /ActualText mark.
unsafe fn mark_bounds(lib: &Pdfium, page: P) -> HashMap<usize, (f64, f64)> {
    let mut out: HashMap<usize, (f64, f64)> = HashMap::new();
    unsafe {
        for i in 0..(lib.count_objects)(page) {
            let obj = (lib.get_object)(page, i);
            if (lib.object_type)(obj) != 1 {
                continue;
            }
            let (mut l, mut b, mut r, mut t) = (0.0, 0.0, 0.0, 0.0);
            if let Some(m) = mark_id(lib, obj)
                && (lib.object_bounds)(obj, &mut l, &mut b, &mut r, &mut t) != 0
            {
                let edge = out.entry(m).or_insert((l as f64, r as f64));
                *edge = (edge.0.min(l as f64), edge.1.max(r as f64));
            }
        }
    }
    out
}

unsafe fn is_legacy(lib: &Pdfium, obj: P) -> bool {
    // Fonts that store Bangla as Latin letters (Bijoy layout). Their text is not Unicode.
    unsafe {
        let font = (lib.object_font)(obj);
        if font.is_null() {
            return false;
        }
        let mut name = vec![0u8; (lib.font_name)(font, null_mut(), 0).min(4096)];
        (lib.font_name)(font, name.as_mut_ptr().cast(), name.len());
        old_font(&String::from_utf8_lossy(&name).replace('\0', ""))
    }
}

struct Item {
    text: String,
    left: f64,
    right: f64,
    y: f64,
    size: f64,
    mark: Option<usize>,
}

/// The text of a page, and whether it is mostly in an old Bangla font.
unsafe fn page_text(lib: &Pdfium, page: P) -> (String, bool) {
    unsafe {
        let tp = (lib.load_text)(page);
        if tp.is_null() {
            return (String::new(), false);
        }
        let n = (lib.count_chars)(tp).max(0);
        let bounds = mark_bounds(lib, page);
        let mut items: Vec<Item> = Vec::new();
        let mut info: HashMap<usize, (Option<usize>, bool)> = HashMap::new();
        let mut owner: HashMap<usize, usize> = HashMap::new(); // mark -> the text object whose characters are used
        let mut legacy = 0;
        for i in 0..n {
            if (lib.is_generated)(tp, i) == 1 {
                continue;
            }
            let Some(ch) = char::from_u32((lib.unicode)(tp, i)) else { continue };
            let obj = (lib.text_object)(tp, i);
            let (mut rect, mut x, mut y) = (Rect::default(), 0.0, 0.0);
            (lib.loose_box)(tp, i, &mut rect);
            (lib.origin)(tp, i, &mut x, &mut y);
            let (mut left, mut right) = (rect.left as f64, rect.right as f64);
            // Font size in page units. Writers often set size 1 and scale with a matrix.
            let mut size = (lib.font_size)(tp, i);
            size = if size == 0.0 { 1.0 } else { size };
            let mut m = Matrix::default();
            if !obj.is_null() && (lib.object_matrix)(obj, &mut m) != 0 {
                size *= [m.d.abs(), m.b.abs(), 1.0].into_iter().find(|v| *v != 0.0).unwrap_or(1.0) as f64;
            }
            size = if size > 1.0 { size } else { 10.0 };
            let mut mark = None;
            if !obj.is_null() {
                let (id, old) = *info.entry(obj as usize).or_insert_with(|| (mark_id(lib, obj), is_legacy(lib, obj)));
                mark = id;
                legacy += old as c_int;
            }
            if let Some(id) = mark {
                if *owner.entry(id).or_insert(obj as usize) != obj as usize {
                    continue; // the same syllable again, for another of its glyphs
                }
                if let Some(last) = items.last_mut()
                    && last.mark == mark
                {
                    last.text.push(ch);
                    continue;
                }
                (left, right) = bounds.get(&id).copied().unwrap_or((left, right));
            } else if matches!(ch, '\r' | '\n' | '\0' | '\u{feff}' | '\u{fffe}') {
                continue;
            }
            items.push(Item { text: ch.into(), left, right, y, size, mark });
        }
        (lib.close_text)(tp);
        (lines(&items), n > 0 && legacy as f64 / n as f64 > 0.2)
    }
}

fn lines(items: &[Item]) -> String {
    static SPACES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t\u{a0}]+").unwrap());
    let mut out: Vec<String> = Vec::new();
    let mut line: Vec<&Item> = Vec::new();
    let flush = |line: &mut Vec<&Item>, out: &mut Vec<String>| {
        let Some(first) = line.first() else { return };
        let mut s = first.text.clone();
        for pair in line.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            let gap = b.left - a.right;
            if gap > 1.5 * b.size {
                s = s.trim_end().to_string() + " | "; // a wide gap is a table column
            } else if gap > 0.13 * b.size && !s.ends_with(' ') && !b.text.starts_with(' ') {
                s.push(' ');
            }
            s.push_str(&b.text);
        }
        out.push(SPACES.replace_all(&s, " ").trim().to_string());
        line.clear();
    };
    for it in items {
        if let Some(last) = line.last().copied() {
            let same_row = (it.y - last.y).abs() <= 0.5 * it.size;
            if !same_row || it.left < last.left - 3.0 * it.size {
                if !same_row {
                    flush(&mut line, &mut out);
                    if last.y - it.y > 2.1 * it.size {
                        out.push(String::new()); // a blank line marks a paragraph or heading gap
                    }
                }
            }
        }
        line.push(it);
    }
    flush(&mut line, &mut out);
    out.join("\n").nfc().collect::<String>().trim().to_string()
}

/// True when Bangla vowel signs are cut off from their letters, which means the text layer is bad.
fn broken_bangla(text: &str) -> bool {
    static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\u{0980}-\u{09FF}]+").unwrap());
    static ORPHAN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)(^|[\s|])[\u{09be}-\u{09cc}\u{09d7}\u{0981}-\u{0983}\u{09bc}\u{09cd}]").unwrap());
    let letters = text.chars().filter(|c| ('\u{980}'..='\u{9ff}').contains(c)).count();
    letters >= 30 && ORPHAN.find_iter(text).count() as f64 / WORD.find_iter(text).count().max(1) as f64 > 0.05
}

fn ranges(nums: &[c_int]) -> String {
    let (mut out, mut start) = (Vec::new(), nums[0]);
    for (i, &a) in nums.iter().enumerate() {
        if nums.get(i + 1) != Some(&(a + 1)) {
            out.push(if start == a { start.to_string() } else { format!("{start}-{a}") });
            start = nums.get(i + 1).copied().unwrap_or(0);
        }
    }
    format!("{} {}", if nums.len() == 1 { "page" } else { "pages" }, out.join(", "))
}

/// A page as a grey picture, sharp enough to be read.
unsafe fn picture(lib: &Pdfium, page: P) -> Option<Gray> {
    unsafe {
        let scale = 300.0 / 72.0;
        let (w, h) = (((lib.width)(page) * scale).ceil() as c_int, ((lib.height)(page) * scale).ceil() as c_int);
        if w < 1 || h < 1 || w as i64 * h as i64 > 60_000_000 {
            return None;
        }
        let bitmap = (lib.new_bitmap)(w, h, 0);
        if bitmap.is_null() {
            return None;
        }
        (lib.fill)(bitmap, 0, 0, w, h, 0xffff_ffff);
        (lib.render)(bitmap, page, 0, 0, w, h, 0, 1); // 1: with annotations
        let (start, stride) = ((lib.pixels)(bitmap), (lib.stride)(bitmap) as usize);
        let mut image = Vec::with_capacity(w as usize * h as usize);
        for y in 0..h as usize {
            let row = std::slice::from_raw_parts(start.add(y * stride), w as usize * 4);
            image.extend(row.chunks_exact(4).map(|p| ((p[0] as u32 * 114 + p[1] as u32 * 587 + p[2] as u32 * 299) / 1000) as u8));
        }
        (lib.free_bitmap)(bitmap);
        Gray::from_raw(w as u32, h as u32, image)
    }
}

/// One page as a picture, counted from 0, and how many pages there are.
pub fn page(data: &[u8], n: i32) -> Result<(i32, Gray), String> {
    let guard = PDFIUM.lock().unwrap_or_else(|e| e.into_inner());
    let lib = guard.as_ref().ok_or("PDF files cannot be read, because a part of the app is missing. Install it again.")?;
    unsafe {
        let doc = (lib.open)(data.as_ptr(), data.len(), std::ptr::null());
        if doc.is_null() {
            return Err("This PDF could not be opened. It may be damaged or protected with a password.".into());
        }
        let count = (lib.page_count)(doc);
        let page = (lib.load_page)(doc, n);
        let image = if page.is_null() { None } else { let i = picture(lib, page); (lib.close_page)(page); i };
        (lib.close)(doc);
        Ok((count, image.ok_or("This page can't be shown.")?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_ranges() {
        assert_eq!(ranges(&[1, 2, 3, 7, 9, 10]), "pages 1-3, 7, 9-10");
        assert_eq!(ranges(&[4]), "page 4");
    }

    #[test]
    fn separated_vowel_signs_are_noticed() {
        assert!(!broken_bangla(&"আমাদের অফিসের ছুটির নীতিমালা ".repeat(3)));
        assert!(broken_bangla(&"আম াদের অফ িসের ছুট ির নীত িমাল া ".repeat(3)));
    }
}
