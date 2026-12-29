// Meeting notes: writes down what is said, and lets the AI make the summary and the list of tasks.
import { ask } from "./server.js";
import { h, icon } from "./dom.js";
import { ICON } from "./words.js";
import { Ears, LANGS, lang, setLang } from "./voice.js";

const clock = (n) => { n = Math.floor(n); const m = Math.floor(n / 60) % 60, s = String(n % 60).padStart(2, "0"); return n >= 3600 ? `${Math.floor(n / 3600)}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`; };
const day = (at) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const D = { stop: "M5 12l5 5L20 7", pause: "M9 5v14M15 5v14", play: "M7 4l12 8-12 8z", back: "M15 5l-7 7 7 7", bin: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13", star: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" };
const mark = (d) => { const i = icon(d); i.setAttribute("class", "i"); return i; };
const cell = (t) => String(t || "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();

export class MeetPane {
  constructor(app, chat) {
    this.app = app;
    this.chat = chat;
    this.name = "Meeting notes";
    this.body = h("div", { className: "meet" });
    this.node = h("div", { className: "pane" }, this.body);
    this.home();
  }
  button(label, d, f, main, more = {}) { return h("button", { type: "button", className: main ? "btn" : "btn2", onclick: f, ...more }, d && mark(d), label); }
  put(...x) { this.body.replaceChildren(...x.flat().filter(Boolean)); }

  // ---------- before ----------
  async home() {
    this.at = "home"; this.m = null;
    const ai = this.app.brain(), where = !ai ? "Connect an AI to get a summary and a list of tasks. Without one, you get the text." : ai.online ? `The sound stays on this PC and is not kept. For the notes, the written text goes to ${ai.name}.` : "The sound stays on this PC and is not kept.";
    const seg = h("div", { className: "seg", role: "group", ariaLabel: "Language of the meeting" }), langs = () => seg.replaceChildren(...LANGS.map(([id, label]) => { const b = h("button", { type: "button", className: lang() === id ? "on" : "", textContent: label, onclick: () => { setLang(id); langs(); } }); b.setAttribute("aria-pressed", String(lang() === id)); return b; }));
    langs();
    const v = this.app.state.voice || {}, old = h("div");
    this.bar = h("p", { className: "mute" });
    this.put(h("div", { className: "meethome" }, h("h2", { textContent: "Record a meeting" }), h("p", { textContent: `Tell everyone in the room before you start. ${where}` }), seg,
      h("div", { className: "row2" }, this.button("Start recording", ICON.meet, () => this.record(), true), this.button("Use a recording", ICON.file, () => this.pick())), this.bar), old);
    this.voiceHeard(v);
    const all = await ask("meeting").catch(() => []);
    if (this.at !== "home" || !all.length) return;
    old.append(h("h2", { className: "meeth", textContent: "Earlier meetings" }), ...all.map((m) => h("button", { type: "button", className: "row meetold", onclick: () => this.open(m.id) }, h("span", {}, h("b", { textContent: m.title || m.first || "Meeting" }), h("small", { textContent: `${day(m.at)}, ${clock(m.secs || 0)}` })))));
  }
  voiceHeard() { const v = this.app.state.voice || {}; if (this.at === "home") this.bar.textContent = v.at === "load" ? v.wait ? "Unpacking the speech models…" : `Downloading the speech models, ${v.pct || 0}%` : ""; }
  async open(id) { const m = await this.app.act(() => ask("meeting", undefined, { id })); if (m) { this.m = m; this.done(); } }

  // ---------- while it is recorded ----------
  fresh() { this.m = { id: [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join(""), at: Date.now(), secs: 0, lines: [], notes: null }; }
  ear() {
    const from = this.m.secs; // after a pause, the clock goes on
    return new Ears({ line: (l) => { this.m.lines.push({ at: Math.round(from + l.from), text: l.text }); this.keep(); this.lines(); }, speaking: (on, ready) => { this.ready = ready; this.dot?.classList.toggle("off", !on); this.tick(); }, quiet: (q) => { if (this.warn) this.warn.hidden = !q; }, trouble: (e) => { this.pause(true); this.app.say(e.message); } });
  }
  async record() {
    if (this.app.ears) return this.app.say("Stop dictating first.");
    if (!await this.app.canHear()) return;
    if (!this.m) this.fresh();
    const ears = this.ears = this.ear();
    this.running(true);
    try { await ears.microphone(lang()); } catch (e) { this.ears = null; this.app.say(e.message); return this.m.lines.length ? this.running(false) : this.home(); }
    if (this.ears !== ears) return ears.leave();
    this.since = Date.now() - this.m.secs * 1000;
    this.timer = setInterval(() => this.tick(), 500);
    this.tick();
  }
  running(on) {
    this.at = on ? "on" : "pause";
    this.time = h("b", { className: "meettime" });
    this.warn = h("p", { className: "trouble", hidden: true, textContent: "Nothing is heard. Is the microphone on?" });
    this.said = h("div");
    this.put(h("div", { className: "row2 meetbar" }, this.dot = h("span", { className: `rec${on ? "" : " off"}` }), this.time, on ? this.button("Pause", D.pause, () => this.pause()) : this.button("Go on", D.play, () => this.record()), this.button("Stop and make notes", D.stop, () => this.finish(), true)), this.warn, this.said);
    this.lines(); this.tick();
  }
  tick() { if (this.at === "on" && this.since) this.m.secs = (Date.now() - this.since) / 1000; if (this.time && (this.at === "on" || this.at === "pause")) this.time.textContent = this.at === "pause" ? `Paused at ${clock(this.m.secs)}` : this.ready && this.since ? `Recording ${clock(this.m.secs)}` : "Getting ready…"; }
  async rest() { clearInterval(this.timer); this.tick(); this.since = 0; this.ready = false; const ears = this.ears; this.ears = null; if (ears) await this.app.act(() => ears.stop()); }
  async pause(broken) { if (this.at !== "on") return; if (broken) { clearInterval(this.timer); this.tick(); this.since = 0; this.ears = null; } else await this.rest(); if (this.at === "on") this.running(false); }
  async finish() {
    this.put(h("p", { className: "meetwait", textContent: "Writing down the last words…" }));
    await this.rest();
    if (!this.m.lines.length) { this.app.say("Nobody spoke, so there is nothing to write."); return this.home(); }
    this.keep(); this.done();
    if (this.app.brain()) this.think();
  }
  async pick() {
    if (this.app.ears) return this.app.say("Stop dictating first.");
    if (!await this.app.canHear()) return;
    this.app.chooseFiles(async ([f]) => {
      if (!f) return;
      this.fresh();
      this.at = "file";
      const p = h("p", { className: "meetwait", textContent: "Opening the recording…" });
      this.said = h("div");
      this.put(h("div", { className: "row2 meetbar" }, p, this.button("Stop", "", () => { this.ears?.leave(); })), this.said);
      const ears = this.ears = this.ear();
      try { this.m.secs = 0; const secs = await ears.file(f, lang(), (x) => { p.textContent = `Writing down ${f.name}, ${Math.round(x * 100)}%`; }); this.m.secs = secs || this.m.lines.at(-1)?.at || 0; } catch (e) { ears.leave(); this.app.say(e.message); }
      this.ears = null;
      if (this.m.lines.length) { this.keep(); this.done(); if (this.app.brain()) this.think(); } else { this.app.say("No words were found in this recording."); this.home(); }
    }, "audio/*,video/mp4,.m4a,.ogg,.opus");
  }
  keep() { this.app.act(() => ask("meeting", this.m)); }

  // ---------- after ----------
  /** A text that can be corrected where it stands. */
  text(tag, o, get, set) {
    const e = h(tag, { ...o, textContent: get(), spellcheck: false });
    e.setAttribute("contenteditable", "plaintext-only");
    e.setAttribute("role", "textbox");
    e.addEventListener("keydown", (k) => { if (k.key === "Enter" && !k.isComposing) { k.preventDefault(); e.blur(); } });
    e.addEventListener("blur", () => { const t = e.textContent.trim(); if (t !== get()) { set(t); this.keep(); } });
    return e;
  }
  lines() {
    if (!this.said) return;
    const near = this.body.scrollHeight - this.body.scrollTop - this.body.clientHeight < 80;
    for (const l of this.m.lines.slice(this.said.childElementCount)) this.said.append(h("p", { className: "meetline" }, h("span", { className: "mute", textContent: clock(l.at) }), " ", this.text("span", { ariaLabel: `What was said at ${clock(l.at)}` }, () => l.text, (t) => { l.text = t; })));
    if (near && this.at !== "done") this.body.scrollTop = this.body.scrollHeight;
  }
  done() {
    this.at = "done";
    const m = this.m, n = m.notes;
    this.said = h("div");
    const head = h("div", { className: "row2 meetbar" }, h("button", { type: "button", className: "ico tip down", ariaLabel: "All meetings", onclick: () => this.home() }, icon(D.back)), h("span", { className: "mute", style: "flex:1", textContent: `${day(m.at)}, ${clock(m.secs)}` }),
      h("button", { type: "button", className: "ico tip down", ariaLabel: "Delete this meeting", onclick: () => this.drop() }, icon(D.bin)), this.button(n ? "Write again" : "Write the notes", D.star, () => this.think(), !n), this.button("Save as Word", ICON.doc, () => this.word(), !!n));
    const parts = [head];
    if (this.busy) parts.push(h("p", { className: "meetwait", textContent: "Nijesho is writing the notes…" }));
    if (this.trouble) parts.push(h("p", { className: "trouble", textContent: this.trouble }));
    if (n) {
      parts.push(this.text("h2", { className: "meettitle", ariaLabel: "Title" }, () => n.title, (t) => { n.title = t; }), this.text("p", { className: "meetsum", ariaLabel: "Summary" }, () => n.summary, (t) => { n.summary = t; }));
      if (n.points.length) parts.push(h("h2", { className: "meeth", textContent: "Decisions and facts" }), h("ul", { className: "meetpoints" }, ...n.points.map((_, i) => h("li", {}, this.text("span", { ariaLabel: "Point" }, () => n.points[i], (t) => { n.points[i] = t; })))));
      if (n.tasks.length) parts.push(h("h2", { className: "meeth", textContent: "Tasks" }), ...n.tasks.map((t) => {
        const what = this.text("span", { style: "flex:1", ariaLabel: "Task" }, () => t.what, (x) => { t.what = x; }), box = h("input", { type: "checkbox", checked: !!t.on, ariaLabel: `Done: ${t.what}`, onchange: () => { t.on = box.checked; row.classList.toggle("over", t.on); this.keep(); } });
        const row = h("div", { className: `meettask${t.on ? " over" : ""}` }, box, what, h("span", { className: "mute", textContent: [t.who, t.when].filter(Boolean).join(", ") }));
        return row;
      }));
    }
    parts.push(h("h2", { className: "meeth", textContent: "What was said" }), h("p", { className: "mute", textContent: "Written by the PC, so check names and numbers. Click a line to correct it." }), this.said);
    this.put(parts);
    this.lines();
    this.body.scrollTop = 0;
  }
  async think() {
    if (this.busy) return;
    if (!this.app.brain()) return this.app.addAi();
    const m = this.m, show = () => { if (this.m === m && this.at === "done") this.done(); };
    this.busy = true; this.trouble = ""; show();
    try {
      const r = await ask("meeting/notes", { chat: this.chat || this.app.state.chat, text: m.lines.map((l) => `[${clock(l.at)}] ${l.text}`).join("\n") });
      const t = (x) => (typeof x === "string" ? x : x == null ? "" : String(x)).trim();
      m.notes = { title: t(r.title) || "Meeting", summary: t(r.summary), points: (Array.isArray(r.points) ? r.points : []).map(t).filter(Boolean), tasks: (Array.isArray(r.tasks) ? r.tasks : []).map((x) => (typeof x === "string" ? { what: x, who: "", when: "" } : { what: t(x?.what), who: t(x?.who), when: t(x?.when) })).filter((x) => x.what) };
      await ask("meeting", m);
    } catch (e) { if (this.m === m) this.trouble = e.message; }
    this.busy = false; show();
  }
  async drop() { if (!await this.app.sure("Delete this meeting?", "The notes and the text are deleted from this PC. A Word file you saved stays.", "Delete")) return; await this.app.act(() => ask("meeting", { id: this.m.id, drop: true })); this.home(); }
  async word() {
    const m = this.m, n = m.notes, title = cell(n?.title) || "Meeting";
    const text = [`# ${title}`, `${day(m.at)}, ${clock(m.secs)}`, ...(n ? ["## Summary", n.summary, ...(n.points.length ? ["## Decisions and facts", ...n.points.map((p) => `- ${p}`)] : []), ...(n.tasks.length ? ["## Tasks", "| Task | Who | When | Done |", "| --- | --- | --- | --- |", ...n.tasks.map((t) => `| ${cell(t.what)} | ${cell(t.who)} | ${cell(t.when)} | ${t.on ? "Yes" : ""} |`)] : [])] : []), "## What was said", ...m.lines.map((l) => `${clock(l.at)}  ${l.text}`)].join("\n");
    await this.app.saveWord(this.chat, title, text);
  }
  async leave() { return this.at !== "on" && this.at !== "file" || await this.app.sure("Stop the recording?", "What was written down so far is kept under Earlier meetings.", "Stop and close"); }
  close() { clearInterval(this.timer); this.ears?.leave(); }
}
