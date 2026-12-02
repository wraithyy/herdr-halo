// Tidy up (dialog, mod.open:halo-tidy): what Herdr has piled up, with a preview. Three
// kinds, each row a checkbox:
// - merged worktrees nobody has open (checked): `git worktree remove`, no --force, so a
//   worktree with changes stays;
// - quiet spaces (checked): not shown, nothing working or waiting, no dev server, nothing
//   changed for 4 hours: closed;
// - idle agents (unchecked: closing ends the session, `claude --resume` brings it back):
//   idle for 4 hours, not focused: their tab is closed.
// Enter tidies the checked ones, Esc cancels. Data comes from halo's shared state.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, agents, run, exec, theme, props, closeOverlay, shared } from "herdr";

// The accent from halo's picker (a hover preview first, then the kept one) over the
// layout's. Mods can't share imports across folders, so each halo mod has this copy.
const withAccent = (t) => {
  const a = shared("halo.accentPreview") || shared("halo.prefs")?.accent;
  return /^#[0-9a-f]{6}$/i.test(a ?? "") ? { ...t, accent: a, selected: `${a}1c` } : t;
};

const MONO = "JetBrainsMono Nerd Font Mono";
const QUIET_MS = 4 * 3600 * 1000;

const ago = (ms) => {
  const h = Math.floor(ms / 3600000);
  return h >= 48 ? `${Math.floor(h / 24)}d` : `${h}h`;
};

// Every candidate: { key, kind, label, detail, checked, run }.
function candidates() {
  const git = shared("halo.git") ?? {};
  const servers = shared("halo.servers")?.bySpace ?? {};
  const list = agents();
  const now = Date.now();
  const lastChange = (s) => Math.max(0, ...(s.tabs ?? []).map((tab) => tab.changed_at ?? 0));
  const out = [];

  const open = new Set(Object.values(git.bySpace ?? {}).map((g) => g.top).filter(Boolean));
  for (const [main, wts] of Object.entries(git.worktrees ?? {})) {
    for (const w of wts) {
      if (!w.done || open.has(w.path)) continue;
      out.push({ key: `wt:${w.path}`, kind: "Merged worktrees", label: w.branch, detail: main.split("/").pop(), checked: true,
        run: () => exec("git", ["-C", main, "worktree", "remove", w.path], { timeout: 30000 }) });
    }
  }

  for (const s of spaces()) {
    const mine = list.filter((a) => a.space === s.id);
    const busy = mine.some((a) => a.status === "working" || a.status === "blocked" || a.focused);
    const changed = lastChange(s);
    if (s.active || busy || (servers[s.id] ?? []).length || !changed || now - changed < QUIET_MS) continue;
    out.push({ key: `sp:${s.id}`, kind: "Quiet spaces", label: s.name, detail: `${mine.length} agents · ${ago(now - changed)}`, checked: true,
      run: () => run("space.close", { id: s.id, confirmed: true }) });
  }

  const tabOf = new Map(spaces().flatMap((s) => s.tabs ?? []).map((tab) => [tab.id, tab]));
  const closing = new Set(out.filter((c) => c.key.startsWith("sp:")).map((c) => c.key.slice(3)));
  for (const a of list) {
    const changed = tabOf.get(a.tab)?.changed_at;
    if (a.status !== "idle" || a.focused || closing.has(a.space) || !changed || now - changed < QUIET_MS) continue;
    out.push({ key: `ag:${a.address}`, kind: "Idle agents", label: a.title || a.tab_name || a.address,
      detail: `${a.space_name} · ${ago(now - changed)}`, checked: false,
      run: () => run("tab.close", { id: a.tab }) });
  }
  return out;
}

export default class HaloTidy extends View {
  init(_props, cx) {
    this.items = candidates();
    this.checked = new Set(this.items.filter((c) => c.checked).map((c) => c.key));
    this.busy = false;
    this.errors = [];
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  close() { closeOverlay(props().overlay); }

  // Worktree removals are awaited before the dialog closes: a closed overlay would drop them.
  tidy(cx) {
    const picked = this.items.filter((c) => this.checked.has(c.key));
    if (!picked.length || this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const results = await Promise.all(picked.map(async (c) => ({ c, r: await Promise.resolve(c.run()).catch(() => null) })));
      this.errors = results.filter(({ r }) => r && typeof r === "object" && "code" in r && r.code !== 0)
        .map(({ c, r }) => `${c.label}: ${(r.stderr || "failed").trim().split("\n")[0]}`);
      this.busy = false;
      if (!this.errors.length) return this.close();
      this.items = candidates();
      cx.notify();
    });
  }

  render(cx) {
    const t = withAccent(theme());
    const kinds = [...new Set(this.items.map((c) => c.kind))];
    const count = this.items.filter((c) => this.checked.has(c.key)).length;
    const box = (on) => div().size(14).flex_none().rounded(4).border(1).border_color(on ? t.accent : t.input)
      .when(on, (el) => el.bg(t.accent).flex().items_center().justify_center()
        .child(svg("mods/workspace-chrome/check.svg").size(10).text_color(t.background)));
    const row = (c) => h_flex().id(`tidy-${c.key}`).h(28).px(8).gap(10).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.checked.has(c.key) ? this.checked.delete(c.key) : this.checked.add(c.key); cx.notify(); })
      .child(box(this.checked.has(c.key)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(this.checked.has(c.key) ? t.foreground : t.muted).child(c.label))
      .child(div().flex_none().font_family(MONO).text_size(10).text_color(t.dim).child(c.detail));

    return v_flex().id("halo-tidy").track_focus(this.handle).size_full().p(18).gap(14).bg(t.popover)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return this.close();
        if (e.key !== "enter") return;
        cx.stop_propagation();
        this.tidy(cx);
      })
      .child(v_flex().gap(3)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Tidy up"))
        .child(div().text_size(11.5).text_color(t.dim)
          .child("Nothing that works, waits on you or runs a server is listed. Worktrees with changes stay.")))
      .when(this.items.length === 0, (el) => el.child(v_flex().flex_1().items_center().justify_center()
        .child(div().text_size(13).text_color(t.muted).child("All tidy."))))
      .when(this.items.length > 0, (el) => el.child(v_flex().id("tidy-list").flex_1().min_h(0).gap(12).overflow_y_scrollbar()
        .children(kinds.map((k) => v_flex().gap(1)
          .child(div().h(20).text_size(11.5).font_medium().text_color(t.muted).child(k))
          .children(this.items.filter((c) => c.kind === k).map(row))))))
      .children(this.errors.map((e) => div().text_size(11.5).text_color(t.blocked).child(e)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().font_family(MONO).text_size(10).text_color(t.dim).child("click to toggle · enter tidies · esc"))
        .child(div().id("tidy-go").h(28).px(12).rounded(6).flex().items_center()
          .when(count > 0 && !this.busy, (el) => el.cursor_pointer().bg(t.hover).border(1).border_color(t.input)
            .hover((s) => s.bg(t.selected)).on_click((_e, cx) => this.tidy(cx)))
          .text_size(11.5).text_color(count > 0 ? t.foreground : t.dim)
          .child(this.busy ? "Tidying…" : count ? `Tidy ${count}` : "Nothing picked")));
  }
}
