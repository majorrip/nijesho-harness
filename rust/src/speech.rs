//! Speech to text. It runs as a second, short-lived copy of this program (`--speech`), so the memory for the models is given
//! back the moment nobody is speaking, and a fault in the speech library can never take the app down.
//! Sound comes in on stdin (16 000 numbers a second, 16 bit, one channel), one line of JSON goes out for each thing said.
//! The library is sherpa-onnx 2.0.4. The structures below are those of its C interface.
use std::ffi::{CStr, CString, c_char, c_float, c_int, c_void};
use std::io::{Read, Write};
use std::path::Path;

use libloading::Library;
use serde_json::{Value, json};

pub const RATE: i32 = 16_000;
const WINDOW: usize = 512; // what the voice finder takes at a time
/// How sure the Bangla model is of what it wrote. Below this in a talk with both languages, it was English.
const BANGLA_FROM: f64 = -0.7;

type Text = *const c_char;
type P = *const c_void;

/// All empty: the library then uses its own defaults.
macro_rules! plain {
    ($($name:ident { $($field:ident: $kind:ty),* $(,)? })*) => { $(
        #[repr(C)]
        #[derive(Clone, Copy)]
        #[allow(dead_code)]
        struct $name { $($field: $kind),* }
        // SAFETY: only numbers and pointers, for which zero is a value.
        impl Default for $name { fn default() -> Self { unsafe { std::mem::zeroed() } } }
    )* };
}

plain! {
    Features { sample_rate: i32, feature_dim: i32 }
    Transducer { encoder: Text, decoder: Text, joiner: Text }
    Homophones { dict_dir: Text, lexicon: Text, rule_fsts: Text }
    CtcDecoder { graph: Text, max_active: i32 }
    OnlineModel {
        transducer: Transducer, paraformer: [Text; 2], zipformer2_ctc: Text, tokens: Text, num_threads: i32, provider: Text, debug: i32,
        model_type: Text, modeling_unit: Text, bpe_vocab: Text, tokens_buf: *const u8, tokens_buf_size: i32, nemo_ctc: Text, t_one_ctc: Text, kaldi: Text,
    }
    Online {
        feat: Features, model: OnlineModel, decoding_method: Text, max_active_paths: i32, enable_endpoint: i32, rule1: c_float, rule2: c_float,
        rule3: c_float, hotwords_file: Text, hotwords_score: c_float, ctc_fst: CtcDecoder, rule_fsts: Text, rule_fars: Text, blank_penalty: c_float,
        hotwords_buf: *const u8, hotwords_buf_size: i32, hr: Homophones,
    }
    Whisper { encoder: Text, decoder: Text, language: Text, task: Text, tail_paddings: i32, token_times: i32, segment_times: i32 }
    SenseVoice { model: Text, language: Text, use_itn: i32 }
    Canary { encoder: Text, decoder: Text, src_lang: Text, tgt_lang: Text, use_pnc: i32 }
    FunAsr {
        encoder_adaptor: Text, llm: Text, embedding: Text, tokenizer: Text, system_prompt: Text, user_prompt: Text, max_new_tokens: i32,
        temperature: c_float, top_p: c_float, seed: i32, language: Text, itn: i32, hotwords: Text,
    }
    Qwen { conv_frontend: Text, encoder: Text, decoder: Text, tokenizer: Text, max_total_len: i32, max_new_tokens: i32, temperature: c_float, top_p: c_float, seed: i32, hotwords: Text }
    Cohere { encoder: Text, decoder: Text, language: Text, use_punct: i32, use_itn: i32 }
    LanguageModel { model: Text, scale: c_float }
    OfflineModel {
        transducer: Transducer, paraformer: Text, nemo_ctc: Text, whisper: Whisper, tdnn: Text, tokens: Text, num_threads: i32, debug: i32, provider: Text,
        model_type: Text, modeling_unit: Text, bpe_vocab: Text, telespeech_ctc: Text, sense_voice: SenseVoice, moonshine: [Text; 5], fire_red_asr: [Text; 2],
        dolphin: Text, zipformer_ctc: Text, canary: Canary, wenet_ctc: Text, omnilingual: Text, medasr: Text, funasr_nano: FunAsr, fire_red_asr_ctc: Text,
        qwen3_asr: Qwen, cohere: Cohere, w2v_bert_ctc: Text, kaldi: Text,
    }
    Offline {
        feat: Features, model: OfflineModel, lm: LanguageModel, decoding_method: Text, max_active_paths: i32, hotwords_file: Text, hotwords_score: c_float,
        rule_fsts: Text, rule_fars: Text, blank_penalty: c_float, hr: Homophones, ctc_fst: CtcDecoder,
    }
    VoiceModel { model: Text, threshold: c_float, min_silence: c_float, min_speech: c_float, window_size: i32, max_speech: c_float }
    Voice { silero: VoiceModel, sample_rate: i32, num_threads: i32, provider: Text, debug: i32, ten: VoiceModel }
}

#[repr(C)]
struct Piece {
    start: i64,
    samples: *mut f32,
    n: i32,
}

macro_rules! library {
    ($($field:ident = $symbol:literal ($($arg:ty),*) $(-> $ret:ty)?;)*) => {
        struct Sherpa { $($field: unsafe extern "C" fn($($arg),*) $(-> $ret)?,)* _lib: Library }
        impl Sherpa {
            unsafe fn from(lib: Library) -> Result<Self, libloading::Error> {
                unsafe { Ok(Sherpa { $($field: *lib.get(concat!("SherpaOnnx", $symbol, "\0").as_bytes())?,)* _lib: lib }) }
            }
        }
    };
}

library! {
    online = "CreateOnlineRecognizer"(*const Online) -> P;
    online_stream = "CreateOnlineStream"(P) -> P;
    online_free = "DestroyOnlineStream"(P);
    online_sound = "OnlineStreamAcceptWaveform"(P, i32, *const f32, i32);
    online_end = "OnlineStreamInputFinished"(P);
    online_ready = "IsOnlineStreamReady"(P, P) -> c_int;
    online_step = "DecodeOnlineStream"(P, P);
    online_text = "GetOnlineStreamResultAsJson"(P, P) -> Text;
    online_text_free = "DestroyOnlineStreamResultJson"(Text);
    offline = "CreateOfflineRecognizer"(*const Offline) -> P;
    offline_stream = "CreateOfflineStream"(P) -> P;
    offline_free = "DestroyOfflineStream"(P);
    offline_sound = "AcceptWaveformOffline"(P, i32, *const f32, i32);
    offline_go = "DecodeOfflineStream"(P, P);
    offline_text = "GetOfflineStreamResultAsJson"(P) -> Text;
    offline_text_free = "DestroyOfflineStreamResultJson"(Text);
    voice = "CreateVoiceActivityDetector"(*const Voice, c_float) -> P;
    voice_sound = "VoiceActivityDetectorAcceptWaveform"(P, *const f32, i32);
    voice_none = "VoiceActivityDetectorEmpty"(P) -> c_int;
    voice_now = "VoiceActivityDetectorDetected"(P) -> c_int;
    voice_first = "VoiceActivityDetectorFront"(P) -> *const Piece;
    voice_pop = "VoiceActivityDetectorPop"(P);
    voice_flush = "VoiceActivityDetectorFlush"(P);
    piece_free = "DestroySpeechSegment"(*const Piece);
}

fn load(folder: &Path) -> Result<Sherpa, String> {
    let name = if cfg!(windows) { "sherpa-onnx-c-api.dll" } else { "libsherpa-onnx-c-api.so" };
    let path = folder.join("engine").join(name);
    // The full path, and the library's own folder first: never a file of the same name from somewhere else.
    #[cfg(windows)]
    let lib = unsafe { libloading::os::windows::Library::load_with_flags(&path, 0x0000_0100 | 0x0000_1000) }.map(Library::from);
    #[cfg(not(windows))]
    let lib = unsafe { Library::new(&path) };
    unsafe { Sherpa::from(lib.map_err(|e| e.to_string())?).map_err(|e| e.to_string()) }
}

fn mean(v: &Value) -> f64 {
    let all: Vec<f64> = v.as_array().into_iter().flatten().filter_map(Value::as_f64).collect();
    if all.is_empty() { -9.0 } else { all.iter().sum::<f64>() / all.len() as f64 }
}

struct Ear {
    lib: Sherpa,
    voice: P,
    bangla: P,
    english: P,
}

impl Ear {
    fn new(folder: &Path, lang: &str) -> Result<Self, String> {
        let lib = load(folder)?;
        let mut kept = Vec::new(); // the texts must live until the models are loaded
        let mut text = |s: String| {
            kept.push(CString::new(s).unwrap_or_default());
            kept[kept.len() - 1].as_ptr()
        };
        let threads = std::thread::available_parallelism().map_or(2, |n| n.get() as i32 / 2).clamp(1, 4);
        let file = |dir: &str, name: &str| folder.join(dir).join(name).to_string_lossy().into_owned();
        let (cpu, greedy) = (text("cpu".into()), text("greedy_search".into()));
        let feat = Features { sample_rate: RATE, feature_dim: 80 };
        let voice = Voice {
            silero: VoiceModel { model: text(file("finder", "silero_vad.onnx")), threshold: 0.5, min_silence: 0.6, min_speech: 0.25, window_size: WINDOW as i32, max_speech: 14.0 },
            sample_rate: RATE, num_threads: 1, provider: cpu, ..Default::default()
        };
        let mut bangla = std::ptr::null();
        if lang != "en" {
            let transducer = Transducer { encoder: text(file("bangla", "encoder.onnx")), decoder: text(file("bangla", "decoder.onnx")), joiner: text(file("bangla", "joiner.onnx")) };
            let model = OnlineModel { transducer, tokens: text(file("bangla", "tokens.txt")), num_threads: threads, provider: cpu, ..Default::default() };
            bangla = unsafe { (lib.online)(&Online { feat, model, decoding_method: greedy, max_active_paths: 4, ..Default::default() }) };
        }
        let mut english = std::ptr::null();
        if lang != "bn" {
            let transducer = Transducer { encoder: text(file("english", "encoder.int8.onnx")), decoder: text(file("english", "decoder.int8.onnx")), joiner: text(file("english", "joiner.int8.onnx")) };
            let model = OfflineModel { transducer, tokens: text(file("english", "tokens.txt")), num_threads: threads, provider: cpu, model_type: text("nemo_transducer".into()), ..Default::default() };
            english = unsafe { (lib.offline)(&Offline { feat, model, decoding_method: greedy, max_active_paths: 4, ..Default::default() }) };
        }
        let voice = unsafe { (lib.voice)(&voice, 60.0) };
        if voice.is_null() || lang != "en" && bangla.is_null() || lang != "bn" && english.is_null() {
            return Err("a speech model could not be opened".into());
        }
        Ok(Ear { lib, voice, bangla, english })
    }

    /// The text of one piece, and how sure the model is.
    fn bangla(&self, sound: &[f32]) -> (String, f64) {
        let quiet = [0f32; RATE as usize * 4 / 5]; // the model writes the last word only after some silence
        unsafe {
            let s = (self.lib.online_stream)(self.bangla);
            (self.lib.online_sound)(s, RATE, sound.as_ptr(), sound.len() as i32);
            (self.lib.online_sound)(s, RATE, quiet.as_ptr(), quiet.len() as i32);
            (self.lib.online_end)(s);
            while (self.lib.online_ready)(self.bangla, s) == 1 {
                (self.lib.online_step)(self.bangla, s);
            }
            let raw = (self.lib.online_text)(self.bangla, s);
            let v = read(raw);
            (self.lib.online_text_free)(raw);
            (self.lib.online_free)(s);
            (said(&v), mean(&v["ys_probs"]))
        }
    }

    fn english(&self, sound: &[f32]) -> String {
        unsafe {
            let s = (self.lib.offline_stream)(self.english);
            (self.lib.offline_sound)(s, RATE, sound.as_ptr(), sound.len() as i32);
            (self.lib.offline_go)(self.english, s);
            let raw = (self.lib.offline_text)(s);
            let v = read(raw);
            (self.lib.offline_text_free)(raw);
            (self.lib.offline_free)(s);
            said(&v)
        }
    }

    fn write(&self, sound: &[f32]) -> (&'static str, String) {
        if self.english.is_null() {
            return ("bn", self.bangla(sound).0);
        }
        if self.bangla.is_null() {
            return ("en", self.english(sound));
        }
        let (text, sure) = self.bangla(sound);
        if sure > BANGLA_FROM && !text.is_empty() {
            return ("bn", text);
        }
        let other = self.english(sound);
        if other.is_empty() { ("bn", text) } else { ("en", other) }
    }

    /// Write down every piece that is complete.
    fn pieces(&self, out: &mut impl Write) -> std::io::Result<()> {
        while unsafe { (self.lib.voice_none)(self.voice) } == 0 {
            let (from, sound) = unsafe {
                let p = (self.lib.voice_first)(self.voice);
                let sound = std::slice::from_raw_parts((*p).samples, (*p).n.max(0) as usize).to_vec();
                let from = (*p).start;
                (self.lib.piece_free)(p);
                (self.lib.voice_pop)(self.voice);
                (from, sound)
            };
            let (lang, text) = self.write(&sound);
            if !text.is_empty() {
                let at = |n: i64| (n as f64 / RATE as f64 * 10.0).round() / 10.0;
                writeln!(out, "{}", json!({"from": at(from), "to": at(from + sound.len() as i64), "lang": lang, "text": text}))?;
            }
        }
        out.flush()
    }
}

unsafe fn read(raw: Text) -> Value {
    if raw.is_null() { Value::Null } else { serde_json::from_slice(unsafe { CStr::from_ptr(raw) }.to_bytes()).unwrap_or_default() }
}

fn said(v: &Value) -> String {
    v["text"].as_str().unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The whole life of the second copy: `--speech <folder> <bn|en|both>`.
pub fn run(folder: &Path, lang: &str) -> Result<(), String> {
    let mut out = std::io::stdout().lock();
    let ear = match Ear::new(folder, lang) {
        Ok(e) => e,
        Err(e) => {
            let _ = writeln!(out, "{}", json!({"trouble": e}));
            return Err(e);
        }
    };
    let mut hear = || -> std::io::Result<()> {
        writeln!(out, "{}", json!({"ready": true}))?;
        out.flush()?;
        let (mut input, mut bytes, mut speaking) = (std::io::stdin().lock(), [0u8; WINDOW * 2], false);
        loop {
            // The last piece may be shorter. What is missing is silence.
            let mut got = 0;
            while got < bytes.len() {
                match input.read(&mut bytes[got..])? {
                    0 => break,
                    n => got += n,
                }
            }
            if got == 0 {
                break;
            }
            bytes[got..].fill(0);
            let mut sound = [0f32; WINDOW];
            for (s, b) in sound.iter_mut().zip(bytes.chunks_exact(2)) {
                *s = i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0;
            }
            unsafe { (ear.lib.voice_sound)(ear.voice, sound.as_ptr(), WINDOW as i32) };
            let now = unsafe { (ear.lib.voice_now)(ear.voice) } == 1;
            if now != speaking {
                speaking = now;
                writeln!(out, "{}", json!({"speaking": now}))?;
            }
            ear.pieces(&mut out)?;
        }
        unsafe { (ear.lib.voice_flush)(ear.voice) };
        ear.pieces(&mut out)
    };
    let done = hear().map_err(|e| e.to_string());
    // The program ends here. Its memory goes back to the system at once, so nothing is taken apart first.
    std::process::exit(if done.is_ok() { 0 } else { 1 })
}
