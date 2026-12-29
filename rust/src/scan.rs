//! Reading pages that are only a picture: photos, scans and PDF files made from them. The work is done by Tesseract, which
//! comes with the app. Words it is not sure about are marked, so that a person can look at them.
use std::io::{Cursor, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};

use axum::{Json, body::Bytes, extract::Query, http::header, response::{IntoResponse, Response}};
use base64::{Engine, prelude::BASE64_STANDARD};
use image::{DynamicImage, ImageDecoder, ImageReader, imageops::FilterType};
use serde::Deserialize;
use serde_json::{Value, json};
use unicode_normalization::UnicodeNormalization;

use crate::{bijoy, pdf, web::{Answer, Problem}};

pub type Gray = image::GrayImage;
/// Below this, out of 100, a word is worth a look.
const SURE: f64 = 75.0;

pub struct Word {
    pub text: String,
    pub sure: bool,
}

/// Where the reader is: beside the app, or, in a system that has its own, there.
fn reader() -> Option<PathBuf> {
    pdf::beside(if cfg!(windows) { "tesseract.exe" } else { "tesseract" }).or_else(|| {
        if cfg!(windows) { return None }
        std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join("tesseract")).find(|p| p.exists())
    })
}

pub fn here() -> bool {
    reader().is_some()
}

/// A photo or scan, upright and grey, in a size that the reader likes.
pub fn open(data: &[u8]) -> Result<Gray, String> {
    let bad = |_: image::ImageError| "This picture can't be opened. JPG, PNG, WebP and BMP work.".to_string();
    let mut from = ImageReader::new(Cursor::new(data)).with_guessed_format().map_err(|_| "This picture can't be opened.")?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(20_000);
    limits.max_image_height = Some(20_000);
    from.limits(limits);
    let mut decoder = from.into_decoder().map_err(bad)?;
    let turn = decoder.orientation().map_err(bad)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(bad)?;
    image.apply_orientation(turn);
    let long = image.width().max(image.height());
    // A page of 300 dots an inch is about 3500 high. Much more only costs time, much less can't be read.
    let to = if long > 4200 { 3600 } else if long < 1800 { (long * 2).min(2600) } else { long };
    Ok(if to == long { image.into_luma8() } else { image.into_luma8().pipe(|g| image::imageops::resize(&g, g.width() * to / long, g.height() * to / long, FilterType::Triangle)) })
}

trait Pipe: Sized {
    fn pipe<T>(self, f: impl FnOnce(Self) -> T) -> T { f(self) }
}
impl Pipe for Gray {}

/// The lines of a page. An empty one stands between two paragraphs.
pub fn read(page: &Gray) -> Result<Vec<Vec<Word>>, String> {
    let exe = reader().ok_or("Pages can't be read, because a part of the app is missing. Install it again.")?;
    let mut image = format!("P5\n{} {}\n255\n", page.width(), page.height()).into_bytes();
    image.extend_from_slice(page.as_raw());
    let mut command = Command::new(exe);
    // 2 looks at each part of the page by itself, which photos with a shadow need.
    command.args(["-", "-", "-l", "ben+eng", "--psm", "4", "-c", "tessedit_create_tsv=1", "-c", "thresholding_method=2"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    if let Some(data) = pdf::beside("tessdata") {
        command.env("TESSDATA_PREFIX", data);
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // no console window
    let fail = "The page could not be read.";
    let mut child = command.spawn().map_err(|_| fail)?;
    let mut input = child.stdin.take().ok_or(fail)?;
    let writer = std::thread::spawn(move || input.write_all(&image));
    let done = child.wait_with_output().map_err(|_| fail)?;
    let _ = writer.join();
    if !done.status.success() {
        return Err(fail.into());
    }
    let (mut out, mut line, mut block): (Vec<Vec<Word>>, _, _) = (Vec::new(), String::new(), String::new());
    for row in String::from_utf8_lossy(&done.stdout).lines() {
        let c: Vec<&str> = row.split('\t').collect();
        if c.len() < 12 || c[0] != "5" || c[11].trim().is_empty() {
            continue;
        }
        let (mine, part) = (c[1..5].join("."), c[1..4].join("."));
        if mine != line {
            if part != block && !out.is_empty() {
                out.push(Vec::new());
            }
            out.push(Vec::new());
            (line, block) = (mine, part);
        }
        if let Some(l) = out.last_mut() {
            l.push(Word { text: c[11].trim().nfc().collect(), sure: c[10].parse::<f64>().unwrap_or(0.0) >= SURE });
        }
    }
    Ok(out)
}

pub fn plain(lines: &[Vec<Word>]) -> String {
    lines.iter().map(|l| l.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ")).collect::<Vec<_>>().join("\n")
}

/// The text of a photo, for the AI.
pub fn text(data: &[u8]) -> Result<String, String> {
    let lines = read(&open(data)?)?;
    if lines.is_empty() {
        return Err("No text was found in this picture.".into());
    }
    Ok(format!("(Read from a picture, so names and numbers may be wrong.)\n{}", plain(&lines)))
}

#[derive(Deserialize)]
pub struct Which {
    #[serde(default)]
    n: i32,
    #[serde(default)]
    turn: u8, // quarter turns to the right
}

/// A page for the screen: its picture, and what is written on it.
pub async fn page(Query(q): Query<Which>, body: Bytes) -> Answer {
    tokio::task::spawn_blocking(move || -> Result<Value, String> {
        let (pages, image) = if body.starts_with(b"%PDF") { pdf::page(&body, q.n)? } else { (1, open(&body)?) };
        let image = match q.turn % 4 { 1 => image::imageops::rotate90(&image), 2 => image::imageops::rotate180(&image), 3 => image::imageops::rotate270(&image), _ => image };
        let lines = read(&image)?;
        let small = if image.width() > 1300 { image::imageops::resize(&image, 1300, image.height() * 1300 / image.width(), FilterType::Triangle) } else { image };
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 80).encode_image(&small).map_err(|e| e.to_string())?;
        let lines: Vec<Value> = lines.iter().map(|l| l.iter().map(|w| json!([w.text, w.sure])).collect()).collect();
        Ok(json!({"pages": pages, "lines": lines, "picture": format!("data:image/jpeg;base64,{}", BASE64_STANDARD.encode(jpeg))}))
    }).await.map_err(|e| e.to_string())?.map(Json).map_err(Into::into)
}

/// Bijoy text, or a text file that holds it.
pub async fn old_text(body: Bytes) -> Json<Value> {
    let text = std::str::from_utf8(&body).map_or_else(|_| bijoy::from_windows(&body), Into::into);
    Json(json!({"text": bijoy::convert(&text)}))
}

/// A Word file with Bijoy fonts comes in, the same file in normal Bangla goes out.
pub async fn old_word(body: Bytes) -> Result<Response, Problem> {
    let new = tokio::task::spawn_blocking(move || bijoy::word(&body)).await.map_err(|e| e.to_string())??;
    let new = new.ok_or("There is no text in a Bijoy font in this file. It may be normal Bangla already.")?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], new).into_response())
}
