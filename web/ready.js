// Ready-made agents and skills: search, filter and add. The list itself is in the program; only what fits is sent here.
import { ask } from "./server.js";
import { ICON } from "./words.js";

const BARS = "M4 20h16M6 16V9M11 16V5M16 16v-5", PAPER = "M6 3h9l4 4v14H6zM9 12h6M9 16h6";
/** topic: [name, colour, picture] */
const TOPICS = {
  biz: ["Running a business", "blue", "M4 8h16v11H4zM9 8V5h6v3M4 13h16"], job: ["CVs and job search", "blue", "M4 8h16v11H4zM9 8V5h6v3M4 13h16"],
  sell: ["Customers and sales", "amber", "M4 17l6-6 4 4 6-8M15 7h5v5"], write: ["Writing and marketing", "", "M4 20l1-4L16 5l3 3L8 19z"],
  team: ["Meetings and colleagues", "green", "M9 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M3 19c1-4 3-5 6-5s5 1 6 5M16 6a3 3 0 0 1 0 5M18 14c2 1 3 3 3 5"],
  find: ["Finding things out", "blue", "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4 4"], money: ["Numbers and contracts", "green", BARS], num: ["Tables, bills and PDFs", "amber", BARS],
  docs: ["Papers and scans", "navy", PAPER], plan: ["Planning and deciding", "", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M15.500 8.500l-2 5-5 2 2-5z"],
  media: ["Sound and video", "green", "M3 6h18v12H3zM10 9l5 3-5 3z"], look: ["Pictures, slides and video", "green", "M3 6h18v12H3zM10 9l5 3-5 3z"],
  home: ["Home and shopping", "blue", "M4 11l8-7 8 7v9H4zM10 20v-6h4v6"], rule: ["Rules and quality", "navy", "M12 4v16M7 20h10M5 7h14M5 7l-2 6h4zM19 7l-2 6h4z"],
  pweb: ["Websites and apps", "blue", "M3 5h18v14H3zM3 9h18M6 7h1"], plang: ["Languages and frameworks", "navy", "M8 7l-5 5 5 5M16 7l5 5-5 5"],
  ptest: ["Testing and fixing bugs", "green", "M4 12l5 5L20 6"], pdata: ["Data and databases", "amber", "M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0M4 12c0 4 16 4 16 0"],
  pops: ["Servers and releases", "navy", "M4 4h16v6H4zM4 14h16v6H4zM7 7h1M7 17h1"], psec: ["Security", "", "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"],
  pai: ["Building with AI", "amber", "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"], pplan: ["Planning and documents", "green", PAPER],
  xpap: ["Papers and research", "green", PAPER], xsta: ["Statistics and charts", "amber", BARS], xbio: ["Biology and genes", "green", "M7 3c0 9 10 9 10 18M17 3c0 9-10 9-10 18M8 7h8M8 17h8"],
  xchem: ["Chemistry and medicines", "blue", "M9 3h6M10 3v6l-5 10h14L14 9V3M8 14h8"], xmed: ["Health and clinics", "", "M9 4h6v5h5v6h-5v5H9v-5H4V9h5z"],
  xphy: ["Physics, maths and space", "navy", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3.500 3 3.500 15 0 18M12 3c-3.500 3-3.500 15 0 18"],
};
const WORKS = { y: ["Works now", "green"], r: ["Runs commands, asks first", "blue"], s: ["Needs extra set-up", "navy"] };
const GROUPS = [["all", "All"], ["day", "Everyday work"], ["dev", "Programming"], ["sci", "Science"]];

export const ready = {
  /** Look for ready-made ones. `o` is what changed: q, group, topic or room. */
  async lookReady(kind, o = {}) {
    const old = this.state.rd?.kind === kind ? this.state.rd : { q: "", group: "all", topic: "" }, rd = { ...old, room: 24, ...o, kind };
    this.setState({ rd });
    clearTimeout(this.rdWait);
    this.rdWait = setTimeout(async () => {
      const { q, group, topic, room } = rd, r = await ask("ready", undefined, { kind, q, group, topic, room }).catch(() => null);
      if (r && this.state.rd?.kind === kind) this.setState((s) => ({ rd: { ...s.rd, ...r } }));
    }, "q" in o ? 150 : 0);
  },
  async addReady(kind, x) {
    const key = `${kind}/${x.path}`;
    if (this.state.rdBusy?.[key]) return null;
    const busy = (on) => this.setState((s) => ({ rdBusy: { ...s.rdBusy, [key]: on } }));
    busy(true);
    const r = await this.act(() => ask("ready/add", { kind, path: x.path }));
    busy(false);
    if (!r) return null;
    if (r.skills) this.setState({ skills: r.skills }); else await this.loadAgents();
    if (this.state.rd?.kind === kind) this.lookReady(kind, { room: this.state.rd.room });
    return r;
  },
  async useAgent(a) { await this.newChat(); this.setState({ agentUse: { id: a.id, name: a.name } }); this.focusBox(); },
  async useSkill(x) { await this.newChat(); this.setState({ use: [x.id] }); this.focusBox(); },

  readyView(v) {
    const kind = v === "agents" ? "agent" : v === "skills" ? "skill" : "";
    if (!kind) return { rdOn: false };
    const s = this.state, rd = s.rd?.kind === kind ? s.rd : null, agent = kind === "agent", many = agent ? "agents" : "skills";
    if (!rd) queueMicrotask(() => this.state.rd?.kind !== kind && this.lookReady(kind));
    const list = rd?.list || [], tab = (label, n, on, o) => ({ key: label, label, n, on, cls: on ? "on" : "", go: () => this.lookReady(kind, o) }), topics = Object.entries(rd?.topics || {});
    return {
      rdOn: true, rdTitle: `Ready-made ${many}`, rdFind: `Search ready-made ${many}`, rdHint: `Search ${many}`,
      rdAbout: agent ? "Each one knows one kind of work. Add it, and it becomes your own agent that you can change. Then type @ in a chat to give it a job." : "Each one teaches Nijesho one kind of work. Add it, and it becomes your own skill that you can change. Then type / in a chat to use it.",
      rdFrom: "They are free and made by other people. Nijesho still asks you before it changes a file or runs a command.",
      rdQ: rd?.q || "", onRdQ: (e) => this.lookReady(kind, { q: e.target.value }),
      rdGroups: GROUPS.filter(([g]) => rd?.groups?.[g]).map(([g, label]) => tab(label, rd.groups[g], rd.group === g, { group: g, topic: "" })),
      rdSub: topics.length > 1, rdTopics: topics.sort((a, b) => b[1] - a[1]).map(([t, n]) => tab(TOPICS[t][0], n, rd.topic === t, { topic: rd.topic === t ? "" : t })),
      rdList: list.map((x) => { const [topic, tone, d] = TOPICS[x.topic], [okText, okTone] = WORKS[x.works], busy = !!s.rdBusy?.[`${kind}/${x.path}`]; return { ...x, key: x.path, kind: topic, tone, d, okText, okTone, can: !x.have, busy, addText: busy ? "Adding…" : "Add", add: async () => { const r = await this.addReady(kind, x); if (r) this.tell({ label: "Try it in a chat", title: r.name, text: agent ? "is now your agent" : "is now your skill", go: () => (agent ? this.useAgent(r) : this.useSkill(r)) }); } }; }),
      rdNone: !!rd?.groups && !list.length, rdNoText: agent ? "No ready-made agent fits. Press New agent and describe the job." : "No ready-made skill fits. Press New skill and describe the job.",
      rdMore: (rd?.found || 0) > list.length, rdMoreGo: () => this.lookReady(kind, { room: rd.room + 48 }),
    };
  },

  /** Ready-made ones that fit what the person types after / or @. */
  offerReady(kind, q) {
    clearTimeout(this.offWait);
    if (q.length < 2) return this.setState({ offer: null });
    this.offWait = setTimeout(async () => { const r = await ask("ready", undefined, { kind, q }).catch(() => null); if (r && this.state.picker?.q === q) this.setState({ offer: { kind, q, list: r.list.filter((x) => !x.have).slice(0, 4) } }); }, 120);
  },
  offered(p, use) {
    const o = this.state.offer;
    if (!p || !o || o.kind !== p.kind) return [];
    return o.list.map((x) => { const [, tone, d] = TOPICS[x.topic], busy = !!this.state.rdBusy?.[`${o.kind}/${x.path}`]; return { id: `ready:${x.path}`, name: x.name, about: x.about, tone, d, fresh: true, freshText: busy ? "Adding…" : "Add and use", go: async () => { const r = await this.addReady(o.kind, x); if (r) use(r); } }; });
  },
};
