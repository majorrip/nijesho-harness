// Settings, Updates: what is new, the download, and going back to the version before.
import { ask } from "./server.js";

const TEXT = { "": "", look: "Looking for a new version…", go: "Closing to update. Nijesho opens again by itself in about a minute." };
const mb = (n) => `${Math.max(1, Math.round(n / 1e6))} MB`;

export const updates = {
  updateHeard(up) {
    const was = this.state.up || {};
    this.setState({ up });
    if (up.at === "ready" && was.at !== "ready" && !(this.state.view === "settings" && this.state.setTab === "updates")) this.tellUpdate(up);
  },
  tellUpdate(up) { this.tell({ label: "See what is new", title: `Version ${up.to}`, text: "is ready to install", go: () => this.go("settings", { setTab: "updates" }) }); },
  /** After the app opened: say that an update was put in. */
  updateLoaded(up) {
    if (up.from) this.say(`Nijesho Harness is now version ${up.version}. Your chats, files, skills and agents are as they were.`);
    else if (up.at === "ready") this.tellUpdate(up);
  },
  async doUpdate(does) { const up = await this.act(() => ask("update", { does })); if (up) this.setState({ up }); return up; },
  updateView() {
    const s = this.state, up = s.up || {}, at = up.at || "", yours = `You have version ${up.version || ""}.`, auto = s.settings.updateAuto !== false;
    const line = { found: `Version ${up.to} is available, ${mb(up.size)}. ${yours}`, load: `Downloading version ${up.to}, ${up.pct || 0} of 100. You can keep working.`, ready: `Version ${up.to} is ready to install. ${yours}` }[at]
      || TEXT[at] || `${yours}${up.new ? " It is the newest one." : up.checked ? ` Last checked ${new Date(up.checked).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.` : ""}`;
    const close = async (title, text, yes, does) => { if (await this.sure(title, text, yes)) await this.doUpdate(does); };
    return {
      setUpd: s.setTab === "updates", upLine: line, upIdle: !at && !!up.place, upFound: at === "found", upReady: at === "ready", upLoad: at === "load", upPct: up.pct || 0,
      upCheck: () => this.doUpdate("look"), upGet: () => this.doUpdate("get"), upDrop: () => this.doUpdate("drop"),
      upRestart: () => close(`Restart and update to version ${up.to}?`, "Nijesho closes, puts the new version in, and opens again by itself. Save what you are writing first. Your chats, files, skills and agents stay as they are.", "Restart and update", "install"),
      upNews: ["found", "load", "ready"].includes(at) && !!up.news?.length, upNewsTitle: `New in version ${up.to}`, upNewsList: (up.news || []).map((text) => ({ key: text, text })),
      upCopy: up.installed === false && !!s.windows, upPlace: !!up.place, upNoPlace: !up.place,
      upBack: !at && !!up.before, upBackLine: `Go back to version ${up.before}. Your chats and files stay.`, upUndo: () => close(`Go back to version ${up.before}?`, "Nijesho closes and opens again by itself with the version before. Your chats and files stay.", "Go back", "back"),
      upAuto: auto ? "on" : "", upAutoOn: auto, upAutoGo: () => this.save({ updateAuto: !auto }),
      upFile: () => this.chooseFiles(async ([f]) => { if (!f) return; const up = await this.act(() => ask("update/file", f)); if (up) this.setState({ up }); }, ".nijesho"), upBusy: ["load", "look", "go"].includes(at),
    };
  },
};
