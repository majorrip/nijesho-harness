// Agents: the page with all of them, the drawing board for a workflow, and what a run shows.
import { ask } from "./server.js";
import { markdown, difference } from "./text.js";
import { ICON } from "./words.js";
import { demo } from "./agents-demo.js";

const FORK = "M6 3v18M6 9c8 0 4 9 12 9M6 9c8 0 4-3 12-3M15 3l3 3-3 3M15 15l3 3-3 3";
const EDGE = 600; // empty space around a workflow, so that it can be dragged freely
/** kind: [name, about, colour, picture, ways out] */
export const STEPS = {
  start: ["Starts when", "", "amber", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2"],
  if: ["If / else", "Two ways: yes, or else", "amber", FORK, ["If yes", "Else"]],
  switch: ["Several ways", "If, else if, else: one way for each case", "amber", "M4 12h16M4 12c6 0 5-7 10-7h6M4 12c6 0 5 7 10 7h6", ["Way 1", "Way 2", "Else"]],
  each: ["For each", "Repeats for every row or item in a list", "blue", "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5", ["Each one", "When done"]],
  merge: ["Bring together", "Several ways become one again", "blue", "M4 6h4c4 0 3 6 7 6h5M4 18h4c4 0 3-6 7-6M17 9l3 3-3 3"],
  wait: ["Wait", "For some minutes, hours or days", "blue", "M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"],
  ai: ["Nijesho", "Write, sort, read or work something out", "", "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"],
  ask: ["Ask a person", "Goes on only after a yes", "green", "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M5 20c1-4 4-5 7-5s6 1 7 5", ["Yes", "No"]],
  file: ["Files", "Open, make, move or rename files", "navy", "M3 6h6l2 2h10v11H3z"],
  sheet: ["Excel", "Read or fill in a table", "green", "M5 3h14v18H5zM5 9h14M5 15h14M12 9v12"],
  web: ["Browser", "Look something up on a website", "blue", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3.500 3 3.500 15 0 18M12 3c-3.500 3-3.500 15 0 18"],
  cmd: ["Command", "Run a command or a script, after your yes", "navy", "M3 5h18v14H3zM7 9l3 3-3 3M12 15h5"],
  end: ["Finish", "The end of this way", "green", "M5 12l5 5L20 7", []],
  mail: ["Email", "Read or send email", "navy", "M3 6h18v13H3zM3 7l9 7 9-7"], // only in the demo until email works
};
const OPS = ["is", "is not", "is more than", "is less than", "contains", "does not contain", "is before", "is after", "is empty"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EVERY = [[15, "15 min"], [60, "1 hour"], [180, "3 hours"], [720, "12 hours"]];
const NAMES = { if: "Is it true?", switch: "Which case is it?", each: "Go through the list", merge: "Bring together", wait: "Wait a day", ai: "New step", ask: "Is this all right?", file: "Open a file", sheet: "Read a table", web: "Look it up", cmd: "Run a command", end: "Done" };
const HELP = {
  each: "The steps after “Each one” run once for every row or item that comes in. “When done” goes on once, with everything that came out.",
  merge: "Goes on once, when every way that is still running has arrived here.", end: "What came in here is the result. You see it under Runs, or in the chat where you called the agent.",
  ask: "You see what came out so far and can correct it. The agent waits until you answer, also over night.",
  web: "It uses the web browser of Nijesho, and asks before it presses a button on a page.",
};
const STATE = { work: ["Working", "blue"], wait: ["Waiting", ""], ask: ["Needs your answer", "amber"], done: ["Done", "green"], problem: ["Stopped: a problem", "red"], stopped: ["Stopped by you", ""] };
const time = (at) => { const d = new Date(at), t = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; return `${d.toDateString() === new Date().toDateString() ? "Today" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}, ${t}`; };
const later = (f, ms = 60) => setTimeout(f, ms);
const outs = (n) => (n.kind === "end" ? [] : n.outs?.length ? n.outs : STEPS[n.kind]?.[4] || [""]);
const high = (n) => { const k = outs(n).length; return k > 1 ? Math.max(74, k * 32 + 12) : 74; };
const port = (n, i) => { const k = outs(n).length, h = high(n); return { x: n.x + 190, y: n.y + (k > 1 ? h / 2 + (i - (k - 1) / 2) * 32 : h / 2) }; };
const curve = (a, b) => { const m = Math.max(40, Math.abs(b.x - a.x) / 2); return `M${a.x} ${a.y}C${a.x + m} ${a.y} ${b.x - m} ${b.y} ${b.x} ${b.y}`; };
const tone = (label, k) => (k < 2 ? "" : /^(If yes|Yes|Each one)$/.test(label) ? "yes" : /^(Else|No)$/.test(label) ? "no" : "other");
const seg = (list, now, f) => list.map(([id, label]) => ({ label, on: now === id, cls: now === id ? "on" : "", go: () => f(id) }));

export const agents = {
  ...demo,
  // ---------- data ----------
  async loadAgents() { const agents = await ask("agents").catch(() => null); if (agents) this.setState({ agents }); },
  /** What the server says about runs and agents. */
  agentHeard(e) {
    const s = this.state;
    if (e.t === "agents") { clearTimeout(this.agTimer); this.agTimer = setTimeout(() => { this.loadAgents(); if (this.state.view === "flow" && this.state.ag) this.loadRuns(); }, 120); return; }
    if (e.t === "ran") { if (this.on("notify") && !(s.view === "flow" && s.ag?.id === e.agent) && !(e.chat && s.view === "chat" && s.chat === e.chat)) this.setState({ note: { title: e.name, go: () => (e.chat ? this.goChat(e.chat) : this.openAgent(e.agent, e.id)), text: e.state === "done" ? "is done" : e.state === "stopped" ? "was stopped" : "stopped, because a step had a problem" } }); return; }
    if (s.runs[e.id] || s.runId === e.id || e.chat && e.chat === s.chat) this.loadRun(e.id);
    if (e.state === "ask" && this.agAsked !== e.id && s.view !== "flow" && !(s.view === "chat" && s.chat === e.chat)) { this.agAsked = e.id; this.setState({ note: { title: s.agents.find((a) => a.id === e.agent)?.name || "An agent", text: "needs your answer", go: () => this.openAgent(e.agent, e.id) } }); }
    clearTimeout(this.agTimer2); this.agTimer2 = setTimeout(() => this.loadAgents(), 300);
  },
  loadRun(id) { // many changes close together need one look
    const t = (this.runTimers ||= {});
    if (t[id]) return;
    t[id] = setTimeout(async () => { delete t[id]; const run = await ask("run", undefined, { id }).catch(() => ({ id, gone: true, log: [], asks: [] })); this.setState((s) => ({ runs: { ...s.runs, [id]: run } })); }, 60);
  },
  async loadRuns() { const id = this.state.ag?.id, a = id && await ask("agent", undefined, { id }).catch(() => null); if (a && this.state.ag?.id === id) this.setState((s) => ({ ag: { ...s.ag, runs: a.runs, on: a.on, last: a.last, next: a.next } })); },
  async openAgent(id, run) {
    const ag = await this.act(() => ask("agent", undefined, { id }));
    if (!ag) return;
    const latest = run || ag.runs.find((r) => !r.end)?.id || "";
    this.go("flow", { ag, demo: null, nodes: ag.nodes, edges: ag.edges, step: ag.nodes[0]?.id, runId: latest, right: latest ? "runs" : ag.nodes.length > 1 ? "agent" : "step", rightOpen: innerWidth > 1080 || !!run, picking: null, wire: null, opMenu: null });
    if (latest) this.loadRun(latest);
    if (ag.folder) ask("agent/files", undefined, { id }).then((agFiles) => this.setState({ agFiles })).catch(() => {});
    later(() => this.fit(0.6));
  },
  /** Change something of the open agent. Typing is saved after a short pause. */
  setAg(o, now) {
    this.setState((s) => ({ ag: { ...s.ag, ...o } }));
    this.agWait = { ...this.agWait, ...o };
    clearTimeout(this.agSave);
    return now ? this.saveAg() : void (this.agSave = setTimeout(() => this.saveAg(), 500));
  },
  async saveAg() {
    clearTimeout(this.agSave);
    const o = this.agWait, id = this.state.ag?.id;
    this.agWait = null;
    if (!o || !id) return true;
    const r = await this.act(() => ask("agent", { id, ...o }));
    if (this.state.ag?.id === id) this.setState((s) => ({ ag: r ? { ...s.ag, when: r.when, next: r.next, on: r.on, folderName: r.folderName, runs: r.runs } : { ...s.ag, on: "on" in o ? !o.on : s.ag.on } }));
    return !!r;
  },
  redraw(nodes, edges = this.state.edges, more) { this.setState({ nodes, edges, ...more }); this.setAg({ nodes, edges }); },
  async flipAgent(id, on) { await this.saveAg(); if (await this.act(() => ask("agent", { id, on: !on }))) this.say(on ? "Switched off." : "Switched on. It starts by itself from now on."); await this.loadAgents(); this.loadRuns(); },
  async folderFor() { const f = await this.act(() => ask("folder", { agent: true })); return f?.folder ? f : null; },
  async startAgent(id) {
    await this.saveAg();
    const r = await this.act(() => ask("agent/run", { id }));
    if (r) { this.setState({ runId: r.id, right: "runs", rightOpen: true }); this.loadRun(r.id); this.loadRuns(); }
  },
  answerRun(run, o) { return this.act(async () => { await ask("run", { id: run, ...o }); this.setState((s) => ({ runText: { ...s.runText, [o.token]: undefined } })); this.loadRun(run); }); },

  // ---------- drawing ----------
  follow_() { later(() => { const b = document.querySelector(".flowbox"), n = b?.querySelector(".node.on"), z = this.state.zoom || 1; if (n) b.scrollTo({ left: EDGE + (n.offsetLeft + 95) * z - b.clientWidth / 2, top: EDGE + (n.offsetTop + 37) * z - b.clientHeight / 2, behavior: "smooth" }); }); },
  fit(min = 0.4) { const b = document.querySelector(".flowbox"), all = this.state.nodes || []; if (!b || !all.length) return; const w = Math.max(...all.map((n) => n.x + 240)), h = Math.max(...all.map((n) => n.y + high(n) + 30)); const z = Math.min(1, Math.max(min, Math.min(b.clientWidth / w, b.clientHeight / h))); this.setState({ zoom: z });
    later(() => { b.scrollLeft = EDGE - Math.max(0, (b.clientWidth - w * z) / 2); b.scrollTop = EDGE - Math.max(0, (b.clientHeight - h * z) / 2); }); },
  /** Bigger or smaller, while the place under the mouse (or the middle) stays where it is. */
  zoomTo(to, e) {
    const b = document.querySelector(".flowbox"), r = b.getBoundingClientRect(), old = this.state.zoom || 1, z = Math.min(1.5, Math.max(0.3, to)), x = e ? e.clientX - r.left : r.width / 2, y = e ? e.clientY - r.top : r.height / 2, fx = (b.scrollLeft + x - EDGE) / old, fy = (b.scrollTop + y - EDGE) / old;
    this.setState({ zoom: z });
    later(() => { b.scrollLeft = EDGE + fx * z - x; b.scrollTop = EDGE + fy * z - y; });
  },
  spot(e) { const r = document.querySelector(".flowin").getBoundingClientRect(), z = r.width / this.wide; return { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z }; },
  link(a, out, b) { const s = this.state; if (a !== b && !s.edges.some((e) => e[0] === a && e[1] === b && e[2] === out)) this.redraw(s.nodes, [...s.edges, [a, b, out]]); },
  addStep(kind, at) {
    const s = this.state, id = `x${Date.now()}${Math.floor(Math.random() * 99)}`, from = at?.from && s.nodes.find((n) => n.id === at.from), out = at?.out || 0;
    const node = { id, kind, name: NAMES[kind], about: "", outs: STEPS[kind][4] || [], x: 20, y: 60, conds: kind === "if" ? [{ a: "", op: "is more than", b: "" }] : [], join: "and", mode: kind === "if" ? "rule" : kind === "file" || kind === "sheet" ? "read" : "", n: 1, unit: "days" };
    let { nodes, edges } = s;
    if (at?.edge !== undefined) { // in the middle of a line: everything behind it moves on
      const e = edges[at.edge], b = nodes.find((n) => n.id === e[1]);
      [node.x, node.y] = [b.x, b.y];
      nodes = nodes.map((n) => (n.x >= b.x ? { ...n, x: n.x + 250 } : n));
      edges = edges.flatMap((x, i) => (i !== at.edge ? [x] : outs(node).length ? [[e[0], id, e[2]], [id, e[1], 0]] : [[e[0], id, e[2]]]));
    } else {
      const last = from || nodes.filter((n) => outs(n).length).sort((a, b) => b.x - a.x)[0], k = from ? outs(from).length : 1;
      node.x = at?.x !== undefined ? Math.max(0, at.x) : last ? last.x + (k > 1 ? 290 : 240) : 20;
      node.y = at?.y !== undefined ? Math.max(0, at.y - 37) : last ? Math.max(10, last.y + (k > 1 ? (out - (k - 1) / 2) * 120 : 0)) : 60;
      while (nodes.some((n) => Math.abs(n.x - node.x) < 200 && Math.abs(n.y - node.y) < 95)) node.y += 30;
      const src = from ? [from.id, out] : last && !edges.some((e) => e[0] === last.id && !e[2]) ? [last.id, 0] : null;
      if (src) edges = [...edges, [src[0], id, src[1]]];
    }
    this.redraw([...nodes, node], edges, { step: id, right: "step", rightOpen: true, picking: null });
    this.follow_();
  },

  // ---------- what the screen shows ----------
  agentsView(v) {
    const s = this.state, flow = v === "flow", isDemo = flow && !!s.demo, off = !!s.settings.demoOff, drop = (x) => this.save({ demoOff: x || null });
    const make = (idea = "") => this.go("newagent", { agIdea: idea, agFold: s.settings.folder ? { folder: s.settings.folder, name: s.settings.folder.split(/[\\/]/).pop() } : null });
    const made = async (f) => { this.setState({ agBusy: true }); const r = await this.act(f); this.setState({ agBusy: false }); if (r) { await this.loadAgents(); await this.openAgent(r.id); } return r; };
    return {
      isAgents: v === "agents", newAgent: () => make(), noAgents: v === "agents" && !s.agents.length, goAgents: async () => { await this.saveAg(); this.go("agents"); this.loadAgents(); },
      demoOn: !off, demoOff: off, demoWatch: () => this.watchDemo(), demoDrop: () => { drop(true); this.say("The demo is removed."); }, demoBack: () => drop(false),
      demoCopy: () => make("Every morning at 8:00, look on the web for new jobs that fit my CV (cv.docx). For each job that fits, write an application letter and save it as a Word file. Keep job-tracker.xlsx up to date with the company, the status and the next step. Ask me before anything is saved."),
      agents: s.agents.map((a) => ({ key: a.id, name: a.name, when: a.on || !a.auto ? a.when : `${a.when}. Switched off`, last: a.last?.at ? `Last run: ${time(a.last.at)}. ${a.last.text}${a.on && a.next ? `. Next: ${time(a.next)}` : ""}` : a.on && a.next ? `Next: ${time(a.next)}` : "Has not run yet", on: a.on, cls: a.on ? "on" : "", busy: a.run ? STATE[a.run.state]?.[0] : "", seeRun: () => this.openAgent(a.id, a.run?.id), open: () => this.openAgent(a.id), flip: () => this.flipAgent(a.id, a.on) })),
      isNewAgent: v === "newagent", agIdea: s.agIdea || "", onAgIdea: (e) => this.setState({ agIdea: e.target.value }), agHint: "Example: every Sunday at 9, open invoices.xlsx, find the unpaid ones that are late, and write a polite reminder in Bangla for each customer. Show me the letters first.", agBusy: !!s.agBusy || !(s.agIdea || "").trim(), agDrawLabel: s.agBusy ? "Your AI is drawing it…" : "Draw the workflow",
      agFolderName: s.agFold?.name || "Choose a folder", agFolder: async () => { const f = await this.folderFor(); if (f) this.setState({ agFold: f }); },
      agDraw: () => made(async () => { const r = await ask("agent/draft", { text: s.agIdea, folder: s.agFold?.folder || "" }); this.say(`${r.name} is drawn and switched off. Check it, then press Start to try it.`); return r; }), agBlank: () => made(() => ask("agent", { folder: s.agFold?.folder || "" })),
      isFlow: flow, ...(flow ? this.flowView(isDemo) : { isStep: false, isRuns: false, isAgentTab: false }), ...(isDemo ? this.demoView() : { isDemo: false, notDemo: true, demoShow: false }),
    };
  },
  flowView(isDemo) {
    const s = this.state, z = s.zoom || 1, all = s.nodes || [], lines = s.edges || [], at = (id) => all.find((n) => n.id === id), n = at(s.step), ways = n ? outs(n) : [], ty = n?.kind || "", ag = s.ag || {}, run = isDemo ? null : s.runs[s.runId], W = Math.max(400, ...all.map((x) => x.x + 290)), H = Math.max(420, ...all.map((x) => x.y + high(x) + 60));
    this.wide = W;
    const seen = new Set(isDemo ? s.demo.done : (run?.log || []).filter((e) => e.state === "ok").map((e) => e.node)), now = new Set((run?.log || []).filter((e) => ["now", "ask", "wait"].includes(e.state)).map((e) => e.node)), bad = new Set((run?.log || []).filter((e) => e.state === "bad").map((e) => e.node)), first = all.find((x) => x.kind === "start")?.id;
    if (run?.log.length) seen.add(first);
    const busy = isDemo ? seen.size > 0 : !!run && s.right === "runs", lit = (x) => busy && seen.has(x.a.id) && (seen.has(x.b.id) || now.has(x.b.id) || bad.has(x.b.id));
    const change = (o) => this.redraw(all.map((x) => (x.id === s.step ? { ...x, ...o } : x))), put = (k) => (e) => change({ [k]: e.target.value });
    const shape = lines.map((e, i) => ({ e, i, a: at(e[0]), b: at(e[1]) })).filter((x) => x.a && x.b).map((x) => ({ ...x, p: port(x.a, x.e[2]), q: { x: x.b.x, y: x.b.y + high(x.b) / 2 } })), list = n?.conds || [], words = n?.mode === "words", setCond = (i, o) => change({ conds: list.map((c, j) => (j === i ? { ...c, ...o } : c)) }), p = s.picking, w = s.wire;
    const end = (e, cancel) => {
      const d = this.drag;
      this.drag = null;
      if (d?.pan) return d.pan.classList.remove("held");
      if (d?.id && d.moved) return this.setAg({ nodes: this.state.nodes });
      if (!d?.wire) return;
      if (cancel || !d.moved) return this.setState({ wire: null });
      const c = this.spot(e), hit = all.find((x) => x.kind !== "start" && c.x > x.x - 20 && c.x < x.x + 200 && c.y > x.y - 10 && c.y < x.y + high(x) + 10);
      this.skip = Date.now();
      if (hit) { this.setState({ wire: null }); this.link(d.from, d.out, hit.id); } else this.setState({ wire: null, picking: { from: d.from, out: d.out, x: c.x, y: c.y } });
    };
    const reads = (ty === "file" || ty === "sheet"), st = ag.start || { kind: "manual", days: [] }, setStart = (o) => this.setAg({ start: { ...st, ...o } }, true), folderOf = (x) => (x || "").split(/[\\/]/).pop(), tab = ["runs", "agent"].includes(s.right) ? s.right : "step", going = !!run && !run.end && !run.gone, inChat = !!ag.from && st.kind === "manual"; // an expert needs to hear what to do
    const pickStart = async () => { const f = await this.folderFor(); if (f) setStart({ kind: "folder", path: f.folder }); };
    return {
      agentName: isDemo ? "Job search helper" : ag.name || "", canSwitch: !isDemo && st.kind !== "manual", switchText: ag.on ? "On" : "Off", agOn: !!ag.on, agOnCls: ag.on ? "on" : "", agFlip: () => this.flipAgent(ag.id, ag.on),
      runLabel: isDemo ? "Watch again" : going ? "Stop" : inChat ? "Use in a chat" : "Start", runIcon: going ? "M7 7h10v10H7z" : "M7 4l12 8-12 8z", runFlow: () => (isDemo ? this.watchDemo() : going ? this.act(() => ask("run", { id: run.id, do: "stop" })) : inChat ? this.saveAg().then(() => this.useAgent(ag)) : this.startAgent(ag.id)), addStep: () => this.setState({ picking: {} }),
      flowW: W, flowH: H, wrapW: W * z, wrapH: H * z, zoom: z, zoomText: `${Math.round(z * 100)}%`, edge: EDGE, zoomIn: () => this.zoomTo(z + 0.1), zoomOut: () => this.zoomTo(z - 0.1), zoomWheel: (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoomTo(z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 400), e); } },
      panDown: (e) => { // the empty space, or anywhere with the middle button; fingers scroll by themselves
        if (e.pointerType === "touch" || this.drag || !(e.button === 1 || (!e.button && (isDemo ? !e.target.closest(".port") : !e.target.closest("button"))))) return;
        const b = document.querySelector(".flowbox"), r = b.getBoundingClientRect();
        if (e.clientX - r.left > b.clientWidth || e.clientY - r.top > b.clientHeight) return; // its scroll bars
        if (e.button === 1) e.preventDefault();
        this.drag = { pan: b, x: e.clientX, y: e.clientY, left: b.scrollLeft, top: b.scrollTop };
      }, zoomFit: () => this.fit(0.3),
      nodes: all.map((x) => { const t = STEPS[x.kind] || STEPS.ai; return { key: x.id, x: x.x, y: x.y, name: x.kind === "start" && !isDemo ? ag.when || x.name : x.name, kind: t[0], h: high(x), tone: t[2], d: t[3], cls: `${x.id === s.step ? "on " : ""}${busy ? (bad.has(x.id) ? "bad" : now.has(x.id) ? "now" : seen.has(x.id) ? "done" : run?.end ? "dim" : "") : ""}`, pick: () => { if (Date.now() - (this.skip || 0) > 200) this.setState({ step: x.id, right: "step", rightOpen: true, opMenu: null }); }, down: (e) => { if (isDemo || e.button) return; const c = this.spot(e); this.drag = { id: x.id, dx: c.x - x.x, dy: c.y - x.y, c }; } }; }),
      ins: all.filter((x) => x.kind !== "start").map((x) => ({ key: x.id, x: x.x, y: x.y + high(x) / 2 })),
      ports: all.flatMap((x) => { const o = outs(x); return o.map((label, i) => { const c = port(x, i), used = shape.some((l) => l.a.id === x.id && l.e[2] === i), open = !used && !isDemo; return { ...c, key: `${x.id}${i}`, label, lx: c.x + (open ? 18 : 12), ly: c.y - 11, tone: tone(label, o.length), open, cls: (open ? "open" : "") + (isDemo ? " fixed" : ""), tip: `${label ? `${label}: ` : ""}add the next step, or drag a line from here`, down: (e) => { if (isDemo) return; e.preventDefault(); this.drag = { wire: true, from: x.id, out: i, c }; }, click: () => { if (isDemo || Date.now() - (this.skip || 0) < 400) return; this.drag = null; this.setState({ picking: { from: x.id, out: i } }); } }; }); }),
      edges: shape.map((x) => ({ key: `${x.i}`, d: curve(x.p, x.q), color: lit(x) ? "var(--blueb2)" : "var(--edge2)", w: lit(x) ? 3 : 2, o: busy && !lit(x) ? 0.35 : 1 })),
      mids: isDemo || busy || z < 0.55 ? [] : shape.map((x) => { const k = outs(x.a).length > 1, f = k ? 0.88 : 0.5; return { key: `${x.i}`, x: x.p.x + (x.q.x - x.p.x) * f, y: x.p.y + (x.q.y - x.p.y) * (k ? 0.95 : 0.5), add: () => this.setState({ picking: { edge: x.i } }), drop: () => this.redraw(all, lines.filter((_, i) => i !== x.i)) }; }),
      wireOn: !!w, wireD: w ? curve(w.a, w.b) : "M0 0", dragEnd: (e) => end(e), dragDrop: (e) => end(e, true),
      dragMove: (e) => { const d = this.drag; if (!d) return; if (d.pan) { const x = e.clientX - d.x, y = e.clientY - d.y; if (!d.moved && Math.hypot(x, y) < 4) return; if (!d.moved) { d.pan.setPointerCapture(e.pointerId); d.pan.classList.add("held"); } d.moved = true; this.skip = Date.now(); d.pan.scrollLeft = d.left - x; d.pan.scrollTop = d.top - y; return; } const c = this.spot(e); if (!d.moved && Math.hypot(c.x - d.c.x, c.y - d.c.y) < 6) return; if (!d.moved) document.querySelector(".flowin").setPointerCapture(e.pointerId); d.moved = true; if (d.wire) return this.setState({ wire: { a: d.c, b: c } }); this.skip = Date.now(); this.setState((q) => ({ nodes: q.nodes.map((x) => (x.id === d.id ? { ...x, x: Math.max(0, c.x - d.dx), y: Math.max(0, c.y - d.dy) } : x)) })); },
      pickOn: !!p, pickClose: () => this.setState({ picking: null }), pickTitle: p?.from && at(p.from) ? (outs(at(p.from))[p.out] ? `${outs(at(p.from))[p.out]}: what happens next?` : `What happens after “${at(p.from).name}”?`) : "Which step do you want to add?", pickList: Object.entries(STEPS).filter(([k]) => k !== "start" && k !== "mail" && (k !== "web" || s.window)).map(([k, t]) => ({ key: k, name: t[0], about: t[1], tone: t[2], d: t[3], go: () => this.addStep(k, p) })),
      tabs: isDemo ? [{ key: "demo", label: "About the demo", d: ICON.user, cls: "on", go: () => {} }] : [["step", "Step", "M4 7h6v10H4zM14 7h6v10h-6zM10 12h4"], ["runs", "Runs", ICON.play], ["agent", "Agent", ICON.user]].map(([id, label, d]) => ({ key: id, label, d, cls: tab === id ? "on" : "", go: () => { this.setState({ right: id }); if (id === "runs" && !s.runId && ag.runs?.[0]) { this.setState({ runId: ag.runs[0].id }); this.loadRun(ag.runs[0].id); } } })),
      isStep: isDemo || tab === "step", isRuns: !isDemo && tab === "runs", isAgentTab: !isDemo && tab === "agent",
      stepKind: STEPS[ty]?.[0] || "", stepName: n?.name || "Choose a step", stepAbout: n?.about || "", stepEdit: !!n && !isDemo, stepRead: !n || isDemo, canDrop: !isDemo && !!n && ty !== "start",
      edIf: ty === "if", edSwitch: ty === "switch", edStart: ty === "start", edRead: reads, edWait: ty === "wait", edCmd: ty === "cmd", edPlain: ["ai", "ask", "web", "cmd"].includes(ty) || reads && words, edHole: ["ai", "ask", "web"].includes(ty) || reads,
      plainLabel: { ask: "What should it ask you?", cmd: "The command", web: "What should it look up?" }[ty] || "What should this step do?", plainHint: { ask: "For example: Are these letters right?", cmd: "For example: git pull", web: "For example: the price of onions today on two Dhaka shop sites", sheet: "For example: write “Reminded” in the column Status for this customer", file: "For example: move the file into a folder named after the supplier" }[ty] || "Say it in your own words. For example: write a polite reminder in Bangla for {Name}", stepHelp: HELP[ty] || "",
      onStepName: put("name"), onStepAbout: (e) => change({ about: e.target.value, okay: "" }), stepQ: n?.q || "", onStepQ: put("q"), stepPath: n?.path || "", onStepPath: put("path"), agFiles: (s.agFiles || []).map((f) => ({ key: f, p: f })), readModes: seg([["read", ty === "sheet" ? "Read the rows" : "Just read it"], ["words", "Do something with it"]], words ? "words" : "read", (mode) => change({ mode })),
      waitN: String(n?.n || 1), onWaitN: (e) => { const v = parseInt(e.target.value); if (v > 0) change({ n: Math.min(365, v) }); }, waitUnits: seg([["minutes", "Minutes"], ["hours", "Hours"], ["days", "Days"]], n?.unit || "days", (unit) => change({ unit })), cmdAsk: !(n?.okay && n.okay === n.about?.trim()), cmdCls: n?.okay && n.okay === n.about?.trim() ? "" : "on",
      cmdFlip: async () => { if (n.okay) return change({ okay: "" }); if (!n.about.trim()) return this.say("Write the command first."); if (await this.sure("Run this without asking?", `“${n.about.trim()}” will run each time without a question. If you change the command, Nijesho asks again.`, "Don't ask again")) change({ okay: n.about.trim() }); },
      ifRule: ty === "if" && !words, ifWords: ty === "if" && words, ifModes: seg([["rule", "Exact rule"], ["words", "In my own words"]], words ? "words" : "rule", (mode) => change({ mode })),
      conds: ty === "if" ? list.map((c, i) => ({ ...c, key: `${i}`, head: i ? "" : "If", more: i > 0, joins: seg([["and", "and"], ["or", "or"]], n.join || "and", (join) => change({ join })), onA: (e) => setCond(i, { a: e.target.value }), onB: (e) => setCond(i, { b: e.target.value }), needB: c.op !== "is empty", open: s.opMenu === i, toggle: () => { this.setState({ opMenu: s.opMenu === i ? null : i }); later(() => document.querySelector(".rule .menu")?.scrollIntoView({ block: "nearest" })); }, ops: OPS.map((o) => ({ label: o, cls: o === c.op ? "on" : "", go: () => { setCond(i, { op: o }); this.setState({ opMenu: null }); } })), drop: () => change({ conds: list.filter((_, j) => j !== i) }) })) : [], addCond: () => change({ conds: [...list, { a: "", op: "is", b: "" }] }),
      swWays: ty === "switch" ? ways.slice(0, -1).map((name, i) => ({ key: `${i}`, name, on: (e) => change({ outs: ways.map((x, j) => (j === i ? e.target.value : x)) }), drop: () => this.redraw(all.map((x) => (x.id === s.step ? { ...x, outs: ways.filter((_, j) => j !== i) } : x)), lines.filter((e) => e[0] !== s.step || e[2] !== i).map((e) => (e[0] === s.step && e[2] > i ? [e[0], e[1], e[2] - 1] : e))) })) : [],
      addWay: () => ways.length < 9 && this.redraw(all.map((x) => (x.id === s.step ? { ...x, outs: [...ways.slice(0, -1), `Way ${ways.length}`, "Else"] } : x)), lines.map((e) => (e[0] === s.step && e[2] === ways.length - 1 ? [e[0], e[1], ways.length] : e))),
      hasWays: ways.length > 1, ways: ways.length > 1 ? ways.map((label, i) => { const to = shape.filter((l) => l.a.id === n.id && l.e[2] === i).map((l) => l.b.name); return { key: `${i}`, label: label || `Way ${i + 1}`, tone: tone(label, ways.length), to: to.join(", ") || (isDemo ? "" : "Stops here"), can: !isDemo && !to.length, add: () => this.setState({ picking: { from: n.id, out: i } }) }; }) : [],
      dropStep: () => this.redraw(all.filter((x) => x.id !== s.step), lines.filter((e) => e[0] !== s.step && e[1] !== s.step), { step: first }),
      startKinds: seg([["manual", "By hand"], ["time", "At a time"], ["every", "Again and again"], ["folder", "New file"]], st.kind, (kind) => (kind === "folder" && !st.path ? pickStart() : setStart({ kind, at: st.at || "09:00", every: st.every || 60 }))), stManual: st.kind === "manual", stTime: st.kind === "time", stEvery: st.kind === "every", stFolder: st.kind === "folder",
      stDays: DAYS.map((name, i) => { const on = (st.days || []).includes(i); return { key: name, name, label: name.slice(0, 2), on, cls: on ? "on" : "", go: () => setStart({ days: on ? st.days.filter((d) => d !== i) : [...(st.days || []), i].sort() }) }; }), stAt: st.at || "09:00", onStAt: (e) => e.target.value && setStart({ at: e.target.value.slice(0, 5) }), everyList: seg(EVERY, st.every, (every) => setStart({ every })), stPath: folderOf(st.path) || "Choose the folder", stPick: pickStart, stEnding: st.ending || "", onStEnding: (e) => this.setAg({ start: { ...st, ending: e.target.value.replace(/[^\w]/g, "") } }),
      stNote: st.kind === "manual" ? "" : `${ag.on ? "This agent is on." : "This agent is off. Turn it on at the top."} The PC must be on. Nijesho may be closed, if “Let agents run in the background” is on in Settings.`,
      agName: ag.name || "", onAgName: (e) => this.setAg({ name: e.target.value }), agAbout: ag.about || "", onAgAbout: (e) => this.setAg({ about: e.target.value }), agPlace: ag.folder ? ag.folderName || folderOf(ag.folder) : "Documents, Nijesho", agHasFolder: !!ag.folder, agPick: async () => { const f = await this.folderFor(); if (f) this.setAg({ folder: f.folder }, true); }, agNoFolder: () => this.setAg({ folder: "" }, true),
      agManyAi: s.ai.list.length > 1, agAis: [{ id: "", name: "The usual one", about: this.brain({})?.name || "" }, ...s.ai.list.map((a) => ({ id: a.id, name: a.name, about: a.online ? "Online. What it reads leaves this PC" : a.here ? "On this PC" : "In your network" }))].map((a) => ({ ...a, key: a.id || "usual", on: (ag.ai || "") === a.id, cls: (ag.ai || "") === a.id ? "on" : "", go: () => this.setAg({ ai: a.id }, true) })),
      agAsk: !ag.free, agAskCls: ag.free ? "" : "on", agAskFlip: async () => { if (ag.free || await this.sure("Change files without asking?", "This agent may then change and make files in its folder while you are away. Each step keeps the old versions, so you can undo it. Commands and websites still ask.", "Don't ask")) this.setAg({ free: !ag.free }, true); },
      agHasRole: !!ag.role, agRole: ag.role || "", onAgRole: (e) => this.setAg({ role: e.target.value }), agFrom: ag.from || "",
      agTidy: async () => { await this.saveAg(); const r = await this.act(() => ask("agent", { id: ag.id, tidy: true })); if (r) { this.setState({ nodes: r.nodes, edges: r.edges }); later(() => this.fit()); } }, agCopy: async () => { await this.saveAg(); const r = await this.act(() => ask("agent", { copy: ag.id })); if (r) { await this.loadAgents(); this.openAgent(r.id); this.say("This is the copy. It is switched off."); } },
      agDrop: async () => { if (await this.sure("Delete this agent?", `“${ag.name}” and the list of its runs are deleted. Files it made stay.`, "Delete")) { this.agWait = null; if (await this.act(() => ask("agent", { id: ag.id, remove: true }))) { this.go("agents"); this.loadAgents(); } } },
      rv: run && !run.gone ? { on: true, ...this.runVals(run), when: time(run.at), html: run.result && run.end ? markdown(run.result) : null, copy: async () => { await navigator.clipboard.writeText(run.result); this.say("Copied."); } } : { on: false, asks: [], steps: [] }, runNone: !ag.runs?.length && !run, runMany: (ag.runs?.length || 0) > 1,
      runs: (ag.runs || []).map((r) => ({ key: r.id, when: time(r.at), what: r.why, stateText: STATE[r.state]?.[0], tone: STATE[r.state]?.[1], go: () => { this.setState({ runId: r.id }); this.loadRun(r.id); document.querySelector("aside .runlog")?.scrollIntoView({ block: "center" }); } })),
    };
  },

  /** One run: its questions first, then each step with what came out of it. */
  runVals(run) {
    const s = this.state, open = s.runOpen || {}, asks = [];
    for (const a of run.asks) {
      const text = s.runText?.[a.token], failed = a.state === "failed", cmd = a.kind === "cmd", long = a.text && !failed && !cmd;
      asks.push({ key: `t${a.token}`, title: failed ? `“${a.name}” did not work` : a.q, about: failed ? a.q : a.about && !cmd ? a.about : "", edit: text !== undefined, text: text ?? a.text, rows: "10", onText: (e) => this.setState({ runText: { ...s.runText, [a.token]: e.target.value } }), html: long && text === undefined ? markdown(a.text) : null, canEdit: long && text === undefined, startEdit: () => this.setState({ runText: { ...s.runText, [a.token]: a.text } }), diff: null, all: null,
        noLabel: failed ? "Skip it" : cmd ? "Don't run it" : "No", yesLabel: failed ? "Try again" : cmd ? "Run it" : "Yes, go on", no: () => this.answerRun(run.id, failed ? { do: "skip", token: a.token } : { do: "answer", token: a.token, yes: false }), yes: () => this.answerRun(run.id, failed ? { do: "retry", token: a.token } : { do: "answer", token: a.token, yes: true, ...(text !== undefined ? { text } : {}) }) });
    }
    for (const [key, live] of Object.entries(s.live)) { // the questions of a step that is working now: files, commands, websites
      if (!key.startsWith(`${run.chat}/`) || !live.ask) continue;
      const q = live.ask, reply = (value) => () => this.act(() => ask("reply", { id: q.reply, value })), cmd = q.kind === "command", file = q.kind === "file";
      asks.push({ key: `q${q.reply}`, title: q.q, about: file ? "" : q.after || "", html: null, canEdit: false, diff: file && q.after != null ? this.runDiff(q) : null, all: file ? reply("all") : null, no: reply("no"), yes: reply("yes"), noLabel: "Don't allow", yesLabel: cmd ? "Run it" : "Allow" });
    }
    const steps = run.log.map((e, i) => { const k = `${run.id}${i}`, live = e.thread && s.live[`${run.chat}/${e.thread}`], html = open[k] ? e.text || live?.text : ""; return { key: k, name: e.about ? `${e.name}: ${e.about}` : e.name, line: live ? live.ask ? "Waits for you" : live.steps?.findLast((x) => x.on)?.say || live.note || "Working" : e.state === "ask" ? "Waits for you" : e.note || (e.secs > 2 ? `${e.secs} seconds` : ""), cls: { ok: "done", bad: "bad", no: "no" }[e.state] || "now", open: !!open[k] && !!(e.text || e.thread), html: html ? markdown(html) : null, go: () => this.setState({ runOpen: { ...open, [k]: !open[k] } }), talk: e.thread ? async () => { await this.goChat(run.chat); this.setState({ right: e.thread, rightOpen: true }); } : null }; });
    const waits = asks.length && !run.end;
    return { name: run.name, why: run.why, asks, steps, going: !run.end, stateText: STATE[waits ? "ask" : run.state]?.[0] || "", tone: STATE[waits ? "ask" : run.state]?.[1] || "", stop: () => this.act(() => ask("run", { id: run.id, do: "stop" })), show: () => this.openAgent(run.agent, run.id) };
  },
  runDiff(q) { if (this.runSeen !== q.reply) { this.runSeen = q.reply; this.runDiffNode = difference(q.before, q.after); } return this.runDiffNode; },
  /** A run or a new agent inside an answer of a chat. */
  agentCards(more) {
    const out = {}, s = this.state;
    if (more.run) {
      const run = s.runs[more.run];
      if (!run) this.loadRun(more.run);
      out.run = run && !run.gone ? this.runVals(run) : null;
    }
    const a = more.made && s.agents.find((x) => x.id === more.made);
    if (a) out.made = { title: `I made an agent: ${a.name}`, about: `${more.madeWhy ? `${more.madeWhy} ` : ""}${a.about}`, when: `${a.when}. ${a.on ? "It is on." : "It is switched off until you turn it on."}`, look: () => this.openAgent(a.id), drop: async () => { await this.act(() => ask("agent", { id: a.id, remove: true })); if (more.madeWhy) this.save({ noAgent: [...(s.settings.noAgent || []), more.madeFrom || a.name].slice(-50) }); this.loadAgents(); this.say("The agent is deleted."); } };
    return out;
  },
};
