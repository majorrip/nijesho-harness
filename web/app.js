// The window: what is shown, and what each button does. The work itself happens in the Rust part (rust/src).
import { Screen } from "./dom.js";
import screen from "./screen.js";
import { ICON, LEARN, MENU } from "./words.js";
import { markdown, difference } from "./text.js";
import { ask } from "./server.js";
import { setup, why } from "./setup.js";
import { panes, PANES } from "./panes.js";
import { agents } from "./agents.js";
import { ready } from "./ready.js";
import { voice } from "./voice.js";
import { plugins } from "./plugins.js";
import { updates } from "./updates.js";
import { models } from "./models.js";
import { google } from "./google.js";
import { run as python } from "./python.js";

const KINDS = {
  small: ["", "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"], office: ["navy", "M4 5h16v5H4zM4 14h16v5H4zM8 7.500h.01M8 16.500h.01"], own: ["blue", "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"],
}, ONLINE = ["green", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"];
const EFFORT = { minimal: ["Least", "Answers almost at once."], low: ["Low", "Quickest and cheapest. Good for short questions."], medium: ["Medium", "A good balance for most things."], high: ["High", "Thinks longer. Better for hard jobs, but slower and costs more."], xhigh: ["Extra", "For very long, hard jobs. Slow and costly."], max: ["Max", "Thinks as long as it can. The slowest and costliest choice."] };
const TABS = { you: ["Profile and look", ICON.user], ai: ["AI and voice", "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"], privacy: ["Privacy and files", "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"], jobs: ["Jobs and agents", ICON.play], updates: ["Updates", "M12 4v11M8 11l4 4 4-4M5 20h14"] };
const SWITCHES = {
  privacy: [["ask", "Ask before changing files", "Nijesho waits for your Allow. Off means it changes files in the folder you opened without asking"], ["commands", "Commands in your folder", "For programmers. Nijesho may suggest a command, and it runs only after you say yes, each time"]],
  jobs: [["plan", "Show a plan before big jobs", "You can change the steps, then press Start"], ["notify", "Tell me when a job is done", "A note in the window, if you are busy with another chat"], ["suggest", "Make agents from repeated jobs", "When you ask for the same kind of job three times, Nijesho makes an agent, switched off, and tells you"], ["background", "Let agents run in the background", "Nijesho starts with Windows, without a window, when an agent is on"]],
};
const LESSONS = ["files", "private", "bangla", "write", "code", "control", "repeat", "quick", "memory", "skill"];
const LOGS = { read: ["Read", ""], file: ["Changed a file", "green"], folder: ["Opened a folder", "blue"], command: ["Ran a command", "amber"], agent: ["Agent", "blue"], out: ["Sent out", "amber"], no: ["Not allowed", "navy"], ai: ["AI", "blue"], undo: ["Undone", "navy"], skill: ["Skill", "green"], update: ["Updated", "blue"], code: ["Claude Code", ""] };
const HELP = [
  ["Can I rename a chat or a thread?", "Yes. Click its name at the top, type your own and press Enter. Nijesho names new chats by itself, but it never changes a name you gave."],
  ["Can I close or minimize a thread?", "Yes. Open the thread, then press the line to minimize it or the cross to close it. A minimized one waits at the bottom of the right column. A closed one stays in the list under Context, so nothing is lost. Drag the edge of the column to make it wider."],
  ["How do I use a skill in a chat?", "Type / and choose from the list, or use the + button beside the message box. You can also just ask, and Nijesho picks a fitting skill by itself."],
  ["How do I give a job to an agent?", "Type @ and choose the agent, then write what this time is about. Its steps and its questions appear in the chat. You can also press Start on its page. “Agents (dalals)” in the menu shows all of them and lets you make new ones."],
  ["How do I connect or change the AI?", "Press the name of the AI in the message box, or open Settings and choose AI and voice. Nijesho works with Ollama, LM Studio, an office server or an online service."],
  ["Can I use my Claude plan instead of a key?", "Yes, with Claude Code. Press Connect an AI and then Open Claude Code, or press + at the top of the right column. It is Anthropic’s own program: you sign in there with your Pro, Max, Team or Enterprise plan, and it works in the folder of this chat. Nijesho’s own chats can’t use that plan, because Anthropic doesn’t allow other apps to. For those you need a key or another AI."],
  ["What is a thread?", "A side conversation of the same chat, about one answer. The main chat stays tidy. Press “Open a thread from here” under an answer."],
  ["What is the context?", "Everything the AI can see in this chat: your messages, files, rules and what it remembers. Every AI has room for only so much. When it fills up, Nijesho takes out old file contents first and keeps notes of what was said."],
  ["Where are my files and chats?", "Your chats are saved on this PC only. Every chat has its own files. They are in Documents, Nijesho, in a folder with the date and the first words of the chat. With a folder open, new files go there instead."],
  ["Can it work with my email and calendar?", "Yes, with Gmail and Google Calendar. Open Email or Calendar on the left and sign in with Google. In a chat you can then ask what came in today, or to plan a meeting. Nijesho always shows you an email or an event before it sends or changes anything."],
  ["How do I get another AI model, or remove one?", "Open Settings, AI and voice. Under AI models on this PC you see what this PC can run. Press Download, and it starts by itself when it is ready. Remove frees the space again."],
  ["How do I use files from an older chat?", "A new chat knows nothing from other chats. Type # in the message box, or press + and An older chat, and choose it. Its files and what was said there come in as copies. You can also just write which chat you mean, and Nijesho asks before it brings it in."],
  ["Which files can it read?", "Word, Excel, PDF with text, CSV, plain text and program code. It also reads photos and scanned pages, in Bangla and English. Check names and numbers in those."],
  ["What is a plugin?", "It lets Nijesho use another program, such as Notion or GitHub, or teaches it a whole kind of work. Open Plugins on the left. For every action you choose Always, Ask first or Never."],
  ["Can I speak instead of typing?", "Yes. Press the + button beside the message box and choose Dictate. Nijesho writes down Bangla and English on this PC, and the sound is not kept."],
  ["Can it write down a meeting?", "Yes. Press + at the top of the right column and choose Meeting notes. You get the text, a summary and the tasks, and can save them as a Word file."],
];
const DAY = 86400000, num = (n) => (n || 0).toLocaleString("en"), short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}m` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n || 0));
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const seg = (list, now, f) => list.map(([id, label, d]) => ({ label, d, on: now === id, cls: now === id ? "on" : "", go: () => f(id) }));
const time = (at) => { const d = new Date(at), today = new Date().toDateString() === d.toDateString(); return `${today ? "Today" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${d.toTimeString().slice(0, 5)}`; };
const enter = (f) => (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); f(); } };
const later = (f, ms = 40) => setTimeout(f, ms);

class App extends Screen {
  state = { ready: false, settings: {}, chats: [], live: {}, ai: { usual: "", list: [] }, skills: [], view: "chat", chat: "", open: null, right: "context", rightOpen: innerWidth > 1080, left: innerWidth > 760, drafts: {}, tDrafts: {}, files: [], use: [], steers: {}, setTab: "you", range: "week", hold: {}, panes: [], agents: [], runs: {}, nodes: [], edges: [], agentUse: null };
  nodes = new WeakMap();

  on(name) { return !this.state.settings.off?.[name]; }
  say(toast) { clearTimeout(this.toastTimer); this.setState({ toast }); this.toastTimer = setTimeout(() => this.setState({ toast: "" }), Math.max(2600, toast.length * 60)); }
  /** Do something with the server, and tell the user when it fails. */
  async act(f) { try { return await f(); } catch (e) { this.say(e.message); return undefined; } }
  page(q) { return this.act(() => ask("page", { q })); }
  async save(o) { const settings = await this.act(() => ask("settings", o)); if (settings) this.setState({ settings }); return settings; }
  sure(title, text, label) { return new Promise((r) => { this.setState({ sure: { title, text, label, end: (v) => { this.setState({ sure: null }); r(v); } } }); later(() => document.querySelector("#sureno")?.focus()); }); }

  // ---------- data ----------
  async load() {
    const d = await ask("start");
    this.setState({ ready: true, version: d.version, settings: d.settings, chats: d.chats, live: d.live, ai: d.ai, skills: d.skills, agents: d.agents, own: d.own, small: d.small, google: d.google, voice: d.voice, plugins: d.plugins, window: d.window, quick: d.quick, windows: d.windows, up: d.update });
    return d;
  }
  refresh() { // many events close together need one look
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.act(async () => { const d = await ask("start"); this.setState({ chats: d.chats, live: d.live, settings: d.settings }); }), 80);
  }
  async openChat(id) {
    try {
      const open = await ask("chat", undefined, { id });
      if (this.state.chat === id) this.setState({ open });
      return open;
    } catch (e) { if (this.state.chat === id) { this.say(e.message); this.newChat(); } }
  }
  listen() {
    const events = new EventSource("/api/events");
    events.onopen = () => { if (this.gone) { this.gone = false; this.setState({ lost: false }); this.load().then(() => this.state.chat && this.openChat(this.state.chat)).catch(() => {}); } };
    events.onerror = () => { this.gone = true; clearTimeout(this.lostTimer); this.lostTimer = setTimeout(() => this.gone && this.setState({ lost: true }), 3000); };
    events.onmessage = ({ data }) => this.heard(JSON.parse(data));
  }
  heard(e) {
    const s = this.state, key = e.thread ? `${e.chat}/${e.thread}` : e.chat;
    if (e.t === "live") { this.setState((z) => ({ live: { ...z.live, [key]: e.live } })); if (e.chat === s.chat) this.follow(e.thread); }
    else if (e.t === "end") {
      this.setState((z) => { const live = { ...z.live }, steers = { ...z.steers }; if (e.chat !== z.chat) { delete live[key]; delete steers[key]; } return { live, steers }; });
      if (e.chat === s.chat) this.openChat(e.chat).then(() => { this.setState((z) => { const live = { ...z.live }, steers = { ...z.steers }; delete live[key]; delete steers[key]; return { live, steers }; }); this.follow(e.thread); if (s.right === "context") this.lookFiles(); });
      if ((e.chat !== s.chat || s.view !== "chat" || document.hidden) && this.on("notify") && s.chats.some((c) => c.id === e.chat)) this.setState({ note: { go: () => this.goChat(e.chat), title: s.chats.find((c) => c.id === e.chat).title || "A chat", text: "is done" } });
      this.refresh();
    } else if (e.t === "chat") { this.refresh(); if (e.chat === s.chat && !this.live()) this.openChat(e.chat); }
    else if (e.t === "refs") { if (e.chat === s.chat) this.openChat(e.chat); }
    else if (e.t === "gone") { this.refresh(); if (e.chat === s.chat) this.newChat(); }
    else if (e.t === "steer") { this.setState((z) => ({ steers: { ...z.steers, [key]: [...(z.steers[key] || []), e.text] } })); this.follow(e.thread); }
    else if (e.t === "web") this.webHeard(e);
    else if (e.t === "show") { if (e.chat !== s.chat || s.view !== "chat") this.goChat(e.chat); }
    else if (e.t === "files") { this.filesHeard(e); if (s.right === "context") this.lookFiles(); }
    else if (e.t === "settings") this.setState({ settings: e.settings });
    else if (e.t === "ai") this.setState({ ai: e.ai });
    else if (e.t === "small") this.smallHeard(e.small);
    else if (e.t === "google") this.googleHeard(e.google);
    else if (e.t === "signed") this.signedHeard(e);
    else if (e.t === "voice") this.voiceHeard(e.voice);
    else if (e.t === "plugin") this.plugHeard(e);
    else if (e.t === "update") this.updateHeard(e.update);
    else if (e.t === "login") this.signedIn(e);
    else if (e.t === "python") python(e).then((value) => ask("reply", { id: e.reply, value })).catch(() => {});
    else if (e.t === "agents" || e.t === "run" || e.t === "ran") this.agentHeard(e);
    else if (e.t === "again") this.load().then(() => this.state.chat && this.openChat(this.state.chat)).catch(() => {});
  }
  live(thread) { return this.state.live[thread ? `${this.state.chat}/${thread}` : this.state.chat]; }
  async lookFiles() { const chat = this.state.chat, folder = await ask("files", undefined, { chat }).catch(() => null); if (chat === this.state.chat) this.setState({ folder }); }

  // ---------- moving around ----------
  closeMenus = () => this.setState({ attach: false, aiMenu: false, plus: false, picker: null, mQ: "" });
  go(view, more) {
    this.closeMenus();
    this.setState({ view, query: "", left: innerWidth > 760, edit: null, factEd: null, guardSee: false, ...more });
    if (view === "usage") this.act(async () => this.setState({ usage: await ask("usage") }));
    if (view === "activity") this.act(async () => this.setState({ log: await ask("log") }));
    if (view === "memory") this.loadRules();
  }
  async goChat(id) {
    this.go("chat", { chat: id, open: this.state.chat === id ? this.state.open : null, right: "context", files: [], use: [], folder: null });
    await this.openChat(id);
    this.follow("", true);
    this.lookFiles();
  }
  async newChat() {
    // An empty chat is used again, so that they do not pile up.
    const empty = this.state.chats.find((c) => c.empty && !c.named && !this.state.panes.some((p) => p.chat === c.id));
    const c = empty || await this.act(() => ask("chat", {}));
    if (!c) return;
    if (!empty) this.setState((s) => ({ chats: [c, ...s.chats] }));
    const { picks } = this.state.settings; // the model and effort chosen last, for each AI
    if (empty || picks) await this.changeChat(c.id, { fresh: !!empty, ...(picks ? { picks } : {}) });
    await this.goChat(c.id);
    this.focusBox();
  }
  drawn() { // the open tab of the side column stays in sight
    const t = document.querySelector(".right .tab.on"), key = t && `${t.textContent}|${t.parentElement.clientWidth}`;
    if (key && key !== this.tabSeen) t.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.tabSeen = key;
  }
  focusBox() { later(() => document.querySelector("main .box textarea")?.focus()); }
  async changeChat(id, o) { const c = await this.act(() => ask("chat", { id, ...o })); if (c) this.setState((s) => ({ chats: s.chats.map((x) => (x.id === id ? { ...x, ...c } : x)), open: s.open?.id === id ? { ...s.open, ...c } : s.open })); return c; }
  follow(thread, always) { // stay at the end, unless the user scrolled up to read
    const box = document.querySelector(thread ? ".threadlog" : ".talklog");
    if (box && (always || box.scrollHeight - box.scrollTop - box.clientHeight < 160)) later(() => { box.scrollTop = box.scrollHeight; }, 20);
    else if (!box && always) later(() => this.follow(thread, true), 60);
  }
  componentDidMount() {
    this.listen();
    this.load().then((d) => {
      this.newChat();
      const now = d.news?.[0];
      if (now) { this.tell({ label: "See it", title: now.name, text: "now works as a plugin", go: () => { this.lookPlugs({ q: now.name }); this.go("plugins"); } }); this.save({ tell: d.settings.tell.filter((k) => !d.news.some((x) => x.key === k)) }); }
      if (!d.settings.setup) this.firstSetup();
      else if (d.update) this.updateLoaded(d.update);
    }).catch((e) => this.say(e.message));
    addEventListener("page", (e) => this.page(e.detail));
    addEventListener("keydown", (e) => {
      if (e.key === "Escape") { if (this.state.sure) this.state.sure.end(false); else this.closeMenus(); }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") { e.preventDefault(); this.newChat(); }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); document.querySelector("header input")?.focus(); }
    });
    let was = innerWidth;
    addEventListener("resize", () => {
      const now = innerWidth;
      if (was > 1080 && now <= 1080) this.setState({ rightOpen: false });
      if (was <= 1080 && now > 1080) this.setState({ rightOpen: true });
      if ((was > 760) !== (now > 760)) this.setState({ left: now > 760 });
      was = now;
    });
  }

  // ---------- a chat ----------
  spoken(text) { // "/name" at the start chooses a skill
    const m = text.match(/^\/([\w-]+)\s*([\s\S]*)$/), found = m && this.state.skills.find((x) => x.on && x.id === m[1].toLowerCase());
    return found ? { use: [found.id], text: m[2] } : { use: [], text };
  }
  async send() {
    const s = this.state, id = s.chat, typed = (s.drafts[id] || "").trim();
    if (s.agentUse) {
      this.setState({ drafts: { ...s.drafts, [id]: "" }, agentUse: null, picker: null });
      const r = await this.act(() => ask("agent/run", { id: s.agentUse.id, chat: id, text: typed }));
      if (!r) return this.setState({ agentUse: s.agentUse, drafts: { ...this.state.drafts, [id]: typed } });
      this.refresh();
      await this.openChat(id);
      return this.follow("", true);
    }
    const said = this.spoken((s.drafts[id] || "").trim()), use = [...new Set([...s.use, ...said.use])], files = s.files.filter((f) => f.name).map((f) => f.name);
    const text = said.text.trim() || (use.length ? "Help me with this skill." : files.length ? "Look at this file." : "");
    if (!text || s.files.some((f) => f.busy)) return;
    this.setState({ drafts: { ...s.drafts, [id]: "" }, files: [], use: [], picker: null, guardSee: false, masked: null });
    if (await this.ask(id, { text, use, files }) === undefined) this.setState((z) => ({ drafts: { ...z.drafts, [id]: z.drafts[id] || text }, files: s.files, use }));
  }
  async ask(chat, b) {
    const ok = await this.act(async () => { await ask("send", { chat, ...b }); return true; });
    this.refresh();
    if (ok && chat === this.state.chat) { await this.openChat(chat); this.follow(b.thread, true); }
    return ok;
  }
  async retryLast(chat) {
    const c = await this.openChat(chat), at = c ? c.messages.findLastIndex((m) => m.role === "user" && !m.more?.hidden && !m.more?.steer) : -1;
    if (at >= 0) { const m = c.messages[at]; this.ask(chat, { text: m.text, at, use: m.more?.use || [], files: m.more?.files || [] }); }
  }
  draft(text) {
    const s = this.state, m = !s.agentUse && (text.match(/^(\/)([\w-]*)$/) || text.match(/^([@#])([^\n]{0,40})$/));
    this.setState({ drafts: { ...s.drafts, [s.chat]: text }, picker: m ? { kind: { "@": "agent", "#": "chat" }[m[1]] || "skill", q: m[2].toLowerCase(), at: 0 } : null });
    if (m && m[1] !== "#") this.offerReady(m[1] === "@" ? "agent" : "skill", m[2].toLowerCase());
    clearTimeout(this.guardTimer);
    if (!this.brain()?.online || !this.on("guard") || text.length < 6) return this.setState({ masked: null });
    this.guardTimer = setTimeout(async () => { const g = await ask("guard", { q: text }).catch(() => null); if (this.state.drafts[s.chat] === text) this.setState({ masked: g?.hidden ? g : null }); }, 350);
  }
  /** Point to an older chat: copies of its files and what was said there come into this one. */
  async refer(old) {
    const chat = this.state.chat, r = await this.act(() => ask("refer", { chat, old: old.id }));
    if (!r) return;
    this.setState((z) => ({ drafts: { ...z.drafts, [chat]: "" }, picker: null }));
    await this.openChat(chat); this.focusBox();
    this.say(`“${old.name}” is here${r.files.length ? `, with ${r.files.length} ${r.files.length === 1 ? "file" : "files"}` : ". It has no files"}.`);
  }
  async attach(list) {
    const chat = this.state.chat;
    this.setState({ attach: false });
    for (const file of list) {
      const mark = {};
      this.setState((s) => ({ files: [...s.files, { mark, name: file.name, busy: true }] }));
      const got = file.size > 100e6 ? (this.say(`${file.name} is larger than 100 MB.`), undefined) : await this.act(() => ask("attach", file, { chat, name: file.name }));
      this.setState((s) => ({ files: s.files.flatMap((f) => (f.mark !== mark ? [f] : got ? [{ mark, name: got.name }] : [])) }));
    }
    this.focusBox();
  }
  chooseFiles(take, accept) { const i = document.createElement("input"); i.type = "file"; i.multiple = true; if (accept) i.accept = accept; i.onchange = () => take([...i.files]); i.click(); }
  async pickFolder(chat = this.state.chat) {
    this.closeMenus();
    const f = await this.act(() => ask("folder", { chat }));
    if (f?.folder) { this.say(`Nijesho can now work in ${f.name}.`); await this.openChat(chat); this.lookFiles(); this.setState({ right: "context" }); }
    return f?.folder;
  }
  brain(chat = this.state.open) {
    const { list, usual } = this.state.ai;
    return list.find((a) => a.id === chat?.ai) || list.find((a) => a.id === usual) || list[0];
  }
  mode(a, chat = this.state.open) {
    const p = chat?.picks?.[a.id] || {}, id = (a.kind !== "small" || a.models.some((x) => x.id === p.m)) && p.m || a.model, m = a.models.find((x) => x.id === id) || { id, name: id, effort: [] };
    return { m: id, name: m.name || id, levels: m.effort || [], e: (m.effort || []).includes(p.e) ? p.e : (m.effort || []).includes(a.level) ? a.level : "" };
  }
  text(m, key = m) { if (!this.nodes.has(key)) this.nodes.set(key, markdown(m.text)); return this.nodes.get(key); }
  startRen(key, text) { this.setState({ ren: { key, text, chat: this.state.chat } }); later(() => { const e = document.querySelector(".nmin"); e?.focus(); e?.select(); }); }
  async saveRen() {
    const q = this.state.ren, text = q?.text.trim();
    this.setState({ ren: null });
    if (!text) return;
    if (q.key === "chat") this.changeChat(q.chat, { title: text });
    else { await this.act(() => ask("thread", { chat: q.chat, id: q.key, name: text })); this.openChat(q.chat); }
  }

  question(live, thread) {
    const none = { plain: "", canAll: false, file: false, command: false, plan: false, steps: [] }, a = live?.ask;
    if (!a) return none;
    const reply = async (value) => { if (await this.act(async () => { await ask("reply", { id: a.reply, value }); return true; })) this.setState({ planAt: null }); };
    const base = { ...none, title: a.q, no: () => reply("no"), yes: () => reply("yes"), all: () => reply("all") };
    if (a.kind === "web") return { ...base, file: true, diff: null, plain: a.after || "", canAll: false };
    if (a.kind === "mail") return { ...base, file: true, diff: null, plain: a.after || "", canAll: false };
    if (a.kind === "plugin") return { ...base, file: true, diff: null, plain: a.after || "", canAll: true };
    if (a.kind === "command") return { ...base, command: true, line: a.after, where: this.state.open?.folderName };
    if (a.kind === "plan") {
      const p = this.state.planAt?.id === a.reply ? this.state.planAt : { id: a.reply, steps: a.steps, text: "" }, put = (o) => this.setState({ planAt: { ...p, ...o } });
      const add = () => (p.text.trim() ? [...p.steps, p.text.trim()] : p.steps);
      return { ...base, plan: true, steps: p.steps.map((text, i) => ({ n: i + 1, text, key: `${i}${text}`, open: p.steps.length > 1, drop: () => put({ steps: p.steps.filter((_, j) => j !== i) }) })), text: p.text, onText: (e) => put({ text: e.target.value }), add: (e) => { e.preventDefault(); put({ steps: add(), text: "" }); }, go: () => reply({ go: true, steps: add() }), no: () => reply({ go: false }) };
    }
    if (this.askSeen !== a.reply) { this.askSeen = a.reply; this.askDiff = a.after == null ? null : difference(a.before, a.after); this.follow(thread, true); }
    return { ...base, file: true, diff: this.askDiff, canAll: true };
  }

  // The messages of a chat, with the tools of one answer folded into it.
  bubbles(talk, thread = "") {
    const s = this.state, id = s.chat, busy = !!this.live(thread), out = [], lastAsk = talk.findLastIndex((m) => m.role === "user" && !m.more?.hidden && !m.more?.steer);
    let steps = [];
    talk.forEach((m, i) => {
      const more = m.more || {};
      if (more.hidden || busy && i > lastAsk && m.role !== "user") return; // what the running job does is shown below
      if (m.role === "tool") { steps.push({ say: more.say || "Used a tool", cls: more.ok === false ? "bad" : "", out: more.ok === false ? m.text.slice(0, 400) : "" }); return; }
      if (m.role === "user") {
        const ed = !thread && s.edit?.i === i ? s.edit : null, versions = more.versions || 0, at = more.version || 0, swap = (to) => async () => { await this.act(() => ask("version", { chat: id, thread, at: i, to })); this.openChat(id); };
        const tags = [...(more.agentName ? [{ name: more.agentName, d: MENU.agent }] : []), ...(more.useNames || []).map((name) => ({ name, d: ICON.star })), ...(more.files || []).map((name) => ({ name, d: ICON.file }))];
        steps = more.steer ? steps : [];
        out.push({ key: `u${i}`, me: !ed, said: m.text, text: m.text, steer: !!more.steer, hasTags: tags.length > 0, tags, canEdit: !ed && !more.steer && !busy && !more.agentName, many: versions > 1, which: `${at + 1} of ${versions}`, first: at === 0, last: at === versions - 1, prev: swap(at - 1), next: swap(at + 1), side: "flex-end", pad: "9px 14px", bg: "var(--pink)",
          edit: () => { this.setState({ edit: { i, text: m.text } }); later(() => document.querySelector(".editbox")?.focus()); }, editing: !!ed, edText: ed?.text ?? "", onEd: (e) => this.setState({ edit: { i, text: e.target.value } }), cancelEdit: () => this.setState({ edit: null }),
          saveEdit: (e) => { e.preventDefault(); if (ed.text.trim()) { this.setState({ edit: null }); this.ask(id, { text: ed.text.trim(), at: i, use: more.use || [], files: more.files || [] }); } }, edNote: talk.slice(i + 1).some((x) => x.more?.changes?.length) ? "Files it already changed stay changed. Use “Undo the whole job” to put them back." : "The old answer is kept. You can go back to it." });
        return;
      }
      const next = talk[i + 1], final = !next || next.role === "user" && !next.more?.steer;
      if (!final && !more.by) { if (m.text.trim() && next?.role === "tool") steps.push({ say: m.text.trim(), cls: "talk", out: "" }); return; }
      const trouble = more.error === "NO_AI" ? "No AI is connected yet. Connect one, and Nijesho answers this message." : more.error || (more.cut && !m.text.startsWith("I stopped after") ? "The answer was cut off, because the AI reached its limit for one answer. Write “go on” to get the rest." : more.stopped && !m.text.trim() ? "Stopped." : "");
      const undone = s.undone?.[more.job] ?? more.undone, isLast = !busy && i > lastAsk && final, done = steps;
      steps = [];
      out.push({ key: `a${i}`, plain: true, html: m.text.trim() ? this.text(m) : null, trouble, bad: !!trouble, steps: done.length ? done : null, stepsTitle: `${count(done.filter((x) => x.cls !== "talk").length, "step")}${more.secs ? `, ${more.secs < 90 ? count(more.secs, "second") : `${Math.round(more.secs / 60)} minutes`}` : ""}`, by: [more.by, more.stopped && "stopped by you", more.hidden && `${more.hidden} private details were hidden`].filter(Boolean).join(", "), side: "flex-start", pad: "0", bg: "transparent",
        ...this.changed(more, undone), ...this.agentCards(more), canRetry: isLast && lastAsk >= 0 && !more.memory && !more.run && more.error !== "NO_AI", retry: () => { const q = talk[lastAsk]; this.ask(id, { text: q.text, at: lastAsk, use: q.more?.use || [], files: q.more?.files || [] }); }, resume: isLast && (more.stopped || more.cut), goOn: () => this.ask(id, { text: "Go on." }), normal: !!m.text.trim() && !more.error && !more.memory,
        noAi: more.error === "NO_AI", copy: async () => { await navigator.clipboard.writeText(m.text); this.say("Copied."); }, thread: () => this.newThread(i, m.text), skill: () => this.skillFrom(i) });
    });
    for (const [k, text] of (s.steers[thread ? `${id}/${thread}` : id] || []).entries()) out.push({ key: `s${k}`, me: true, steer: true, said: text, text, tags: [], hasTags: false, side: "flex-end", pad: "9px 14px", bg: "var(--pink)" });
    return out;
  }
  changed(more, undone) {
    const s = this.state, job = more.job;
    if (!more.changes?.length) return { changes: null };
    const flip = async (force) => {
      const r = await this.act(() => ask("undo", { job, force: !!force }));
      if (!r) return;
      if (r.other) { if (await this.sure("Someone changed these files since then", `${r.other.join(", ")}. If you go on, that newer work is replaced.`, "Replace them")) flip(true); return; }
      this.setState((z) => ({ undone: { ...z.undone, [job]: r.undone } }));
      this.say(r.undone ? "Everything is back as it was." : "The changes are back.");
      this.lookFiles();
    };
    const one = more.changes.length === 1;
    return { chTitle: undone ? "This job is undone" : one ? "This job changed 1 file" : `This job changed ${more.changes.length} files`, chLabel: undone ? "Do it again" : "Undo the whole job", chLine: undone ? "line-through" : "none", chNote: undone ? "Every file is back as it was before the job." : "If you changed one of these yourself since then, Nijesho asks before it puts it back.", flipJob: () => flip(),
      changes: more.changes.map((c) => { const k = `${job}\n${c.path}`, seen = s.diffs?.[k]; return { ...c, key: c.path, diff: seen || null, seeLabel: seen ? "Hide" : "See the change", go: () => this.openFile(c.path), see: async () => { if (seen) return this.setState({ diffs: { ...s.diffs, [k]: null } }); const d = await this.act(() => ask("change", undefined, { job, path: c.path })); if (d) this.setState((z) => ({ diffs: { ...z.diffs, [k]: difference(d.before, d.after) } })); } }; }) };
  }
  async newThread(start, text) {
    const chat = this.state.chat, from = text ? `About: ${text.replace(/[#*`\n]+/g, " ").trim().slice(0, 60)}` : "";
    const t = await this.act(() => ask("thread", { chat, name: "New thread", from, start }));
    if (!t) return;
    await this.openChat(chat);
    this.setState({ right: t.id, rightOpen: true, plus: false });
    later(() => document.querySelector("aside .box textarea")?.focus());
  }
  async setThread(id, state) { await this.act(() => ask("thread", { chat: this.state.chat, id, state })); if (state) this.setState((s) => ({ right: s.right === id ? "context" : s.right })); else this.setState({ right: id, rightOpen: true }); await this.openChat(this.state.chat); if (!state) this.follow(id, true); }
  async skillFrom(at) {
    const chat = this.state.chat;
    this.setState({ view: "make", form: { name: "", about: "", body: "" }, mkBusy: true });
    const f = await this.act(() => ask("draft", { chat, at }));
    this.setState({ form: f || { name: "", about: "", body: "" }, mkBusy: false });
  }

  // ---------- what each part of the screen shows ----------
  /** A short notice that goes away by itself. */
  tell(note) { this.setState({ note }); setTimeout(() => this.state.note === note && this.setState({ note: null }), 9000); }
  renderVals() {
    const s = this.state, v = s.view, chat = s.open || { messages: [], threads: [], title: "" }, set = (o) => () => this.setState(o), busyIn = (id) => Object.keys(s.live).some((k) => k === id || k.startsWith(`${id}/`));
    const live = v === "chat" ? this.live() : null, draft = s.drafts[s.chat] || "", name = (c) => c.title || "New chat";
    const item = (c) => ({ key: c.id, title: name(c), busy: busyIn(c.id), cls: v === "chat" && c.id === s.chat ? "on" : "", open: () => this.goChat(c.id), pin: () => this.changeChat(c.id, { pin: !c.pin }) });
    const shown = s.chats.filter((c) => !c.empty || c.named || c.id === s.chat);
    const top = (id, label, d, also) => ({ label, d, dot: id === "settings" && ["found", "ready"].includes(s.up?.at), bg: v === id || v === also ? "var(--topon)" : "transparent", go: () => this.go(id) }), dark = this.isDark(), empty = !chat.messages.length && !live;
    return {
      modeCls: dark ? "dark" : "", mainShow: "flex", skip: () => this.focusBox(), escMenus: () => {}, closeMenus: this.closeMenus, lost: !!s.lost, toast: s.toast || "",
      toggleLeft: () => this.setState({ left: !s.left }), leftClass: s.left ? "" : "shut", query: s.query || "", searching: !!(s.query || "").trim(), found: s.found || [], nothing: !!s.found && !s.found.length,
      onQuery: (e) => { const q = e.target.value; this.setState({ query: q, ...(q.trim() ? {} : { found: null }) }); clearTimeout(this.searchTimer); if (q.trim()) this.searchTimer = setTimeout(async () => { const list = await this.act(() => ask("search", undefined, { q: q.trim() })); if (list && this.state.query === q) this.setState({ found: list.map((c) => ({ key: c.id, title: name(c), hit: c.hit || "", open: () => this.goChat(c.id) })) }); }, 150); },
      tops: [top("help", "Help", MENU.help), top("usage", "Usage", MENU.usage, "activity"), top("settings", "Settings", MENU.set, "memory"), { label: dark ? "Switch to light" : "Switch to dark", d: dark ? "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M5 19l1.500-1.500M17.500 6.500L19 5" : "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z", bg: "transparent", go: () => this.save({ mode: dark ? "light" : "dark" }) }],
      nav: [["chat", "New chat", MENU.plus, () => this.newChat(), ""], ["mail", "Email", "M3 6h18v12H3zM3 7l9 7 9-7", () => this.openMail(), ""], ["calendar", "Calendar", "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", () => this.openCalendar(), ""], ["skills", "Skills", MENU.skill, null, "Teach Nijesho how you like a job done, for example your monthly report. It then does it your way every time."], ["agents", "Agents (dalals)", MENU.agent, null, "An agent does a whole job for you, by itself, on a schedule or when a file comes in. You draw or describe the steps once."], ["plugins", "Plugins", MENU.plug, null, "Let Nijesho use your other programs, such as Notion or GitHub, or teach it a whole kind of work, such as marketing."]].map(([id, label, d, f, tip]) => ({ key: id, label, tip, id: `tip-${id}`, hasTip: !!tip, d, cls: id !== "chat" && (v === id || id === "skills" && (v === "make" || v === "import") || id === "agents" && (v === "flow" || v === "newagent") || id === "plugins" && (v === "plugin" || v === "ownplugin")) ? "on" : "", go: f || (() => this.go(id)) })),
      hasPinned: shown.some((c) => c.pin), pinned: shown.filter((c) => c.pin).map(item), others: shown.filter((c) => !c.pin).map(item), noChats: !shown.length,

      isChat: v === "chat", isEmpty: empty && !!s.open, chatTitle: name(chat), canDelete: !chat.empty && !!s.open, askDelete: async () => { if (await this.sure("Delete this chat?", `“${name(chat)}” and its threads are deleted for good. Files it made in your folder stay.`, "Delete")) await this.act(() => ask("chat", { id: chat.id, remove: true })); },
      hello: chat.agent ? "What this agent did" : s.settings.profile?.name ? `Hello ${s.settings.profile.name}, what should we work on?` : "What should we work on?", helloMore: chat.agent ? "Each step has its own thread on the right, with the files it changed. You can undo a step there." : s.settings.lang === "bn" ? "বাংলা বা ইংরেজিতে লিখুন।" : "Write in Bangla or English.",
      msgs: this.bubbles(chat.messages), working: !!live, jobTitle: live?.ask ? "Nijesho is waiting for you" : live?.steps?.length ? `Working, ${count(live.steps.filter((x) => !x.talk).length, "step")} so far` : "Nijesho is answering",
      jobSteps: live ? [...(live.steps || []).slice(-12).map((x, i) => ({ key: `${i}`, text: x.say, cls: x.talk ? "talk" : x.on ? "now" : x.ok === false ? "bad" : "done" })), ...(live.ask || live.steps?.some((x) => x.on) || live.text ? [] : [{ key: "note", text: live.note || "Thinking", cls: "now" }])] : [], jobNote: live && !live.ask ? "Type a correction at any time. You can also open another chat, and Nijesho tells you when it is done." : "", jobHtml: live?.text ? markdown(live.text) : null, stop: () => this.act(() => ask("stop", { chat: s.chat, path: "" })), q: this.question(live),
      renLabel: s.ren?.key === "chat" ? "Name of this chat" : "Name of this thread", renText: s.ren?.text || "", onRen: (e) => this.setState({ ren: { ...s.ren, text: e.target.value } }), renKey: (e) => { if (e.key === "Enter") { e.preventDefault(); this.saveRen(); } if (e.key === "Escape") this.setState({ ren: null }); }, renSave: () => s.ren && this.saveRen(), renChat: s.ren?.key === "chat", notRenChat: s.ren?.key !== "chat", renChatGo: () => this.startRen("chat", name(chat)),
      noteOpen: !!s.note, noteGoLabel: s.note?.label || "Open it", noteTitle: s.note?.title || "", noteText: s.note?.text || "", noteClose: set({ note: null }), noteGo: () => { this.setState({ note: null }); s.note.go(); }, sure: s.sure ? { open: true, title: s.sure.title, text: s.sure.text, label: s.sure.label, yes: () => s.sure.end(true), no: () => s.sure.end(false) } : { open: false },
      ...this.lessons(), ...this.box(v, draft, live), ...this.choice(chat), ...this.voiceVals(), ...this.side(v, chat), ...this.agentsView(v), ...this.readyView(v), ...this.plugView(v), ...this.pages(v), ...this.settingsView(v), ...this.mailView(v), ...this.calendarView(v), opOver2: (e) => e.preventDefault(), ...this.modelsView(v === "settings" && s.setTab === "ai"), ...this.memoryView(v), w: this.setupView(),
    };
  }
  isDark() { const m = this.state.settings.mode || "light"; return m === "dark" || m === "auto" && matchMedia("(prefers-color-scheme: dark)").matches; }

  lessons() {
    const s = this.state, bn = s.settings.lang === "bn", known = s.settings.learned || [], all = LEARN.filter((x) => LESSONS.includes(x[0]) && (x[0] !== "quick" || s.quick));
    const show = { bangla: () => { this.goBack(); this.openPane("old"); }, write: () => { this.goBack(); this.openPane("doc"); }, files: () => { this.goBack(); this.setState({ attach: true }); }, private: () => this.go("settings", { setTab: "privacy" }), code: () => this.pickFolder(), control: () => this.go("settings", { setTab: "jobs" }), memory: () => this.go("memory", { memTab: "facts" }), skill: () => this.make(), repeat: () => this.watchDemo(), quick: () => this.act(() => ask("front", { quick: true })) };
    const card = (x) => ({ key: x[0], d: ICON[x[1]], tone: x[2], q: x[bn ? 6 : 3], a: x[bn ? 7 : 4], showLabel: x[bn ? 8 : 5], show: show[x[0]], open: s.lesson === x[0], ask: () => { this.setState({ lesson: s.lesson === x[0] ? "" : x[0] }); if (!known.includes(x[0])) this.save({ learned: [...known, x[0]] }); } });
    const plain = !s.open?.agent, left = all.filter((x) => !known.includes(x[0]) || x[0] === s.lesson), at = left.length ? (s.learnAt || 0) % left.length : 0;
    return { learnOn: plain && !s.settings.learnOff && left.length > 0, learn: [...left.slice(at), ...left.slice(0, at)].slice(0, 3).map(card), learnAll: all.map(card), learnTitle: bn ? "নিজস্ব কী কী পারে" : "Get to know Nijesho", learnMoreLabel: bn ? "অন্যগুলো" : "Show others", learnHideLabel: bn ? "লুকাও" : "Hide", learnMore: () => this.setState({ learnAt: at + 3, lesson: "" }), learnHide: () => { this.save({ learnOff: true }); this.say(bn ? "এগুলো Help-এ পাবেন।" : "You can still find these in Help."); } };
  }
  goBack() { if (this.state.view !== "chat") this.go("chat"); }

  box(v, draft, live) {
    const s = this.state, bn = s.settings.lang === "bn", p = s.picker, on = s.skills.filter((x) => x.on), agent = p?.kind === "agent", old = p?.kind === "chat", own = p ? (old ? s.chats.filter((c) => !c.empty && c.id !== s.chat).map((c) => ({ id: c.id, name: c.title || "New chat", about: new Date(c.used).toLocaleDateString("en-GB", { day: "numeric", month: "long" }) })) : agent ? s.agents : on).filter((x) => `${agent || old ? "" : x.id} ${x.name} ${x.about}`.toLowerCase().includes(p.q)).slice(0, 8) : [];
    const use = (x) => { if (old) return this.refer(x); this.setState((z) => ({ ...(agent ? { agentUse: { id: x.id, name: x.name } } : {}), use: agent ? z.use : [...new Set([...z.use, x.id])], drafts: { ...z.drafts, [z.chat]: "" }, picker: null })); this.focusBox(); }, more = this.offered(p, use), rows = [...own.map((x) => ({ ...x, tone: old ? "" : agent ? "blue" : "amber", d: old ? ICON.note : agent ? MENU.agent : ICON.star, fresh: false, go: () => use(x) })), ...more], at = rows.length ? Math.min(p.at, rows.length - 1) : 0;
    const key = (e) => {
      if (e.isComposing) return;
      if (p && rows.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return this.setState({ picker: { ...p, at: (at + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length } }); }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return rows[at].go(); }
      }
      enter(() => this.send())(e);
    };
    const menu = [["Files from this PC", "Word, Excel, PDF, text or code", "file", "navy", () => this.chooseFiles((f) => this.attach(f))], ["A whole folder", "Nijesho can read all of it, and asks before it changes a file", "folder", "amber", () => this.pickFolder()], ["An older chat", "Its files and what was said come into this chat", "note", "", () => { this.draft("#"); this.setState({ attach: false }); this.focusBox(); }], ["Dictate", "Speak in Bangla or English, and it is typed for you", "meet", "", () => this.dictate()], ["A skill", "How a job is done, for this message", "star", "amber", () => { this.draft("/"); this.setState({ attach: false }); this.focusBox(); }], ["An agent", "It does the whole job by itself", "agent", "blue", () => { this.draft("@"); this.setState({ attach: false }); this.focusBox(); }]];
    const grab = (e) => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) { e.preventDefault(); return f; } return []; };
    return {
      hasBox: v === "chat", draft, onDraft: (e) => this.draft(e.target.value), onKey: key, boxHint: s.agentUse ? "What is this time about? You can also just press Send" : live ? "Correct it while it works" : bn ? "কিছু জিজ্ঞেস করুন বা কাজ দিন" : "Ask something or give it a job", canSend: !!draft.trim() || !!s.agentUse || s.use.length > 0 || s.files.length > 0, send: () => this.send(),
      addLabel: "Add files, a skill or an agent", attachOpen: !!s.attach, toggleAttach: () => this.setState({ attach: !s.attach, picker: null }), attachMenu: menu.map(([label, about, d, tone, go]) => ({ label, about, tone, d: ICON[d] || MENU[d], go })),
      hasFiles: s.files.length > 0, files: s.files.map((f) => ({ name: f.busy ? `${f.name} …` : f.name, drop: () => this.setState({ files: s.files.filter((x) => x !== f) }) })), hasUse: s.use.length > 0 || !!s.agentUse, useTags: [...(s.agentUse ? [{ name: s.agentUse.name, d: MENU.agent, drop: () => this.setState({ agentUse: null }) }] : []), ...s.use.map((id) => ({ name: s.skills.find((x) => x.id === id)?.name || id, d: ICON.star, drop: () => this.setState({ use: s.use.filter((x) => x !== id) }) }))],
      pickOpen: !!p, pickTitle: old ? "Bring in an older chat" : agent ? "Your agents" : "Your skills", pickMine: rows.length > 0, pickOwn: rows.map((x, i) => ({ ...x, key: x.id, cls: i === at ? "on" : "", over: () => i !== at && this.setState({ picker: { ...p, at: i } }) })), pickNone: !rows.length, pickNoText: old ? "No older chat has this name." : agent ? (s.agents.length ? "No agent of yours fits." : "You have no agents yet.") : on.length ? "No skill of yours fits." : "You have no skills yet.", pickMore: !old, pickAll: () => this.go(agent ? "agents" : "skills"), pickAllLabel: agent ? "All agents" : "All skills",
      dragOver: (e) => e.preventDefault(), dropFiles: (e) => { const f = grab(e); if (f.length && v === "chat") this.attach(f); }, onPaste: (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); this.attach(f); } },
      guardShow: !!s.masked && !!draft, guardText: s.masked?.hidden === 1 ? "1 private detail is replaced before this goes online." : `${s.masked?.hidden} private details are replaced before this goes online.`, guardSee: !!s.guardSee, guardLabel: s.guardSee ? "Hide preview" : "See what is sent", guardToggle: () => this.setState({ guardSee: !s.guardSee }), guardMasked: s.masked?.text || "",
    };
  }

  choice(chat) {
    const s = this.state, list = s.ai.list, now = this.brain(chat), mo = now && this.mode(now, chat), look = (a) => (a.online ? ONLINE : KINDS[a.kind] || KINDS.own);
    const sub = s.aiMenu && list.find((a) => a.id === s.aiPage), sm = sub && this.mode(sub, chat), more = (a) => a.models.length > 1 || this.mode(a, chat).levels.length > 0;
    const pick = async (a, o) => { const p = { [a.id]: { m: o.m ?? this.mode(a, chat).m, e: o.e ?? this.mode(a, chat).e } }; await this.changeChat(chat.id, { ai: a.id, picks: { ...chat.picks, ...p } }); await this.save({ picks: p }); };
    const q = (s.mQ || "").toLowerCase(), hits = sub ? sub.models.filter((m) => `${m.id} ${m.name}`.toLowerCase().includes(q)).sort((a, b) => (b.id === sm.m) - (a.id === sm.m)) : [];
    const about = (a) => { const m = this.mode(a, chat); return a.models.length > 1 || a.online ? `${m.name}${m.e ? `, ${EFFORT[m.e]?.[0].toLowerCase() || m.e} effort` : ""}` : a.kind === "small" ? "Runs on this PC" : a.model; };
    return {
      noAi: !list.length, aiNow: !now ? "Connect an AI" : now.models.length > 1 || now.online ? mo.name : now.name, aiEff: now ? [mo.e && EFFORT[mo.e]?.[0], now.online && "online"].filter(Boolean).join(", ") : "", aiIcon: now ? look(now)[1] : MENU.plus, aiCls: now ? "" : "noai", aiTip: !now ? "Connect an AI" : now.online ? `Online. Your text is sent to ${now.name}` : "Choose the AI for this chat",
      aiOpen: !!s.aiMenu, toggleAi: () => (list.length ? this.setState({ aiMenu: !s.aiMenu, aiPage: more(now) ? now.id : null, mQ: "" }) : this.addAi(chat.id)), aiMain: !sub, aiSub: !!sub, aiBack: () => this.setState({ aiPage: null }),
      fine: !now ? "Your chats are saved on your computer." : now.online ? `What you type in this chat is sent to ${now.name}.` : now.here ? "Everything stays on your computer." : "Your chats are saved on your computer. Messages go to the server you connected.",
      aiPick: list.map((a) => ({ key: a.id, id: a.id, name: a.name, about: about(a), d: look(a)[1], tone: look(a)[0], why: why({ small: "small", office: "large", own: "own", claude: "claude", chatgpt: "chatgpt", google: "google", router: "router" }[a.kind] || "other"), here: a === now, cls: a === now ? "on" : "", pick: async () => { await this.changeChat(chat.id, { ai: a.id }); this.setState(more(a) ? { aiPage: a.id, mQ: "" } : { aiMenu: false }); } })), addAiChat: () => this.addAi(chat.messages.at(-1)?.more?.error === "NO_AI" ? chat.id : ""), addAi: () => this.addAi(),
      mName: sub?.name || "", mMany: !!sub && sub.models.length > 8, mQ: s.mQ || "", onMQ: (e) => this.setState({ mQ: e.target.value }), mList: hits.slice(0, 40).map((m) => ({ key: m.id, name: m.name || m.id, about: [m.free && "Free, with a daily limit", m.context && `Room for about ${short(m.context * 0.7)} words`].filter(Boolean).join(". "), here: m.id === sm.m, cls: m.id === sm.m ? "on" : "", pick: () => pick(sub, { m: m.id, e: "" }) })), mCut: hits.length > 40 ? `${hits.length - 40} more. Type to search.` : sub && !hits.length ? "No model has this name." : "",
      hasEff: !!sm?.levels?.length, mEff: (sm?.levels || []).map((e) => ({ label: EFFORT[e]?.[0] || e, on: sm.e === e, cls: sm.e === e ? "on" : "", pick: () => pick(sub, { e: sm.e === e ? "" : e }) })), mNote: sm?.e ? EFFORT[sm.e]?.[1] || "" : "Not chosen, so the service decides.",
      aiRows: list.map((a) => { const h = s.aiEdit?.id === a.id ? s.aiEdit : null; return { key: a.id, name: a.name, about: `${a.models.find((x) => x.id === a.model)?.name || a.model}. ${a.online ? "Online" : a.here ? "On this PC" : "In your network"}`, d: look(a)[1], tone: look(a)[0], on: a.id === s.ai.usual, off: a.id !== s.ai.usual, real: true, use: () => this.act(() => ask("ai/change", { id: a.id, usual: true })), drop: async () => { if (await this.sure(`Remove ${a.name}?`, "Its key is deleted from this PC. Your chats stay.", "Remove")) this.act(() => ask("ai/change", { id: a.id, remove: true })); }, open: !!h, more: () => this.setState({ aiEdit: h ? null : { id: a.id, context: String(a.context) } }), url: a.url, context: h?.context || "", onContext: (e) => this.setState({ aiEdit: { ...h, context: e.target.value } }), roomNote: a.online ? "How much text the AI may see at once. More costs more" : "Must match the setting in your AI program. More needs more memory", saveContext: async () => { const n = parseInt(h.context); if (!(n >= 4096)) return this.say("Give a number of 4096 or more."); if (await this.act(() => ask("ai/change", { id: a.id, context: n }))) this.say("Saved."); }, refresh: async () => { if (await this.act(() => ask("ai/change", { id: a.id, refresh: true }))) this.say("The list of models is up to date."); } }; }),
    };
  }

  side(v, chat) {
    const s = this.state, open = chat.threads.filter((t) => !t.state), pn = v === "chat" ? this.pane() : null, th = v === "chat" && !pn ? open.find((t) => t.id === s.right) : null, on = (v === "chat" || v === "flow") && s.rightOpen, live = th && this.live(th.id), msgs = th ? this.bubbles(th.messages, th.id) : [];
    const last = chat.messages.findLast((m) => m.more?.usage)?.more.usage, u = this.live()?.usage || last, room = this.brain(chat)?.context || 0, used = u ? Math.min(100, Math.round(100 * u.full / (u.room || room || 1))) : 0, files = s.folder?.files || [], profile = s.settings.profile || {}, facts = s.settings.facts || [];
    const group = (title, items, act, label) => ({ title, key: title, act: act || null, label: label || "", items: items.map(([a, b, go]) => ({ a, b: b || "", go: go || null, still: !go })) }), size = (n) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);
    const which = pn ? "pane" : "side", width = s.settings.widths?.[which] || (pn ? (innerWidth - 268) * 0.55 : 330), space = innerWidth - 268, wide = (w) => Math.round(Math.max(260, Math.min(w, space - 340, space * (pn ? 0.62 : 0.45)))), tSend = async () => { const k = `${s.chat}/${th.id}`, text = (s.tDrafts[k] || "").trim(); if (!text) return; this.setState({ tDrafts: { ...s.tDrafts, [k]: "" } }); if (await this.ask(s.chat, { thread: th.id, text }) === undefined) this.setState((z) => ({ tDrafts: { ...z.tDrafts, [k]: text } })); };
    const keep = (w) => this.save({ widths: { ...s.settings.widths, [which]: wide(w) } });
    return {
      showRight: on, rightCls: pn ? (s.wide ? "beside wide" : "beside") : "", rightW: pn && s.wide ? "calc(100% - var(--leftw, 268px))" : `${s.pull || wide(width)}px`, rightLabel: s.rightOpen ? "Hide side" : "Show side", toggleRight: () => { this.setState({ rightOpen: !s.rightOpen, plus: false }); if (!s.rightOpen) this.lookFiles(); }, tabs: [["context", "Context", ICON.ctx], ...open.map((t) => [t.id, t.name, ICON.note]), ...this.panesHere(false).map((p) => [p.id, p.name, PANES[p.type][1]])].map(([id, label, d]) => ({ key: id, label, d, cls: (pn?.id || th?.id || "context") === id ? "on" : "", go: () => { this.setState({ right: id }); if (id === "context") this.lookFiles(); else this.follow(id, true); } })),
      gripDown: (e) => { e.preventDefault(); const right = document.querySelector(".right").getBoundingClientRect().right, move = (m) => this.setState({ pull: wide(right - m.clientX) }), up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); const w = this.state.pull; if (w) keep(w).then(() => this.setState({ pull: 0 })); }; addEventListener("pointermove", move); addEventListener("pointerup", up); }, gripKey: (e) => { const d = { ArrowLeft: 24, ArrowRight: -24 }[e.key]; if (d) { e.preventDefault(); keep(width + d); } }, gripReset: () => keep(pn ? (innerWidth - 268) * 0.55 : 330),
      plusOpen: !!s.plus && on, togglePlus: () => this.setState({ plus: !s.plus }), plusMenu: [{ label: "New thread", about: "A side talk that leaves the main chat as it is", d: ICON.note, tone: "", go: () => { const i = chat.messages.findLastIndex((m) => m.role === "assistant" && m.more?.by && m.text); i < 0 ? this.newThread() : this.newThread(i, chat.messages[i].text); } }, ...this.paneMenu()],
      isContext: v === "chat" && !th && !pn, ...this.paneVals(pn), used, usedText: `About ${used}% is used.`, hasThreads: chat.threads.length > 0, threadList: chat.threads.map((t) => ({ key: t.id, name: t.name, state: { min: "Minimized", closed: "Closed" }[t.state] || "Open", go: () => (t.state ? this.setThread(t.id, "") : this.setState({ right: t.id })) })),
      context: [
        group(chat.folder ? `Folder: ${chat.folderName}` : "Files", files.length ? [...files.slice(0, 30).map((f) => [f.path, size(f.size), () => this.openFile(f.path)]), ...(files.length > 30 ? [[`and ${files.length - 30} more files`]] : [])] : [[chat.folder ? "This folder has no files Nijesho can read" : "No files yet. What Nijesho makes in this chat appears here"]], () => this.pickFolder(), chat.folder ? "Choose another folder" : "Choose a folder"),
        ...(chat.refs || []).map((r) => group(`From “${r.title}”`, [["What was said there", "", () => this.goChat(r.id)], ...r.files.slice(0, 20).map((f) => [f.name, "", f.path && s.chats.some((c) => c.id === r.id) ? () => this.openFile(f.path, r.id) : null]), ...(r.files.length > 20 ? [[`and ${r.files.length - 20} more files`]] : [])], async () => { if (await this.act(() => ask("refer", { chat: chat.id, old: r.id, remove: true }).then(() => true))) this.openChat(chat.id); }, "Take it out again")),
        group("About you", [["name", "Name"], ["does", "What you do"], ["wants", "What you want to do"]].filter(([k]) => profile[k]).map(([k, l]) => [l, profile[k]]).concat(["name", "does", "wants"].some((k) => profile[k]) ? [] : [["Add your profile in Settings"]])),
        group("Remembered", !this.on("memory") ? [["Memory is off"]] : facts.length ? facts.slice(0, 12).map((f) => [f.text]) : [["Nothing yet"]]),
        group("Plugins it may use", s.plugins?.some((p) => p.on) ? s.plugins.filter((p) => p.on).slice(0, 12).map((p) => [p.name, "", () => this.openPlug(p)]) : [["None yet"]], () => this.go("plugins"), "See the plugins"),
        group("Skills it may use", s.skills.some((x) => x.on && !x.plug) ? s.skills.filter((x) => x.on && !x.plug).slice(0, 12).map((x) => [x.name]) : [["None yet"]]),
      ],
      isThread: !!th, threadName: th?.name || "", threadFrom: th?.from || "", renThread: !!th && s.ren?.key === th.id, notRenThread: !th || s.ren?.key !== th.id, renThreadGo: () => this.startRen(th.id, th.name), threadEmpty: !!th && !msgs.length, threadMsgs: msgs.map((m) => ({ ...m, said: m.me ? m.text : "" })), tWorking: !!live, tNote: live ? live.steps?.findLast((x) => x.on)?.say || live.note || "Thinking" : "", tHtml: live?.text ? markdown(live.text) : null, tq: this.question(live, th?.id), tStop: () => this.act(() => ask("stop", { chat: s.chat, thread: th.id, path: "" })),
      tDraft: th ? s.tDrafts[`${s.chat}/${th.id}`] || "" : "", onTDraft: (e) => this.setState({ tDrafts: { ...s.tDrafts, [`${s.chat}/${th.id}`]: e.target.value } }), onTKey: enter(tSend), tSend, sideMin: () => this.setThread(th.id, "min"), sideClose: () => this.setThread(th.id, "closed"),
      hasMin: on && (chat.threads.some((t) => t.state === "min") || this.panesHere(true).length > 0), minList: [...this.panesHere(true).map((p) => ({ key: p.id, name: p.name, d: PANES[p.type][1], go: () => this.showPane(p.id), close: () => this.closePane(p.id) })), ...chat.threads.filter((t) => t.state === "min").map((t) => ({ key: t.id, name: t.name, d: ICON.note, go: () => this.setThread(t.id, ""), close: () => this.setThread(t.id, "closed") }))],
    };
  }

  pages(v) {
    const s = this.state, rows = (s.log || []).map((x) => ({ when: time(x.at), what: x.what, ok: x.ok, kind: x.kind, label: LOGS[x.kind]?.[0] || "Other", tone: LOGS[x.kind]?.[1] || "" })), lq = (s.logQuery || "").trim().toLowerCase(), lk = s.logKind || "all", log = rows.filter((x) => (lk === "all" || x.kind === lk) && `${x.when} ${x.what} ${x.ok} ${x.label}`.toLowerCase().includes(lq));
    const week = s.range === "week", days = week ? 7 : 28, midnight = new Date().setHours(24, 0, 0, 0), from = midnight - days * DAY, use = (s.usage || []).filter((x) => x.at >= from), sum = (k) => use.reduce((a, x) => a + (x[k] || 0), 0);
    const slots = Array.from({ length: week ? 7 : 4 }, (_, i) => { const w = week ? DAY : 7 * DAY, a = from + i * w; return { v: use.filter((x) => x.at >= a && x.at < a + w).length, l: week ? new Date(a + DAY / 2).toLocaleDateString("en", { weekday: "short" }) : `${new Date(a + DAY / 2).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` }; }), most = Math.max(1, ...slots.map((b) => b.v)), secs = sum("secs");
    const f = s.form || {}, field = (k, label, note, area) => ({ key: k, label, note, isText: !area, isArea: !!area, isPick: false, type: "text", value: f[k] || "", set: (e) => this.setState({ form: { ...this.state.form, [k]: e.target.value } }) }), skills = v === "skills", settings = v === "settings", tab = s.setTab;
    const card = (x) => ({ key: x.id, name: x.name, about: x.about, on: x.on, cls: x.on ? "on" : "", edit: () => this.make(x.id), flip: async () => { await this.save({ skillsOff: { ...s.settings.skillsOff, [x.id]: x.on } }); this.setState({ skills: s.skills.map((y) => (y.id === x.id ? { ...y, on: !x.on } : y)) }); } });
    const flips = (SWITCHES[tab] || []).map(([id, name, about]) => ({ key: id, name, about, on: this.on(id), cls: this.on(id) ? "on" : "", edit: null, flip: () => this.save({ off: { ...s.settings.off, [id]: this.on(id) } }) }));
    const take = async (files) => { const made = []; for (const file of files) { const r = await this.act(() => ask("skill/import", file, { q: file.name })); if (r) { made.push(...r.made); this.setState({ skills: r.skills }); } } if (made.length) this.setState({ imported: made }); };
    const got = s.skills.filter((x) => (s.imported || []).includes(x.id));
    return {
      isActivity: v === "activity", isUsage: v === "usage", usageTabs: seg([["usage", "Statistics"], ["activity", "Activity log"]], v, (id) => this.go(id)), logQuery: s.logQuery || "", onLogQuery: (e) => this.setState({ logQuery: e.target.value }), logKinds: seg([["all", "Everything"], ["file", "Files changed"], ["read", "Files read"], ["command", "Commands"], ["out", "Sent out"], ["no", "Not allowed"]], lk, (id) => this.setState({ logKind: id })), logRows: log.slice(0, 300), logEmpty: !log.length, logExport: () => this.export("log"),
      ranges: seg([["week", "Last 7 days"], ["month", "Last 4 weeks"]], s.range, (range) => this.setState({ range })), stats: [[num(use.length), "answers"], [num(sum("files")), "files made or changed"], [secs < 3600 ? `${Math.round(secs / 60)} min` : `${(secs / 3600).toFixed(1)} h`, "of AI working time"], [short(sum("read") + sum("wrote")), "tokens used, a measure of text"]].map(([a, l]) => ({ v: a, l })), barsTitle: week ? "Answers each day" : "Answers each week", bars: slots.map((b) => ({ ...b, h: Math.round(4 + 116 * b.v / most) })),
      did: [["Tools used, such as reading a file", sum("tools")], ["New files made", sum("made")], ["Words sent to an AI, in tokens", short(sum("read"))], ["Words written by an AI, in tokens", short(sum("wrote"))]].map(([l, x]) => ({ l, v: String(x) })), statExport: () => this.export("usage"), clearStats: async () => { if (await this.sure("Clear the statistics?", "The numbers are deleted for good. Your chats stay.", "Clear") && await this.act(async () => { await ask("usage", {}); return true; })) this.setState({ usage: [] }); },
      isList: skills || settings, listTitle: skills ? "Skills" : "Settings", listAbout: skills ? "A skill is a job you explained once. Nijesho then does it the same way every time. In a chat it picks a fitting one by itself, or you type / to choose." : "Everything here applies to this PC only.", listHasMake: skills, listMake: () => this.make(), listAdd: "New skill", canImport: skills, importLabel: "Bring in skills", goImport: () => this.go("import", { imported: [] }), listEmpty: skills && !s.skills.some((x) => !x.plug), emptyTitle: "No skills yet", emptyText: "Make one for a job you do often. Describe it in one sentence, and your AI fills in the form.", list: skills ? s.skills.filter((x) => !x.plug).map(card) : flips,
      isMake: v === "make", mkBack: () => this.go("skills"), mkBackLabel: "All skills", mkTitle: s.formId ? "Change this skill" : "New skill", mkNew: !s.formId, mkIdea: s.mkIdea || "", onIdea: (e) => this.setState({ mkIdea: e.target.value }), mkHint: "Example: write our monthly sales report, first the total, then each product", mkBusy: !!s.mkBusy || !(s.mkIdea || "").trim(), mkResult: s.mkBusy ? "Your AI is filling in the form…" : "", mkFields: [field("name", "Name", "Short and clear, for example Monthly report"), field("about", "When should Nijesho use it?", "One sentence. Nijesho reads this to choose the right skill"), field("body", "How is it done?", "The steps, in your own words", true)],
      mkDraft: async () => { this.setState({ mkBusy: true }); const r = await this.act(() => ask("draft", { idea: s.mkIdea })); this.setState({ mkBusy: false, ...(r ? { form: r } : {}) }); }, mkSaveLabel: "Save skill", mkSave: async () => { const r = await this.act(() => ask("skill", { id: s.formId || undefined, name: f.name || "", about: f.about || "", body: f.body || "" })); if (r) { await this.reloadSkills(); this.go("skills"); this.say("The skill is saved."); } }, mkOld: !!s.formId, mkDelete: async () => { if (await this.sure("Delete this skill?", `“${f.name}” is deleted from this PC.`, "Delete") && await this.act(async () => { await ask("skill", { id: s.formId, remove: true, name: "", about: "", body: "" }); return true; })) { await this.reloadSkills(); this.go("skills"); } },
      isImport: v === "import", imAbout: "Skills made for Claude work here too. A skill is a SKILL.md file, or a .zip or .skill file with a folder in it.", imDrop: "Drop the files here, or choose them.", imLoadLabel: "Choose files", imLoad: () => this.chooseFiles(take, ".md,.zip,.skill"), imFiles: (e) => { e.preventDefault(); e.stopPropagation(); take([...e.dataTransfer.files]); }, imHas: got.length > 0, imFound: "Added to your skills", imList: got.map((x) => ({ key: x.id, name: x.name, about: x.about, note: "", go: () => this.make(x.id) })), imSafe: "A skill tells your AI what to do, so add only ones from people you trust. Read it first. Nijesho still asks before it changes a file or runs a command.",
      isHelp: v === "help", help: HELP.map(([q, a]) => ({ q, a })),
    };
  }
  async export(q) { const r = await this.act(() => ask("export", { q })); if (r) this.say(`Saved as ${r.name}, in Documents, in the folder Nijesho.`); }
  async reloadSkills() { await this.act(async () => this.setState({ skills: (await ask("start")).skills })); }
  async make(id) {
    const f = id ? await this.act(() => ask("skill", undefined, { id })) : { name: "", about: "", body: "" };
    if (f) this.go("make", { form: f, formId: id || "", mkIdea: "", mkBusy: false });
  }

  settingsView(v) {
    const s = this.state, on = v === "settings", tab = s.setTab, profile = s.settings.profile || {}, d = { name: "", does: "", wants: "", ...profile, ...s.meDraft }, keys = ["name", "does", "wants"], put = (k) => (e) => this.setState({ meDraft: { ...d, [k]: e.target.value } }), hidden = (s.settings.hide || []).join("\n"), facts = s.settings.facts || [], hide = s.hideDraft ?? hidden;
    return {
      isSettings: on, listCls: on ? "flat" : "", setTabs: Object.entries(TABS).map(([id, [label, icon]]) => ({ key: id, label, d: icon, dot: id === "updates" && ["found", "ready"].includes(s.up?.at), cls: tab === id ? "on" : "", cur: tab === id ? "page" : "false", go: () => this.setState({ setTab: id }) })), setYou: tab === "you", setAi: tab === "ai", setPriv: tab === "privacy", setJobs: tab === "jobs", ...this.updateView(), openSetup: () => this.firstSetup(true),
      modes: seg([["light", "Light", "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M5 19l1.500-1.500M17.500 6.500L19 5"], ["dark", "Dark", "M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z"], ["auto", "Same as Windows", "M3 4h18v12H3zM12 16v4M8 20h8"]], s.settings.mode || "light", (mode) => this.save({ mode })),
      meMark: [...(d.name.trim() || "?")][0].toUpperCase(), meName: d.name, meDoes: d.does, meWants: d.wants, onMeName: put("name"), onMeDoes: put("does"), onMeWants: put("wants"), meSame: keys.every((k) => d[k].trim() === (profile[k] || "")), meAny: keys.some((k) => profile[k]), meSave: async () => { if (await this.save({ profile: Object.fromEntries(keys.map((k) => [k, d[k].trim()])) })) { this.setState({ meDraft: null }); this.say("Your profile is saved."); } }, meClear: async () => { await this.save({ profile: {} }); this.setState({ meDraft: null }); this.say("Your profile is cleared."); },
      guardOn: this.on("guard"), guardCls: this.on("guard") ? "on" : "", guardFlip: () => this.save({ off: { ...s.settings.off, guard: this.on("guard") } }), hideText: hide, onHide: (e) => this.setState({ hideDraft: e.target.value }), hideNew: hide !== hidden, hideSave: async () => { if (await this.save({ hide: hide.split("\n").map((x) => x.trim()).filter(Boolean) })) { this.setState({ hideDraft: undefined }); this.say("Saved."); } },
      goMemory: () => this.go("memory"), memLine: !this.on("memory") ? "Memory is off. Folder rules still count" : facts.length ? `Nijesho remembers ${facts.length} ${facts.length === 1 ? "fact" : "facts"}` : "Nothing is remembered yet",
    };
  }

  async loadRules() { await this.act(async () => { const r = await ask("rules"); this.setState({ rules: r.rules, ruleFolders: r.folders, ruleDraft: {} }); }); }
  memoryView(v) {
    const s = this.state, facts = s.settings.facts || [], tab = s.memTab || "facts", fe = s.factEd, on = this.on("memory"), folders = s.ruleFolders || [], n = s.ruleNew;
    const change = async (r, o) => { if (await this.act(async () => { await ask("rules", { folder: r.folder, sub: r.sub, text: r.text, off: !r.on, ...o }); return true; })) await this.loadRules(); };
    const secret = /password|passcode|\bpin\b|\botp\b|secret key|api key|পাসওয়ার্ড|(?:[\d০-৯][ -]?){9,}/i, no = () => this.say("Passwords, phone numbers and account numbers are not saved."), clip = (t) => t.trim().slice(0, 300);
    return {
      isMemory: v === "memory", memTabs: seg([["facts", "Memory"], ["rules", "Folder rules"]], tab, (memTab) => this.setState({ memTab })), memFacts: tab === "facts", memRules: tab === "rules", memOn: on, memCls: on ? "on" : "", memState: on ? "On" : "Off", memFlip: () => this.save({ off: { ...s.settings.off, memory: on } }), memText: s.memText || "", onMemText: (e) => this.setState({ memText: e.target.value }), noFacts: !facts.length,
      memAdd: async (e) => { e.preventDefault(); const text = clip(s.memText || ""); if (!text) return; if (secret.test(text)) return no(); if (await this.save({ facts: [{ id: crypto.randomUUID(), text, from: "Added by you", at: Date.now() }, ...facts] })) this.setState({ memText: "" }); },
      facts: facts.map((f) => ({ key: f.id, text: f.text, from: `${f.from}, ${time(f.at)}`, editing: fe?.id === f.id, still: fe?.id !== f.id, edText: fe?.text || "", onEd: (e) => this.setState({ factEd: { id: f.id, text: e.target.value } }), edit: () => this.setState({ factEd: { id: f.id, text: f.text } }), save: async (e) => { e.preventDefault(); const text = clip(fe.text); if (secret.test(text)) return no(); if (text) await this.save({ facts: facts.map((x) => (x.id === f.id ? { ...x, text } : x)) }); this.setState({ factEd: null }); }, drop: () => this.save({ facts: facts.filter((x) => x.id !== f.id) }) })),
      noRules: !!s.rules && !s.rules.length && !n, ruleAdd: () => this.setState({ ruleNew: { folder: (folders.find((f) => f.folder === s.settings.folder) || folders[0])?.folder || "", sub: "" } }), ruleNew: !!n, ruleStop: () => this.setState({ ruleNew: null }), ruleFolders: folders.map((f) => ({ key: f.folder, label: f.name, on: n?.folder === f.folder, cls: n?.folder === f.folder ? "on" : "", go: () => this.setState({ ruleNew: { ...n, folder: f.folder } }) })), ruleOther: async () => { const f = await this.act(() => ask("folder", {})); if (f?.folder) { await this.loadRules(); this.setState({ ruleNew: { ...this.state.ruleNew, folder: f.folder } }); } }, ruleSub: n?.sub || "", onRuleSub: (e) => this.setState({ ruleNew: { ...n, sub: e.target.value } }),
      ruleMake: async (e) => { e.preventDefault(); if ((s.rules || []).some((r) => r.folder === n.folder && r.sub === n.sub.trim())) return this.say("This folder has rules already."); if (await this.act(async () => { await ask("rules", { folder: n.folder, sub: n.sub.trim(), text: "" }); return true; })) { this.setState({ ruleNew: null }); await this.loadRules(); } },
      rules: (s.rules || []).map((r) => { const k = `${r.folder}/${r.sub}`, text = s.ruleDraft?.[k] ?? r.text; return { key: k, name: r.name, on: r.on, cls: r.on ? "on" : "", text, fresh: text !== r.text, onText: (e) => this.setState({ ruleDraft: { ...s.ruleDraft, [k]: e.target.value } }), save: () => change(r, { text }), flip: () => change(r, { off: r.on }), drop: async () => { if (await this.sure("Delete these rules?", `The file with the rules in ${r.name} is deleted.`, "Delete")) change(r, { remove: true }); } }; }),
    };
  }
}
for (const [k, f] of Object.entries({ ...setup, ...panes, ...agents, ...ready, ...voice, ...plugins, ...updates, ...models, ...google })) App.prototype[k] = f;

const app = new App();
app.mount(document.querySelector("#app"), screen);
window.nijesho = app; // for the tests
