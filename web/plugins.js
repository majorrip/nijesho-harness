// The Plugins page: the list, one plugin with its services, and adding your own.
import { ask } from "./server.js";
import { MENU } from "./words.js";

/** topic: [name, colour, picture] */
const TOPICS = {
  office: ["Office work", "blue", "M4 8h16v11H4zM9 8V5h6v3M4 13h16"], design: ["Design", "", "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"], money: ["Money and banking", "green", "M4 20h16M6 16V9M11 16V5M16 16v-5"],
  law: ["Law", "navy", "M12 4v16M7 20h10M5 7h14M5 7l-2 6h4zM19 7l-2 6h4z"], health: ["Health and science", "", "M9 4h6v5h5v6h-5v5H9v-5H4V9h5z"], learn: ["Learning", "amber", "M3 8l9-4 9 4-9 4zM7 10v5c0 3 10 3 10 0v-5"],
  code: ["Programming", "navy", "M8 7l-5 5 5 5M16 7l5 5-5 5"], com: ["Community", "amber", "M9 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M3 19c1-4 3-5 6-5s5 1 6 5M16 6a3 3 0 0 1 0 5M18 14c2 1 3 3 3 5"],
}, MINE = ["", "blue", MENU.plug];
/** works: [label, colour, heading, explanation] */
const WORKS = {
  y: ["Works now", "green", "It works right away", "It needs no account and no other program. It teaches Nijesho a kind of work."],
  p: ["Partly works now", "blue", "Its skills work right away", "It can also use services on the internet. Each one needs an account of yours, and some don't let Nijesho in yet."],
  a: ["Needs your account", "blue", "You sign in with your own account", "Nijesho asks the service after you press Add. A few services let only apps in that they know, and then the page says so."],
  r: ["Runs commands, asks first", "blue", "It uses commands", "Its skills may want to run commands on this PC, such as Python or git. Nijesho shows you each one first. The programs have to be on this PC."],
  s: ["Needs extra set-up", "navy", "It needs another program on this PC", "Usually Node.js, Python or a key from the maker. It fits people who are used to installing such things."],
  w: ["Waiting for permission", "amber", "We are still working on permission", "This service has to allow Nijesho first. You can't use it yet."],
};
const STATES = { on: ["On", "green"], part: ["Partly works", "blue"], step: ["Needs you", "amber"], closed: ["Waiting for permission", "amber"], broken: ["Has a problem", "amber"], off: ["Off", "navy"] };
const STEPS = { ready: ["Connected", "green"], sign: ["Sign in", "amber"], needs: ["Needs a key", "amber"], trust: ["Needs your yes", "amber"], closed: ["Not open to us yet", "navy"], broken: ["Problem", "amber"], new: ["Connecting…", "navy"] };
const many = (n) => `${n.toLocaleString("en")} ${n === 1 ? "plugin" : "plugins"}`;

export const plugins = {
  /** Look for plugins. `o` is what changed: q, ok, topic or room. */
  lookPlugs(o = {}) {
    const pf = { q: "", ok: "", topic: "", ...this.state.pf, room: 24, ...o };
    this.setState({ pf });
    clearTimeout(this.pfWait);
    this.pfWait = setTimeout(async () => {
      const { q, ok, topic, room } = pf, r = await ask("plugins", undefined, { q, ok, topic, room }).catch(() => null);
      if (r) this.setState((s) => ({ pf: { ...s.pf, ...r } }));
    }, "q" in o ? 150 : 0);
  },
  /** `x` is one from the list, or one of the user's own, which has an id. */
  async openPlug(x) {
    this.go("plugin", { plug: x, plugAt: "", plugKeys: {}, plugWait: null });
    document.querySelector("main .page")?.scrollTo(0, 0);
    if (x.id) await this.freshPlug(x.id);
  },
  async freshPlug(id) {
    const one = await ask("plugin", undefined, { id }).catch(() => null);
    if (one && this.state.plug?.id === id) this.setState((s) => ({ plug: one, plugWait: one.services.find((x) => x.name === s.plugWait?.name)?.state === "ready" ? null : s.plugWait }));
  },
  plugHeard(e) {
    if (e.text) { this.setState({ plugWait: null }); this.say(e.text.replace(" You can close this page.", "")); }
    clearTimeout(this.plugTimer);
    this.plugTimer = setTimeout(async () => { const d = await ask("start").catch(() => null); if (d) this.setState({ plugins: d.plugins, skills: d.skills }); if (this.state.plug?.id) this.freshPlug(this.state.plug.id); }, 60);
  },
  /** Something with a plugin that the user has, or gets now. */
  async plugAct(path, body, busy = path) {
    if (this.state.plugBusy) return null;
    this.setState({ plugBusy: busy });
    const r = await this.act(() => ask(path, body));
    this.setState({ plugBusy: "" });
    if (r?.plugins) this.setState((s) => ({ plugins: r.plugins, skills: r.skills, ...(r.one && (s.view !== "plugin" || !s.plug?.id || s.plug.id === r.id) ? { plug: r.one } : {}) }));
    return r;
  },

  plugView(v) {
    const s = this.state, list = v === "plugins", look = (x) => (x.topic && TOPICS[x.topic]) || MINE, x = s.plug, pf = s.pf;
    if (list && !pf) queueMicrotask(() => !this.state.pf && this.lookPlugs());
    const tab = (label, n, on, o, tone) => ({ key: label, label, n: (n || 0).toLocaleString("en"), on, tone: tone || "", dot: !!tone, cls: on ? "on" : "", go: () => this.lookPlugs(o) });
    const base = (p) => ({ key: p.id || p.key, name: p.name, by: p.by, about: p.about, tone: look(p)[1], d: look(p)[2], open: () => this.openPlug(p) });
    return {
      isPlugins: list, isPlugin: v === "plugin" && !!x, isOwnPlugin: v === "ownplugin",
      plugOwn: () => { this.go("ownplugin", { plugForm: { name: "", about: "", address: "", key: "" }, fromClaude: [] }); ask("plugin/claude").then((fromClaude) => this.setState({ fromClaude })).catch(() => {}); }, goPlugins: () => this.go("plugins"),
      plugNone: !s.plugins?.length, plugMine: (s.plugins || []).map((p) => ({ ...base(p), state: STATES[p.state][0], stTone: STATES[p.state][1], on: p.on, cls: p.on ? "on" : "", flip: () => this.plugAct("plugin", { id: p.id, act: "on", value: !p.on }) })),
      plugQ: pf?.q || "", onPlugQ: (e) => this.lookPlugs({ q: e.target.value }), plugOks: [tab("All", 0, !pf?.ok, { ok: "" }), ...Object.entries(WORKS).filter(([k]) => pf?.works?.[k] || pf?.ok === k).map(([k, [label, tone]]) => tab(label, pf.works?.[k], pf.ok === k, { ok: k }, tone))],
      plugCats: [tab("All", 0, !pf?.topic, { topic: "" }), ...Object.entries(TOPICS).filter(([k]) => pf?.topics?.[k] || pf?.topic === k).map(([k, [label]]) => ({ ...tab(label, pf.topics?.[k], pf.topic === k, { topic: k }), dot: true }))],
      plugCount: pf?.found === undefined ? "" : many(pf.found), plugFind: (pf?.list || []).map((p) => ({ ...base(p), okText: WORKS[p.works][0], okTone: WORKS[p.works][1], label: p.works === "w" ? "Look" : "See and add" })), plugNothing: pf?.found === 0, plugMore: (pf?.found || 0) > (pf?.list?.length || 0), plugMoreGo: () => this.lookPlugs({ room: pf.room + 48 }),
      pg: v === "plugin" && x ? this.onePlug(x, look(x)) : {}, ...this.ownPlug(v),
    };
  },

  onePlug(x, [, tone, d]) {
    const s = this.state, mine = !!x.id, ok = WORKS[x.works], told = s.settings.tell || [], busy = s.plugBusy, act = (body, tag) => this.plugAct("plugin", { id: x.id, ...body }, tag), waits = x.works === "w";
    const skills = x.skills || [], serv = (mine && x.services) || [], show = s.plugAll ? skills : skills.slice(0, 8);
    return {
      name: x.name, by: x.by, tone, d, about: x.about || "", mine, on: !!x.on, cls: x.on ? "on" : "", onText: x.on ? "On" : "Off", flip: () => act({ act: "on", value: !x.on }), fresh: !mine && !waits, waits: !mine && waits, showOk: !mine && !!ok, okTone: ok?.[1], okLabel: ok?.[0], okHead: ok?.[2], okWhy: ok?.[3],
      hasPage: !mine && !!x.page, page: () => this.page(x.page), hosts: !mine && x.services?.length && !waits ? `It can use: ${x.services.join(", ")}.` : "",
      add: async () => { const r = await this.plugAct("plugin/add", { key: x.key }); if (r) { this.lookPlugs(); this.say(`${x.name} is added.`); } }, addLabel: busy === "plugin/add" ? "Adding…" : "Add this plugin", busy: !!busy, addNote: x.who === "c" ? "Anyone can put a plugin on the community list. Look at the maker's page first, and add it only if you trust them." : "You can turn it off or remove it at any time.",
      told: told.includes(x.key), tellLabel: told.includes(x.key) ? "We will tell you" : "Tell me when it works", tell: () => this.save({ tell: told.includes(x.key) ? told.filter((k) => k !== x.key) : [...told, x.key] }),
      services: serv.map((sv) => this.plugService(x, sv, act)), hasServices: serv.length > 0,
      hasSkills: skills.length > 0, skills: show.map((k) => ({ key: k.id, name: k.name, about: k.about.length > 220 ? `${k.about.slice(0, 210)}…` : k.about, use: () => this.useSkill(k), can: x.on })), more: skills.length > show.length ? `Show all ${skills.length}` : "", moreGo: () => this.setState({ plugAll: true }),
      safe: mine ? (serv.length ? "What Nijesho reads in a service comes to this PC. If your chat uses an online AI, that AI sees it too." : "Most plugins were written for Claude, so they may work less well with a small AI.") + (x.from ? ` From ${x.from}.` : "") : "",
      drop: async () => { if (await this.sure(`Remove ${x.name}?`, "Its files, sign-ins and keys are deleted from this PC. Your chats stay.", "Remove") && await act({ act: "drop" }, "drop")) { this.lookPlugs(); this.go("plugins", { plug: null }); } },
    };
  },

  plugService(x, sv, act) {
    const s = this.state, step = STEPS[sv.state], open = s.plugAt === sv.name || x.services.length === 1, at = { service: sv.name }, tag = `${sv.name}`, busy = s.plugBusy === tag, waiting = s.plugWait?.name === sv.name, keys = s.plugKeys?.[sv.name] || {}, put = (k) => (e) => this.setState((z) => ({ plugKeys: { ...z.plugKeys, [sv.name]: { ...z.plugKeys?.[sv.name], [k]: e.target.value } } }));
    const go = async (body) => { const r = await act({ ...at, ...body }, tag); if (r) this.setState((z) => ({ plugKeys: { ...z.plugKeys, [sv.name]: {} } })); return r; }, may = (t) => [["always", "Always"], ["ask", "Ask first"], ["never", "Never"]].map(([k, label]) => ({ label, on: t.may === k, cls: t.may === k ? "on" : "", go: () => act({ ...at, act: "may", tool: t.id, value: k }, `${sv.name}/${t.id}`) }));
    const is = (k) => open && sv.state === k && !waiting;
    return {
      key: sv.name, name: x.services.length === 1 ? x.name : sv.title, where: sv.command ? "A program on this PC" : sv.url.replace(/^https?:\/\//, "").split("/")[0], step: step[0], tone: step[1], open, shut: !open, single: x.services.length === 1, look: () => this.setState({ plugAt: open ? "" : sv.name }), busy,
      sign: is("sign"), signGo: async () => { const r = await go({ act: "sign" }); if (r?.address) this.setState({ plugWait: { name: sv.name, address: r.address } }); }, signLabel: busy ? "Opening…" : "Sign in",
      waiting: open && waiting, again: () => this.page(s.plugWait.address), cancel: () => this.setState({ plugWait: null }),
      needs: is("needs") || open && sv.state === "broken" && sv.needs.length > 0, github: sv.github, githubGo: () => this.page("https://github.com/settings/personal-access-tokens/new"),
      fields: sv.needs.map((n) => ({ key: n.key, label: sv.github ? "Your GitHub token" : n.key === "KEY" ? "Key" : n.key, value: keys[n.key] || "", hint: n.have ? "Saved. Type to change it" : "", set: put(n.key) })), keysSave: (e) => { e.preventDefault(); go({ act: "keys", value: Object.fromEntries(Object.entries(keys).filter(([, t]) => t.trim())) }); },
      trust: is("trust"), command: sv.command, trustGo: () => go({ act: "trust" }), trustLabel: busy ? "Starting…" : "Allow and start",
      closed: is("closed"), key1: keys.KEY || "", onKey1: put("KEY"), key1Save: (e) => { e.preventDefault(); go({ act: "key", value: keys.KEY || "" }); },
      broken: is("broken"), problem: sv.problem, retry: () => go({ act: "check" }), retryLabel: busy ? "Trying…" : "Try again",
      ready: is("ready"), tools: sv.tools.map((t) => ({ key: t.id, name: t.name, about: t.about, may: may(t) })), noTools: is("ready") && !sv.tools.length, canOut: open && (sv.signed || sv.needs.some((n) => n.have)), outLabel: sv.signed ? "Sign out" : "Forget the key", out: () => go({ act: "out" }),
    };
  },

  ownPlug(v) {
    const s = this.state, f = s.plugForm || {}, put = (k) => (e) => this.setState((z) => ({ plugForm: { ...z.plugForm, [k]: e.target.value } })), show = (r) => { if (r) { this.go("plugin", { plug: r.one, plugAt: "", plugKeys: {}, plugWait: null }); this.freshPlug(r.id); } }, take = async (list) => { if (list[0]) show(await this.plugAct("plugin/import", list[0])); };
    return v !== "ownplugin" ? {} : {
      opName: f.name, opAbout: f.about, opAddress: f.address, opKey: f.key, onOpName: put("name"), onOpAbout: put("about"), onOpAddress: put("address"), onOpKey: put("key"), opProgram: !!f.address?.trim() && !f.address.includes("://"), opCan: !(f.name?.trim() && f.address?.trim()) || !!s.plugBusy, opLabel: s.plugBusy === "plugin/own" ? "Adding…" : "Add it",
      opAdd: async (e) => { e.preventDefault(); show(await this.plugAct("plugin/own", f)); }, opChoose: () => this.chooseFiles(take, ".zip,.plugin,.mcpb"), opDrop: (e) => { e.preventDefault(); e.stopPropagation(); take([...e.dataTransfer.files]); }, opOver: (e) => e.preventDefault(),
      opClaude: (s.fromClaude || []).length > 0, opNoClaude: !(s.fromClaude || []).length, opList: (s.fromClaude || []).map((c) => ({ key: c.name, name: c.name, about: c.about, go: async () => show(await this.plugAct("plugin/own", { claude: c.name })) })),
    };
  },
};
