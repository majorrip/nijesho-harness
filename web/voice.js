// Speaking instead of typing. The sound goes to the app on this PC (rust/src/voice.rs), and text comes back.
import { ask } from "./server.js";

const RATE = 16000;
export const LANGS = [["both", "Bangla and English"], ["bn", "Bangla"], ["en", "English"]];
export const lang = () => { try { return localStorage.getItem("voice-lang") || "both"; } catch { return "both"; } };
export const setLang = (id) => { try { localStorage.setItem("voice-lang", id); } catch { /* then it is asked again */ } };

/** Listens to the microphone, or to a recording. `line` gets each thing said, `trouble` is called when it can't go on. */
export class Ears {
  constructor({ line, speaking, trouble, quiet }) { Object.assign(this, { line, speaking, trouble, quiet, wait: [], still: 0 }); }

  async open(how) { this.id = (await ask("listen", { act: "start", lang: how })).id; }
  async microphone(how) {
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      throw new Error(e.name === "NotFoundError" ? "No microphone was found on this PC." : e.name === "NotReadableError" ? "Another program uses the microphone. Close it and try again." : "Nijesho may not use the microphone. In Windows, open Settings, Privacy and security, Microphone, and allow desktop apps.");
    }
    try {
      await this.open(how);
      this.sound = new AudioContext({ sampleRate: RATE });
      await this.sound.audioWorklet.addModule("/sound.js");
      this.blocks = new AudioWorkletNode(this.sound, "blocks", { numberOfOutputs: 0 });
      this.blocks.port.onmessage = ({ data }) => { if (data === "end") this.ended?.(); else this.take(data); };
      this.sound.createMediaStreamSource(this.mic).connect(this.blocks);
      this.mic.getAudioTracks()[0].onended = () => this.broken(new Error("The microphone was disconnected."));
    } catch (e) { this.release(); if (this.id) ask("listen", { act: "stop", id: this.id }).catch(() => {}); throw e; }
  }
  /** Blocks go one after the other. When the PC is slow, the ones that wait are sent together. */
  take(data) {
    const s = new Int16Array(data);
    let top = 0;
    for (let i = 0; i < s.length; i += 8) top = Math.max(top, Math.abs(s[i]));
    this.still = top < 40 ? this.still + s.length / RATE : 0;
    this.quiet?.(this.still > 8);
    this.wait.push(data);
    this.going ||= this.pump().finally(() => { this.going = null; });
  }
  async pump() {
    while (this.wait.length && !this.dead) {
      const some = this.wait.splice(0);
      try { this.news(await ask("sound", await new Blob(some).arrayBuffer(), { id: this.id })); } catch (e) { return this.broken(e); }
    }
  }
  news(r) { for (const l of r.lines) this.line(l); this.speaking?.(r.speaking, r.ready); }
  broken(e) { if (this.dead) return; this.dead = true; this.release(); this.trouble(e); }
  release() { this.mic?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); this.sound?.close().catch(() => {}); this.mic = this.sound = null; }
  /** Stop, and wait until the last words are written down. */
  async stop() {
    if (this.dead) return;
    if (this.blocks) { await new Promise((r) => { this.ended = r; this.blocks.port.postMessage("end"); setTimeout(r, 500); }); this.release(); }
    await this.going;
    if (this.dead) return;
    this.dead = true;
    this.news(await ask("listen", { act: "stop", id: this.id }));
  }
  /** Write down a sound file. `part` hears how far it is, from 0 to 1. */
  async file(f, how, part) {
    let s;
    try { s = (await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await f.arrayBuffer())); } catch { throw new Error("This file has no sound that can be opened. MP3, M4A, WAV and OGG work."); }
    const all = [...Array(s.numberOfChannels).keys()].map((i) => s.getChannelData(i)), step = RATE * 10;
    await this.open(how);
    for (let at = 0; at < s.length && !this.dead; at += step) {
      const n = Math.min(step, s.length - at), out = new Int16Array(n);
      for (let i = 0; i < n; i++) { let x = 0; for (const c of all) x += c[at + i]; out[i] = Math.max(-1, Math.min(1, x / all.length)) * 32767; }
      this.news(await ask("sound", out.buffer, { id: this.id }));
      part((at + n) / s.length);
    }
    await this.stop();
    return s.duration;
  }
  leave() { if (this.dead) return; this.dead = true; this.release(); if (this.id) ask("listen", { act: "stop", id: this.id }).catch(() => {}); }
}

const mb = (n) => `${Math.round(n / 1e6)} MB`;

/** The part of the window that belongs to the voice: dictation and the download of the speech models. */
export const voice = {
  /** Make sure that the models are here. False: not yet. */
  async canHear() {
    const v = this.state.voice || {};
    if (v.at === "ready") return true;
    if (v.at === "load") { this.say("The speech models are still being downloaded."); return false; }
    if (!await this.sure("Download the speech models?", `Nijesho needs them once, to understand Bangla and English on this PC (${mb(v.size)}). After that it works without the internet, and your voice never leaves the PC.`, "Download")) return false;
    await this.loadVoice();
    return false;
  },
  async loadVoice() { const v = await this.act(() => ask("voice", { act: "load" })); if (v) this.setState({ voice: v, voiceBar: true }); },
  voiceHeard(v) {
    const was = this.state.voice?.at;
    this.setState({ voice: v });
    if (v.at === "ready" && was === "load") { this.setState({ voiceBar: false }); this.say("Nijesho can hear you now. Choose Dictate in the + menu, or record a meeting."); }
    for (const p of this.state.panes) p.view.voiceHeard?.();
  },
  async dictate() {
    this.setState({ attach: false });
    if (this.ears || !await this.canHear()) return;
    const chat = this.state.chat, box = document.querySelector("main .box textarea");
    let at = box && box.selectionStart < box.value.length && document.activeElement === box ? box.selectionStart : -1; // in the middle of a text
    const add = ({ text }) => this.setState((s) => {
      const old = s.drafts[chat] || "", i = at < 0 ? old.length : Math.min(at, old.length), a = old.slice(0, i), z = old.slice(i), gap = a && !/\s$/.test(a) ? " " : "";
      if (at >= 0) at = i + gap.length + text.length;
      return { drafts: { ...s.drafts, [chat]: `${a}${gap}${text}${z && !/^\s/.test(z) ? " " : ""}${z}` } };
    });
    const ears = this.ears = new Ears({ line: add, speaking: (on, ready) => this.setState({ dict: { ...this.state.dict, on, at: ready ? "on" : "start" } }), quiet: (q) => { if (this.state.dict && !!this.state.dict.quiet !== q) this.setState({ dict: { ...this.state.dict, quiet: q } }); }, trouble: (e) => { this.ears = null; this.setState({ dict: null }); this.say(e.message); } });
    this.setState({ dict: { at: "start" } });
    try { await ears.microphone(lang()); if (this.ears !== ears) ears.leave(); } catch (e) { if (this.ears === ears) this.ears = null; this.setState({ dict: null }); this.say(e.message); }
  },
  async endDictate() {
    const ears = this.ears;
    if (!ears) return;
    this.setState({ dict: { at: "end" } });
    await this.act(() => ears.stop());
    if (this.ears === ears) { this.ears = null; this.setState({ dict: null }); this.focusBox(); }
  },
  async changeLang(id) { setLang(id); if (this.ears) { await this.endDictate(); this.dictate(); } else this.setState({}); },
  voiceVals() {
    const s = this.state, v = s.voice || {}, d = s.dict, load = v.at === "load";
    const line = load ? v.wait ? "Unpacking the speech models…" : `Downloading the speech models, ${v.pct || 0}% of ${mb(v.size || 0)}` : v.at === "failed" ? v.text : "The download is stopped. What is here is kept.";
    return {
      dictOn: !!d, dictLive: d?.at === "on", dictText: !d ? "" : d.at === "start" ? "Getting ready…" : d.at === "end" ? "Writing down the last words…" : d.quiet ? "Nothing is heard. Is the microphone on?" : d.on ? "Listening…" : "Speak now. The text comes after each pause", dictCls: d?.on ? "rec" : "rec off", dictStop: () => this.endDictate(), dictEnd: d?.at === "end",
      vLangs: LANGS.map(([id, label]) => ({ key: id, label, on: lang() === id, cls: lang() === id ? "on" : "", go: () => this.changeLang(id) })),
      voiceBar: !!s.voiceBar && v.at !== "ready", voiceLine: line, voicePct: v.pct || 0, voiceLoading: load, voiceAct: async () => { const r = await this.act(() => ask("voice", { act: load ? "stop" : "load" })); if (r) this.setState({ voice: r }); }, voiceActLabel: load ? "Stop" : "Go on", voiceHide: () => this.setState({ voiceBar: false }),
      voiceAbout: v.at === "ready" ? "Dictate in the + menu, and meeting notes beside a chat. Everything is understood on this PC. The sound is not kept" : v.at === "no" || !v.at ? `To dictate and to write down meetings, Nijesho needs speech models on this PC (${mb(v.size || 0)}, once)` : line,
      voiceHas: v.at === "ready", voiceNot: v.at !== "ready" && !load, voiceGet: () => this.loadVoice(), voiceGetLabel: v.at === "stopped" || v.at === "failed" ? "Go on" : "Download", voiceDrop: async () => { if (await this.sure("Remove the speech models?", "Dictation and meeting notes stop working until you download them again. Your notes stay.", "Remove")) { const r = await this.act(() => ask("voice", { act: "remove" })); if (r) this.setState({ voice: r }); } },
    };
  },
};
