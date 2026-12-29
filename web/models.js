// AI models on this PC: what it can run, and getting, using and removing them.
import { ask } from "./server.js";

const FIT = { fast: ["Runs fast here", "green"], good: ["Runs well here", "blue"], slow: ["Works, but slowly", "amber"], no: ["Too big for this PC", "navy"] };
const FIT_BN = { fast: "এখানে দ্রুত চলবে", good: "এখানে ভালো চলবে", slow: "চলবে, তবে ধীরে", no: "এই পিসির জন্য বড়" };
const BANGLA = { good: "Good Bangla", some: "Bangla is weaker" };
const gb = (n) => `${(n / 1e9).toFixed(1)} GB`;

export const models = {
  async lookModels() { const mods = await ask("models").catch(() => null); if (mods) this.setState({ mods }); return mods; },
  smallHeard(small) {
    const was = this.state.small;
    this.setState({ small });
    if (small.at === "ready" && !this.state.setup) this.say(`${this.modelName(small.model)} is ready. New chats use it.`);
    if (small.at !== was?.at && ["ready", "stopped", "failed"].includes(small.at)) this.lookModels();
  },
  modelName(id) { const m = this.state.mods; return [...(m?.mine || []), ...(m?.more || [])].find((x) => x.id === id)?.name || id || "The AI"; },
  async getModel(model) { const small = await this.act(() => ask("small", { model })); if (small) this.setState({ small, modAsk: "" }); return small; },
  async doModel(id, act) {
    this.setState({ modBusy: `${act} ${id}` });
    const mods = await this.act(() => ask("models", { id, do: act }));
    this.setState({ modBusy: "", ...(mods ? { mods } : {}) });
    return mods;
  },

  modelsView(on) {
    const s = this.state, m = s.mods, d = s.small || {}, going = d.at === "load" || d.at === "install", held = d.at === "stopped" || d.at === "failed", busy = s.modBusy || "";
    if (on && !m && !this.modWait) { this.modWait = true; queueMicrotask(() => this.lookModels().finally(() => setTimeout(() => { this.modWait = false; }, 3000))); }
    if (!on || !m) return { modOn: false };
    const row = (x) => ({ key: x.id, name: x.name, about: `${x.about}${BANGLA[x.bangla] ? ` ${BANGLA[x.bangla]}.` : ""}`, size: `${x.gb} GB`, by: x.maker, best: x.best, fit: x.full ? "Not enough free space" : FIT[x.fit][0], tone: x.full ? "amber" : FIT[x.fit][1], can: !x.full && !(going && d.model === x.id), wait: going, get: () => this.getModel(x.id) });
    const rank = { fast: 0, good: 1, slow: 2, no: 3 }, more = m.more.filter((x) => !((going || held) && d.model === x.id)), good = more.filter((x) => x.fit !== "no").sort((a, b) => b.best - a.best || rank[a.fit] - rank[b.fit] || (a.fit === "slow" ? a.gb - b.gb : b.gb - a.gb)), big = more.filter((x) => x.fit === "no"), all = s.modAll || good.length < 5;
    const parts = [m.memory && `${Math.round(m.memory / 1024)} GB of memory`, m.card ? `${m.card} with ${Math.round(m.cardMemory / 1024)} GB` : "no graphics card that can run an AI", m.free && `${Math.round(m.free / 1024)} GB free on the disk`].filter(Boolean).join(", ");
    return {
      modOn: true, modPc: `This PC has ${parts}.`, modHas: m.mine.length > 0,
      modMine: m.mine.map((x) => ({ key: x.id, name: x.name, about: [x.own ? "Your own" : x.maker, gb(x.size)].filter(Boolean).join(", "), on: x.usual, off: !x.usual, busy: !!busy, useLabel: busy === `use ${x.id}` ? "Starting…" : "Use", dropLabel: busy === `remove ${x.id}` ? "Removing…" : "Remove", use: async () => { if (await this.doModel(x.id, "use")) this.say(`New chats use ${x.name}.`); },
        drop: async () => { if (await this.sure(`Remove ${x.name} from this PC?`, `This frees ${gb(x.size)}. Your chats stay. ${x.own ? "Other programs that use this model through Ollama lose it too." : "You can download it again at any time."}`, "Remove") && await this.doModel(x.id, "remove")) this.say(`${x.name} is removed.`); } })),
      modLoad: going || held, modLoadName: this.modelName(d.model), modPct: d.pct || 0, modLoadText: d.at === "failed" ? d.text : held ? "Paused. What is downloaded is kept." : d.wait ? "Almost there. Getting it ready…" : d.at === "install" ? "First installing Ollama, the free program that runs the AI" : d.size ? `${gb(d.size * (d.pct || 0) / 100)} of ${gb(d.size)}. You can keep working.` : "Starting…", modLoadBad: d.at === "failed", modHeld: held, modGoing: going && !d.wait,
      modPause: () => this.act(() => ask("small", { stop: true })), modResume: () => this.getModel(d.model), modForget: () => this.act(async () => { this.setState({ small: await ask("small", { stop: true, forget: true }).then(() => null) }); }),
      modMore: (all ? good : good.slice(0, 4)).map(row), modNone: !good.length, modCut: !all, modCutGo: () => this.setState({ modAll: true }), modCutLabel: `Show ${good.length - 4} more that work here`, modBig: big.length > 0, modBigList: big.map((x) => ({ key: x.id, name: x.name, size: `${x.gb} GB` })),
      modAsk: s.modAsk || "", onModAsk: (e) => this.setState({ modAsk: e.target.value }), modAskGo: (e) => { e.preventDefault(); const t = (s.modAsk || "").trim().replace(/^ollama (run|pull) /, ""); if (t) this.getModel(t); }, modAskNo: !(s.modAsk || "").trim() || going, modPage: () => this.page("https://ollama.com/search"),
    };
  },

  /** The choice of a model in the first-time setup. */
  modelChoice(w, T, digits, bn) {
    const list = (this.state.mods?.more || []).filter((x) => x.fit !== "no" && !x.full), own = this.state.mods?.mine || [], top = list.find((x) => x.best) || list[0], now = w.mod || top?.id || "";
    const rows = [...(top ? [top] : []), ...list.filter((x) => x !== top).sort((a, b) => Number(a.fit === "slow") - Number(b.fit === "slow") || (a.fit === "slow" ? a.gb - b.gb : b.gb - a.gb))].slice(0, w.modAll ? 99 : 3);
    return { now, name: list.find((x) => x.id === now)?.name || "", own, many: !w.modAll && list.length > 3, all: () => this.setW({ modAll: true }), allLabel: T("Show all that work here", "এখানে চলে এমন সব দেখান"), title: T("Which one?", "কোনটি?"),
      rows: rows.map((x) => ({ key: x.id, name: x.name, on: x.id === now, cls: x.id === now ? "on" : "", best: x.best, bestLabel: T("Best for this PC", "এই পিসির জন্য সেরা"), about: `${digits(x.gb)} ${T("GB", "জিবি")}, ${bn ? FIT_BN[x.fit] : FIT[x.fit][0].toLowerCase()}`, go: () => this.setW({ mod: x.id }) })) };
  },
};
