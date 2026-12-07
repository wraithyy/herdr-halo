// New space picker (popup, mod.open:halo-space): waypoints (if the waypoint mod keeps
// any) and git repos under the usual code folders and the worktrees folder,
// fuzzy-filtered. A typed path (~/, /, C:\) completes like a shell: its folder's
// subfolders are listed and filtered by the name typed so far, Tab completes the selected
// one (and lists inside it). Tab on a repo or waypoint jumps into its path the same way.
// Enter opens the folder as a new space. Replaces the system folder dialog.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, readTextFile, run, theme, props, closeOverlay, appHome, home, settings, window, shared } from "herdr";
import { merge, parseWaypoints, typedPath, score, splitPath, dirRows, tilde } from "./rank.js";

// The accent from halo's picker (a hover preview first, then the kept one) over the
// layout's. Mods can't share imports across folders, so each halo mod has this copy.
const withAccent = (t) => {
  const a = shared("halo.accentPreview") || shared("halo.prefs")?.accent;
  return /^#[0-9a-f]{6}$/i.test(a ?? "") ? { ...t, accent: a, selected: `${a}1c` } : t;
};

const MONO = "JetBrainsMono Nerd Font Mono";
const SHOWN = 12;
const SCAN_DEPTH = "4";

const CODE_DIRS = ["Development", "Projects", "projects", "code", "src", "dev", "repos", "work", "source/repos"];
const isWindows = () => window()?.platform === "windows";

async function repos(roots) {
  if (isWindows()) {
    // Same depth as find's -maxdepth; -Filter matches .git folders and worktrees' .git files.
    const literal = roots.map((p) => `'${p.replace(/'/g, "''")}'`).join(",");
    const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command",
      `Get-ChildItem -LiteralPath ${literal} -Force -Recurse -Depth ${Number(SCAN_DEPTH) - 1} -Filter .git -ErrorAction SilentlyContinue | ForEach-Object { Split-Path -Parent $_.FullName }`],
    { timeout: 10000 }).catch(() => null);
    return [...new Set((r?.stdout ?? "").replace(/\r/g, "").split("\n").filter(Boolean).map((p) => p.replace(/\\/g, "/")))].sort();
  }
  const ls = await exec("ls", ["-d", ...roots], { timeout: 3000 }).catch(() => null);
  const existing = (ls?.stdout ?? "").split("\n").filter(Boolean);
  if (!existing.length) return [];
  const r = await exec("find", [...existing, "-maxdepth", SCAN_DEPTH, "-name", ".git", "-prune"], { timeout: 5000 }).catch(() => null);
  return (r?.stdout ?? "").split("\n").filter(Boolean).map((p) => p.replace(/\/\.git$/, "")).sort();
}

// A folder's subfolders and which of them are git repos (one level down, cheap).
async function listDir(dir) {
  if (isWindows()) {
    const lit = `'${dir.replace(/'/g, "''")}'`;
    const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command",
      `Get-ChildItem -LiteralPath ${lit} -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.Name + $(if (Test-Path (Join-Path $_.FullName '.git')) { '\t1' } else { '' }) }`],
    { timeout: 5000 }).catch(() => null);
    const lines = (r?.stdout ?? "").replace(/\r/g, "").split("\n").filter(Boolean);
    return { names: lines.map((l) => l.split("\t")[0]), repos: new Set(lines.filter((l) => l.endsWith("\t1")).map((l) => l.split("\t")[0])) };
  }
  const [ls, git] = await Promise.all([
    exec("ls", ["-1Ap", dir], { timeout: 3000 }).catch(() => null),
    exec("find", [dir, "-mindepth", "2", "-maxdepth", "2", "-name", ".git"], { timeout: 3000 }).catch(() => null),
  ]);
  const names = (ls?.stdout ?? "").split("\n").filter((l) => l.endsWith("/")).map((l) => l.slice(0, -1));
  const repos = new Set((git?.stdout ?? "").split("\n").filter(Boolean).map((p) => p.replace(/\/\.git$/, "").split("/").pop()));
  return { names, repos };
}

export default class HaloSpace extends View {
  init(_props, cx) {
    // Forward slashes on Windows too, so repo paths and "~" labels compare as on macOS.
    this.home = home().replace(/\\/g, "/");
    this.items = [];
    this.at = 0;
    this.status = "scanning…";
    this.dirs = new Map(); // folder -> { names, repos } | "loading"
    this.input = InputState.new({ placeholder: "Search repos and waypoints, or type a path (~/ or /)" });
    this.input.on("change", (_e, cx) => { this.at = 0; this.ensureDir(cx); cx.notify(); });
    this.input.on("submit", () => this.open(this.rows()[this.at]));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
    // Tab must complete, not move focus: the text field would take the key first, so it is
    // bound as an action in this dialog's key context (and in the field inside it).
    cx.bind_keys([
      { keystroke: "tab", action: "halo-space-complete", context: "HaloSpace" },
      { keystroke: "tab", action: "halo-space-complete", context: "HaloSpace > Input" },
    ]);
    cx.spawn(async (cx) => {
      const [wpText, found] = await Promise.all([
        readTextFile(`${appHome()}/data/waypoint/waypoints.tsv`).catch(() => null),
        repos([
          ...CODE_DIRS.map((d) => `${this.home}/${d}`),
          String(settings()?.worktrees?.directory ?? "~/.herdr/worktrees").replace(/^~(?=\/|$)/, this.home),
        ]),
      ]);
      this.items = merge(parseWaypoints(wpText), found, this.home);
      this.status = this.items.length ? "" : "No waypoints or repos found; type a path";
      cx.notify();
    });
  }

  // The folder a typed path completes in, listed once and kept.
  ensureDir(cx) {
    const typed = typedPath(this.input.value().trim(), this.home);
    if (!typed) return;
    const { dir } = splitPath(typed);
    if (this.dirs.has(dir)) return;
    this.dirs.set(dir, "loading");
    cx.spawn(async (cx) => { this.dirs.set(dir, await listDir(dir)); cx.notify(); });
  }

  rows() {
    const q = this.input.value().trim();
    const typed = typedPath(q, this.home);
    if (!typed) {
      return q
        ? this.items.map((it, i) => ({ it, i, s: score(it, q) })).filter((x) => x.s !== null)
          .sort((a, b) => a.s - b.s || a.i - b.i).map((x) => x.it)
        : this.items;
    }
    const { dir, frag } = splitPath(typed);
    const listing = this.dirs.get(dir);
    const subs = listing && listing !== "loading" ? dirRows(listing.names, listing.repos, dir, frag, this.home) : [];
    // "~/Development/" opens that folder first; "~/Dev" offers what it completes to.
    const self = { kind: "path", name: frag || dir.replace(/\/$/, "").split("/").pop() || dir, path: typed.replace(/(.)\/$/, "$1"), label: tilde(typed.replace(/(.)\/$/, "$1"), this.home) };
    return !frag ? [self, ...subs] : subs.length ? subs : [self];
  }

  // Tab: the selected folder becomes the typed path, ending in "/", so its subfolders list.
  complete(cx) {
    const it = this.rows()[this.at];
    if (!it || it.kind === "path") return;
    const next = `${tilde(it.path, this.home)}/`;
    this.input.set_value(next);
    this.input.set_selected_range({ start: next.length, end: next.length });
    // A click on a row took the keyboard; give it back so typing narrows the new folder.
    this.input.focus();
    this.at = 0;
    this.ensureDir(cx);
  }

  close() { closeOverlay(props().overlay); }

  open(item) {
    if (!item) return;
    this.close();
    // A waypoint keeps its saved name; other folders get Herdr's automatic name.
    run("space.new", { folder: item.path, ...(item.kind === "waypoint" ? { name: item.name } : {}) });
  }

  render() {
    const t = withAccent(theme());
    const rows = this.rows();
    const start = Math.max(0, Math.min(this.at - SHOWN + 1, rows.length - SHOWN));
    const shown = rows.slice(start, start + SHOWN);
    const ICON = { waypoint: ["mods/halo/icons/waypoint.svg", t.accent], repo: ["mods/workspace-chrome/git-branch.svg", t.muted],
      dir: ["mods/workspace-chrome/folder.svg", t.dim], path: ["mods/workspace-chrome/folder.svg", t.accent] };
    // A plain folder is for browsing: a click goes into it, a double-click opens it. A repo
    // or waypoint is a destination: a click opens it. The › on every row goes into it.
    const row = (it, i) => {
      const at = start + i;
      const sel = at === this.at;
      const [icon, color] = ICON[it.kind];
      const into = (cx) => { this.at = at; this.complete(cx); cx.notify(); };
      const main = h_flex().id(`sp-${at}`).flex_1().min_w(0).h(32).pl(10).gap(10).items_center().cursor_pointer()
        .on_mouse_down("left", (e, cx) => {
          if (it.kind === "dir" && e.click_count === 2) return this.open(it);
          if (it.kind === "dir") into(cx);
        })
        .on_click(() => { if (it.kind !== "dir") this.open(it); })
        .child(svg(icon).size(13).flex_none().text_color(color))
        .child(div().flex_none().text_size(13).font_medium().text_color(sel ? t.foreground : t.muted).child(it.name))
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(10).text_color(t.dim).child(it.label));
      const go = it.kind === "path" ? div().w(28) : div().id(`go-${at}`).size(28).flex_none().rounded(6).flex().items_center()
        .justify_center().cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(`Go into ${it.label}/ (tab)`).on_click((_e, cx) => into(cx))
        .child(svg("mods/workspace-chrome/chevron-right.svg").size(11));
      return h_flex().h(32).pr(2).gap(2).items_center().rounded(6)
        .when(sel, (el) => el.bg(t.selected))
        .hover((s) => s.bg(sel ? t.selected : t.hover))
        .child(main).child(go);
    };
    return v_flex().id("halo-space").track_focus(this.handle).key_context("HaloSpace").w_full().min_h(0).p(16).gap(10).bg(t.popover)
      .on_action("halo-space-complete", (_e, cx) => { this.complete(cx); cx.notify(); })
      .on_key_down((e, cx) => {
        const k = e.key;
        const ctrl = e.modifiers.control;
        if (k === "escape") return this.close();
        if (k === "tab" && !e.modifiers.shift) this.complete(cx);
        else if (k === "down" || (ctrl && k === "n")) this.at = Math.min(this.at + 1, rows.length - 1);
        else if (k === "up" || (ctrl && k === "p")) this.at = Math.max(this.at - 1, 0);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("New space"))
        .child(div().flex_1())
        .child(div().font_family(MONO).text_size(10).text_color(t.dim).child("tab completes · ↑↓ · enter opens · esc")))
      .child(h_flex().h(36).flex_none().px(10).items_center().rounded(8).border(1).border_color(t.accent).bg(t.background)
        .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
      .child(v_flex().min_h(0).gap(2)
        .children(shown.length ? shown.map(row) : [div().px(10).py(8).text_size(12).text_color(t.dim).child(this.status || "No match")]))
      .child(div().font_family(MONO).text_size(10).text_color(t.dim)
        .child(rows[this.at]?.kind === "path" ? `enter opens ${rows[this.at].label}` : rows[this.at] ? `tab goes into ${tilde(rows[this.at].path, this.home)}/` : ""));
  }
}
