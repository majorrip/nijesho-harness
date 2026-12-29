// The first start, and "Add an AI" later. Both use the same steps.
import { EXPLAIN } from "./words.js";
import { ask } from "./server.js";

export const why = (id, bn) => (EXPLAIN[id] ? (bn && EXPLAIN[id][1] || EXPLAIN[id][0]).map((t, i) => ({ h: (bn ? ["কী হবে", "কার জন্য ভালো", "মনে রাখুন"] : ["What happens", "Good for", "Keep in mind"])[i], t })) : []);

export const setup = {
  firstSetup(again) {
    this.setState({ setup: { n: 0, again, lang: this.state.settings.lang || "en", name: this.state.settings.profile?.name || "", seen: 0 } });
  },

  addAi(chat, kind) {
    this.setState({ aiMenu: false, setup: { n: 2, add: true, to: chat || "", lang: this.state.settings.lang || "en", seen: 4, ai: kind || "online" } });
    this.lookModels();
    if (!this.state.pc) ask("pc").then((pc) => this.setState({ pc }), () => {});
  },

  setW(o) { if (this.state.setup) this.setState({ setup: { ...this.state.setup, ...o } }); },

  async checkPc() {
    this.setW({ seen: 0, trouble: "" });
    const [pc] = await Promise.all([ask("pc").catch((e) => ({ error: e.message })), this.lookModels(), new Promise((r) => setTimeout(r, 500))]);
    this.setState({ pc: pc.error ? null : pc });
    this.setW({ seen: 4, ai: this.state.setup?.ai || (pc.fast ? "small" : "online") });
  },

  async lookNearby() {
    this.setW({ found: null });
    const found = await ask("ai").catch(() => []);
    const w = this.state.setup;
    if (!w) return;
    this.setW({ found, ...(found.length && !w.url ? { url: found[0].url, models: found[0].models, model: "" } : {}) });
  },

  async signIn() {
    this.setW({ svc: "router", trouble: "", signing: true });
    try { await ask("ai/login", {}); } catch (e) { this.setW({ signing: false, trouble: e.message }); }
  },

  signedIn({ ok, text }) {
    if (!this.state.setup) return;
    this.setW(ok ? { signing: false, n: 3, done: true } : { signing: false, trouble: text });
  },

  async connect() {
    const w = this.state.setup, svc = w.svc || "router";
    if (w.ai === "small") {
      this.setW({ n: 3, trouble: "", done: false });
      try { const id = this.modelChoice(w, (a) => a, String).now; this.setState({ small: await ask("small", id ? { model: id } : {}) }); } catch (e) { this.setW({ n: 2, trouble: e.message }); }
      return;
    }
    const b = w.ai === "online" ? { kind: svc, key: w.key || "", url: svc === "other" ? w.url || "" : "" } : w.ai === "office" ? { kind: "office", url: w.srv || "", key: w.code || "" } : { kind: "own", url: w.url || "", key: w.key || "", model: w.model || "" };
    this.setW({ n: 3, trouble: "", done: false });
    try {
      if (b.kind === "own" && !b.model && !(w.models || []).length) { // a typed address: let the person choose the model
        const { models } = await ask("ai/models", b);
        if (models.length > 1) return this.setW({ n: 2, models });
      }
      await ask("ai", b);
      this.setW({ done: true, key: "", code: "" });
    } catch (e) { this.setW({ n: 2, trouble: e.message }); }
  },

  async endSetup(skipped) {
    const w = this.state.setup, { usual } = this.state.ai;
    this.setState({ setup: null });
    if (w.add) {
      if (!skipped && w.to && usual) {
        await this.changeChat(w.to, { ai: usual });
        this.retryLast(w.to);
      }
      return;
    }
    const name = (w.name || "").trim(), profile = this.state.settings.profile || {};
    await this.save({ setup: true, lang: w.lang, ...(name !== (profile.name || "") ? { profile: { ...profile, name } } : {}) });
    if (!w.again) await this.newChat();
  },

  /** Claude Code beside the chat, for people with a Claude plan. Anthropic allows no sign-in for the chats themselves. */
  async usePlan() {
    const { to } = this.state.setup;
    await this.endSetup(true);
    if (to || this.state.chat) await this.goChat(to || this.state.chat);
    else await this.newChat();
    if (this.state.chat) this.openPane("code");
  },

  setupView() {
    const s = this.state, w = s.setup;
    if (!w) return { open: false };
    const bn = w.lang === "bn", T = (a, b) => (bn ? b : a), set = (o) => this.setW(o), digits = (n) => (bn ? String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]) : String(n));
    const seg = (list, now, f) => list.map(([id, label]) => ({ id, label, on: now === id, cls: now === id ? "on" : "", go: () => f(id) }));
    const pc = s.pc || {}, ai = w.ai || "online", svc = w.svc || "router", small = ai === "small", online = ai === "online", byKey = online && svc !== "router", d = s.small || {};
    const done = small ? d.at === "ready" : !!w.done, failed = small && (d.at === "failed" || d.at === "stopped"), gb = (n) => (n / 1e9).toFixed(1);
    const go = (n) => { set({ n, trouble: "" }); if (n === 1) this.checkPc(); };
    const heads = [
      [T("Welcome to Nijesho Harness", "নিজস্ব হারনেসে স্বাগতম"), T("Your own AI, on your own computer. Setting it up takes a few short steps.", "আপনার নিজের কম্পিউটারে আপনার নিজের এআই। কয়েকটি ছোট ধাপেই তৈরি হয়ে যাবে।")],
      [T("Checking this PC", "এই পিসি দেখা হচ্ছে"), T("So that Nijesho can suggest an AI that runs well on it. Nothing is sent anywhere.", "যাতে এই পিসিতে ভালো চলে এমন এআই বেছে দেওয়া যায়। কোথাও কিছু পাঠানো হয় না।")],
      [w.add ? T("Add an AI", "এআই যোগ করুন") : T("Choose your AI", "আপনার এআই বেছে নিন"), T("You can change this later in Settings.", "পরে সেটিংস থেকে বদলাতে পারবেন।")],
      small ? [done ? T("Your AI is ready", "আপনার এআই তৈরি") : d.at === "install" ? T("Installing Ollama", "Ollama ইনস্টল হচ্ছে") : T("Downloading your AI", "এআই ডাউনলোড হচ্ছে"), T("Ollama is the free program that runs the AI on this PC. This happens once. After that it works without the internet.", "Ollama একটি বিনামূল্যের প্রোগ্রাম, এটি এই পিসিতে এআই চালায়। এটি একবারই লাগে। এরপর ইন্টারনেট ছাড়াই চলবে।")]
        : [done ? T("Connected", "সংযোগ হয়েছে") : T("Testing the connection", "সংযোগ পরীক্ষা হচ্ছে"), T("Nijesho sends one short test question.", "নিজস্ব একটি ছোট প্রশ্ন পাঠিয়ে দেখে।")],
      [T("Want help with your files? (optional)", "ফাইলের কাজেও সাহায্য চান? (ঐচ্ছিক)"), T("You can start chatting without this. If you choose a folder, Nijesho sees only that one and asks before it changes a file.", "এটি ছাড়াও কথা শুরু করতে পারেন। ফোল্ডার বেছে দিলে নিজস্ব শুধু সেটিই দেখবে, আর ফাইল বদলানোর আগে জিজ্ঞেস করবে।")],
    ][w.n];
    const size = d.size ? `${digits(gb(d.size * (d.pct || 0) / 100))} / ${digits(gb(d.size))} GB` : "";
    const checks = [[T("Memory", "মেমোরি"), pc.memory ? digits(`${Math.round(pc.memory / 1024)} GB`) : T("Unknown", "জানা যায়নি")], [T("Graphics card", "গ্রাফিক্স কার্ড"), pc.card ? `${pc.card}${pc.cardMemory ? digits(`, ${Math.round(pc.cardMemory / 1024)} GB`) : ""}` : T("None that can run an AI", "এআই চালানোর মতো নেই")], [T("Free space", "খালি জায়গা"), pc.free ? digits(`${Math.round(pc.free / 1024)} GB`) : T("Unknown", "জানা যায়নি")]];
    const verdict = pc.fast ? T("This PC can run a small AI by itself, without the internet.", "এই পিসি ইন্টারনেট ছাড়াই নিজে একটি ছোট এআই চালাতে পারবে।") : T("A small AI would be slow here, and a job with files could take many minutes. An online AI service is much faster.", "এখানে ছোট এআই ধীরে চলবে, ফাইলের একটি কাজে অনেক মিনিট লাগতে পারে। অনলাইন এআই সেবা অনেক দ্রুত।");
    const mod = this.modelChoice(w, T, digits, bn), smallNote = pc.small === "full" ? T("There is not enough free space on this PC", "এই পিসিতে যথেষ্ট খালি জায়গা নেই") : (pc.fast === false ? T("Works on this PC, but slowly. ", "চলবে, তবে ধীরে। ") : "") + T("Private and free. You download it once", "ব্যক্তিগত ও বিনামূল্যে। একবার ডাউনলোড করলেই হয়");
    const ais = [
      ["small", T("Small AI on this PC", "এই পিসিতে ছোট এআই"), smallNote, "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4", "", !!pc.fast],
      ["online", T("Online AI service", "অনলাইন এআই সেবা"), T("Works on any PC with internet. Sign in once, some models are free", "ইন্টারনেট থাকলে যেকোনো পিসিতে চলে। একবার সাইন ইন করলেই হয়, কিছু মডেল বিনামূল্যে"), "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18", "green", pc.fast === false],
      ["own", T("I already run an AI", "আমার নিজের এআই চলছে"), T("Ollama, LM Studio or similar", "Ollama, LM Studio বা এ ধরনের কিছু"), "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4", "blue"],
      ["office", T("My office server", "আমার অফিসের সার্ভার"), T("Stronger answers. Your office gives you the address", "আরও ভালো উত্তর। ঠিকানা অফিস থেকে পাবেন"), "M4 5h16v5H4zM4 14h16v5H4zM8 7.500h.01M8 16.500h.01", "navy"],
    ].map(([id, name, about, d2, tone, best], i) => ({ id, name, about, d: d2, tone, best: best && !w.add, bestLabel: T("Recommended", "এটিই ভালো হবে"), on: ai === id, cls: ai === id ? "on" : "", up: i ? "up" : "", why: why(id === "office" ? "large" : id, bn), svc: id === "online" && online, mod: id === "small" && small && mod.rows.length > 0, addr: id === "own" && ai === "own", srv: id === "office" && ai === "office", go: () => { set({ ai: id, trouble: "" }); if (id === "own" && !w.found) this.lookNearby(); } }));
    const notes = { claude: T("Chats need a paid key, because Anthropic allows no sign-in in other apps. If you have a Claude plan, press Open Claude Code above.", "চ্যাটের জন্য টাকা দিয়ে কেনা কী লাগে, কারণ Anthropic অন্য অ্যাপে সাইন ইন করতে দেয় না। Claude প্ল্যান থাকলে উপরের Claude Code খুলুন বোতামটি চাপুন।"), chatgpt: T("OpenAI needs a paid key.", "OpenAI-এর জন্য টাকা দিয়ে কেনা কী লাগে।"), google: T("Has a free key with a daily limit.", "বিনামূল্যের কী আছে, তবে দৈনিক সীমা আছে।"), other: T("Any service with an OpenAI-style address works.", "OpenAI ধরনের ঠিকানা আছে এমন যেকোনো সেবা চলবে।") };
    const wait = w.n === 1 && w.seen < 4 || w.n === 2 && (small ? pc.small === "full" : ai === "own" ? !(w.url || "").trim() : ai === "office" ? !(w.srv || "").trim() : byKey ? !(w.key || "").trim() || svc === "other" && !(w.url || "").trim() : true) || w.n === 3 && !done;
    const models = (w.models || []).filter((m) => !/embed/i.test(m.id)).slice(0, 12);
    return {
      open: true, title: heads[0], about: heads[1], where: w.add ? "" : T(`Step ${w.n + 1} of 5`, `ধাপ ${digits(w.n + 1)} / ৫`), s0: w.n === 0, s1: w.n === 1, s2: w.n === 2, s3: w.n === 3, s4: w.n === 4, trouble: w.trouble || "",
      canClose: w.n !== 4, close: () => this.endSetup(true), closeLabel: w.n === 3 && small && !done ? T("Go on in the background", "পেছনে চলতে থাকুক") : w.add || w.again ? T("Cancel", "বাতিল") : T("Set up later", "পরে করব"),
      langs: seg([["en", "English"], ["bn", "বাংলা"]], w.lang, (lang) => set({ lang })), nameLabel: T("What should Nijesho call you?", "নিজস্ব আপনাকে কী নামে ডাকবে?"), name: w.name, onName: (e) => set({ name: e.target.value }),
      checks: checks.map(([name, v]) => ({ name, v: w.seen >= 4 ? v : "", cls: w.seen >= 4 ? "done" : "now" })), checked: w.seen >= 4, verdict,
      ais, mod, svcLabel: T("Which service?", "কোন সেবা?"), logins: [{ id: "router", name: "OpenRouter", why: why("router", bn), about: T("Sign in with your Google account or email. Some AI models are free, up to a daily limit", "গুগল অ্যাকাউন্ট বা ইমেইল দিয়ে সাইন ইন। কিছু এআই মডেল বিনামূল্যে, দৈনিক সীমা পর্যন্ত"), cls: svc === "router" ? "on" : "", can: true, busy: false, label: w.signing ? T("Open the browser again", "আবার ব্রাউজার খুলুন") : T("Sign in", "সাইন ইন"), tag: w.signing ? T("Waiting for your browser", "ব্রাউজারের অপেক্ষায়") : "", go: () => this.signIn() },
        { id: "plan", name: T("Your Claude plan", "আপনার Claude প্ল্যান"), why: why("plan", bn), about: T("No key needed. Opens Claude Code, Anthropic's own program, beside the chat. You sign in there in your browser", "কী লাগে না। চ্যাটের পাশে Anthropic-এর নিজের প্রোগ্রাম Claude Code খোলে। সেখানে ব্রাউজার দিয়ে সাইন ইন করবেন"), cls: "", can: true, busy: false, label: T("Open Claude Code", "Claude Code খুলুন"), tag: "", go: () => this.usePlan() }],
      keyOpen: byKey, keyTitle: T("Use a key instead", "এর বদলে কী ব্যবহার করুন"), svcs: seg([["claude", "Claude"], ["chatgpt", "ChatGPT"], ["google", "Google AI"], ["other", T("Another one", "অন্যটি")]], svc, (x) => set({ svc: x, key: "", trouble: "" })).map((m) => ({ ...m, why: why(m.id, bn) })), byKey, svcNote: notes[svc] || "", other: svc === "other",
      keyLabel: T("Your key", "আপনার কী"), keyLabel2: T("Key, if it needs one", "কী, যদি লাগে"), keyNote: T("A key is like a password for the service. It stays on this PC, locked to your Windows account.", "কী হলো সেবাটির পাসওয়ার্ডের মতো। এটি এই পিসিতেই থাকে, আপনার উইন্ডোজ অ্যাকাউন্টে তালাবদ্ধ।"), key: w.key || "", onKey: (e) => set({ key: e.target.value }), canGet: svc !== "other", getLabel: T("Open the page where you get a key", "কী পাওয়ার পাতাটি খুলুন"), getKey: () => this.page(`key:${svc}`),
      warn: (svc === "google" ? T("With a free key, Google may read what you send and use it to improve its products. Do not use it for private files. ", "বিনামূল্যের কী ব্যবহার করলে আপনার পাঠানো লেখা গুগল পড়তে ও নিজেদের পণ্যের উন্নতিতে ব্যবহার করতে পারে। ব্যক্তিগত ফাইলে ব্যবহার করবেন না। ") : T("Your questions and the parts of files that Nijesho reads go to this service. ", "আপনার প্রশ্ন ও ফাইলের যে অংশ নিজস্ব পড়ে, তা এই সেবায় যায়। ")) + (this.on("guard") ? T("The private data guard replaces the phone and account numbers it recognises first.", "গোপন তথ্যের পাহারা যে ফোন ও অ্যাকাউন্ট নম্বর চিনতে পারে, সেগুলো আগে বদলে দেয়।") : ""),
      foundText: w.found === null ? T("Looking for an AI program on this PC…", "এই পিসিতে এআই প্রোগ্রাম খোঁজা হচ্ছে…") : w.found && !w.found.length ? T("No running AI program was found. Start yours, or type its address.", "চালু কোনো এআই প্রোগ্রাম পাওয়া যায়নি। চালু করুন, অথবা ঠিকানা লিখুন।") : "", found: (w.found || []).map((f) => ({ name: f.name, about: T(`Running on this PC, ${f.models.length} models`, `এই পিসিতে চলছে, ${digits(f.models.length)}টি মডেল`), on: w.url === f.url, cls: w.url === f.url ? "on" : "", go: () => set({ url: f.url, models: f.models, model: "" }) })),
      urlLabel: svc === "other" && online ? T("Address of the service", "সেবাটির ঠিকানা") : T("Address of your AI", "আপনার এআইয়ের ঠিকানা"), url: w.url || "", onUrl: (e) => set({ url: e.target.value, models: [], model: "" }), hasModels: models.length > 1, modelLabel: T("Which model?", "কোন মডেল?"), models: models.map((m, i) => { const on = w.model ? w.model === m.id : i === 0; return { label: m.name || m.id, on, cls: on ? "on" : "", go: () => set({ model: m.id }) }; }),
      srvLabel: T("Address of the server", "সার্ভারের ঠিকানা"), srvNote: T("Ask the person who looks after your office network.", "অফিসের নেটওয়ার্ক যিনি দেখেন, তাঁর কাছ থেকে নিন।"), srv: w.srv || "", onSrv: (e) => set({ srv: e.target.value }), codeLabel: T("Access code, if you were given one", "প্রবেশের কোড, যদি দেওয়া হয়ে থাকে"), codeNote: T("It stays on this PC.", "এটি এই পিসিতেই থাকে।"), code: w.code || "", onCode: (e) => set({ code: e.target.value }),
      pct: small ? d.pct || 0 : done ? 100 : 35, size: small ? failed ? d.text || T("Stopped. What is downloaded is kept.", "থামানো হয়েছে। যতটুকু ডাউনলোড হয়েছে তা থাকবে।") : done ? T("The AI answered.", "এআই উত্তর দিয়েছে।") : d.wait ? T("Almost there. Getting it ready…", "প্রায় শেষ। তৈরি করা হচ্ছে…") : size : done ? T("The AI answered.", "এআই উত্তর দিয়েছে।") : T("Waiting for the answer", "উত্তরের অপেক্ষায়"),
      loading: small && !done, pause: async () => { if (failed) this.setState({ small: await ask("small", {}) }); else { await ask("small", { stop: true });  } }, pauseLabel: failed ? T("Continue", "চালিয়ে যান") : T("Pause", "থামান"),
      folderCls: w.folder ? "on" : "", folderName: w.folder || T("Choose a folder", "ফোল্ডার বেছে নিন"), folderNote: w.folder ? T("Nijesho can open this folder", "নিজস্ব এই ফোল্ডার খুলতে পারবে") : T("Or do it later with the + button in any chat", "অথবা পরে যেকোনো চ্যাটে + বোতাম দিয়ে করুন"), pickFolder: async () => { const f = await this.act(() => ask("folder", {})); if (f?.folder) set({ folder: f.folder }); },
      canBack: w.n > (w.add ? 2 : 0) && !(w.n === 3 && !small && !done), back: () => go(w.n === 4 ? 2 : w.n - 1), backLabel: T("Back", "পেছনে"), wait,
      next: () => (w.n === 4 || w.add && w.n === 3 ? this.endSetup() : w.n === 2 ? this.connect() : go(w.n + 1)),
      nextLabel: w.add && w.n === 3 ? T("Use this AI", "এই এআই ব্যবহার করুন") : w.n === 4 ? w.folder ? T("Start using Nijesho", "নিজস্ব ব্যবহার শুরু করুন") : T("Skip and start", "বাদ দিয়ে শুরু করুন") : w.n === 2 ? small ? T("Download it", "ডাউনলোড করুন") : T("Connect", "যুক্ত করুন") : T("Next", "পরের ধাপ"),
    };
  },
};
