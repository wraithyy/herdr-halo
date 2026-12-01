// Pane header for the halo layout: a HUD strip per pane, led by the agent's halo ring (arc
// = context, satellite while it works). Working adds a slow scanner beam, what it does and
// a clock; blocked an amber sweep and the question; idle your move and the cache. Plain
// terminals get a quiet name/folder line. Motion is native (.loop); the timer feeds the clock.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, terminals, spaces, run, theme, props, shared } from "herdr";

// The accent from halo's picker (a hover preview first, then the kept one) over the
// layout's. Mods can't share imports across folders, so each halo mod has this copy.
const withAccent = (t) => {
  const a = shared("halo.accentPreview") || shared("halo.prefs")?.accent;
  return /^#[0-9a-f]{6}$/i.test(a ?? "") ? { ...t, accent: a, selected: `${a}1c` } : t;
};

const MONO = "JetBrainsMono Nerd Font Mono";
const BEAM = 160;
const BEAM_ALPHA = ["03", "06", "0b", "11", "18", "1e", "18", "11", "0b", "06", "03"];

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").trim();
const folder = (cwd) => (cwd ?? "").replace(/^\/Users\/[^/]+/, "~");

function label(term, key) {
  try { return term?.labels?.[key] ? JSON.parse(term.labels[key]) : null; } catch { return null; }
}

function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export default class HaloPane extends View {
  init(_props, cx) {
    this.width = 600;
    // A clock for the elapsed time, ticking only while the agent works (one redraw a
    // second); otherwise TTL is in minutes and a slow refresh is enough.
    this.tick = 0;
    cx.timer.every(1000, (cx) => {
      const st = this.me()?.status;
      this.tick += 1;
      if (st === "working" || (st && this.tick % 15 === 0)) cx.notify();
    });
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div().id(id).p(3).rounded(4).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); run(command, args); })
      .child(svg(icon.startsWith("mods/") ? icon : `mods/pane/${icon}.svg`).size(13));
  }

  // openr reads the focused terminal, so focus this pane first.
  openr(t, p) {
    return div().id(`ph-o-${p.pane}`).p(3).rounded(4).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Open a file or link from this pane (openr)")
      .on_click((_e, cx) => { cx.stop_propagation(); run("pane.focus", { pane: p.pane }); run("mod.open", { name: "openr" }); })
      .child(svg("mods/halo/icons/openr.svg").size(13));
  }

  buttons(t, p) {
    return [
      ...(shared("halo.hasOpenr") ? [this.openr(t, p)] : []),
      this.button(t, `ph-r-${p.pane}`, "split-right", "pane.split", { direction: "right", pane: p.pane }),
      this.button(t, `ph-d-${p.pane}`, "split-down", "pane.split", { direction: "down", pane: p.pane }),
      this.button(t, `ph-z-${p.pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane: p.pane }),
      this.button(t, `ph-x-${p.pane}`, "close", "pane.close", { pane: p.pane }),
    ];
  }

  // Stepped alpha slices read as a soft beam (bg takes only flat colours); .loop on
  // "left" sweeps it there and back across the strip, like a scanner.
  beam(t) {
    const slice = BEAM / BEAM_ALPHA.length;
    return h_flex().absolute().top(0).h_full().w(BEAM)
      .loop("left", { from: -BEAM, to: this.width, period: 6000, easing: "ease-in-out" })
      .children(BEAM_ALPHA.map((a) => div().w(slice).h_full().bg(`${t.accent}${a}`)));
  }

  // halo's ring, drawn here because mods can't import across folders: the arc is the
  // context used, a satellite orbits while the agent works.
  ring(t, color, ctx, orbit) {
    const step = ctx == null ? 0 : Math.max(1, Math.min(10, Math.round(ctx / 10)));
    return div().relative().size(16).flex_none()
      .child(svg(`mods/halo/icons/halo-${step}.svg`).absolute().top(0).left(0).size(16).text_color(color))
      .when(orbit, (el) => el.child(svg("mods/halo/icons/halo-sat.svg").absolute().top(0).left(0).size(16).text_color(color).spin(2400)));
  }

  // The state word, sentence case: one line of type, not a shouting label.
  state(color, text) {
    return div().flex_none().font_family("Geist").text_size(11.5).font_semibold().text_color(color).child(text);
  }

  render() {
    const t = withAccent(theme());
    const p = this.me();
    if (!p) return div();
    const term = p.terminal ? terminals().find((x) => x.address === p.terminal) : null;
    const st = p.status;
    const isAgent = Boolean(st);
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = p.program?.icon ? (p.program.tint ? svg(p.program.icon).size(13).text_color(t.dim) : image(p.program.icon).w(13).h(13)) : null;

    const base = h_flex().id(`hp-${p.pane}`).relative().overflow_hidden().size_full().px(10).gap(8).items_center()
      .bg(t.background).border_b(1).border_color(t.border).font_family(MONO).text_size(10.5)
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane: p.pane }));

    if (!isAgent) {
      return base
        .when(Boolean(pic), (el) => el.child(pic))
        .child(div().flex_none().max_w(240).truncate().text_color(t.muted).child(name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(folder(p.cwd)))
        .when(Boolean(p.branch), (el) => el.child(div().flex_none().text_color(t.dim).child(p.branch)))
        .when(Boolean(this.hovered), (el) => el.children(this.buttons(t, p)));
    }

    const status = label(term, "halo.status");
    const where = label(term, "halo.where");
    const tab = spaces().flatMap((s) => s.tabs ?? []).find((x) => x.id === p.tab);
    const elapsed = tab?.working_since ? clock(Date.now() - tab.working_since) : null;
    const ttlLeft = status?.exp ? status.exp * 1000 - Date.now() : null;
    const ctx = status?.ctx ?? null;
    const right = (el) => el
      .when(ctx != null, (e) => e.child(div().flex_none().text_color(ctx >= 80 ? t.blocked : ctx >= 60 ? t.ansi3 : t.dim).child(`${ctx}%`)))
      .when(Boolean(this.hovered), (e) => e.children(this.buttons(t, p)));

    if (st === "working") {
      return right(base.bg(`${t.accent}0d`)
        .child(this.beam(t))
        .child(div().absolute().left(0).bottom(0).h(1).w_full().bg(`${t.accent}99`))
        .child(this.ring(t, t.accent, ctx, true))
        .child(this.state(t.accent, "Working"))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_family("Geist").text_color(t.foreground)
          .child(clean(term?.report?.msg) || where?.doing || name))
        .when(Boolean(elapsed), (e) => e.child(div().flex_none().text_color(t.accent).child(elapsed))));
    }

    if (st === "blocked") {
      // Louder than working on purpose: this one needs you. A solid label, an edge bar and
      // a slow amber sweep; no blinking.
      const amber = (alpha) => `${t.blocked}${alpha}`;
      const sweep = h_flex().absolute().top(0).h_full().w(BEAM)
        .loop("left", { from: -BEAM, to: this.width, period: 4200, easing: "ease-in-out" })
        .children(BEAM_ALPHA.map((a) => div().w(BEAM / BEAM_ALPHA.length).h_full().bg(amber(a))));
      return right(base.bg(amber("24")).border_b(2).border_color(t.blocked)
        .child(sweep)
        .child(div().absolute().left(0).top(0).w(3).h_full().bg(t.blocked))
        .child(div().ml(2).child(this.ring(t, t.blocked, ctx, false)))
        .child(div().flex_none().px(7).h(18).rounded(4).flex().items_center().bg(t.blocked)
          .font_family("Geist").text_size(11.5).font_semibold().text_color(t.background).child("Waiting on you"))
        .child(div().id(`hp-reply-${p.pane}`).flex_1().min_w(0).truncate().cursor_pointer().text_size(11.5).font_family("Geist")
          .text_color(t.foreground).hover((s) => s.text_color(t.blocked))
          .on_click((_e, cx) => { cx.stop_propagation(); run("mod.open", { name: "halo-reply" }); })
          .child(where?.waiting || clean(term?.report?.msg) || "needs your answer")));
    }

    const done = st === "done";
    const ttl = ttlLeft == null ? null : ttlLeft <= 0 ? "cache cold" : `cache ${clock(ttlLeft).replace(/:\d\d$/, "m")}`;
    const move = where?.waiting || where?.next;
    return right(base
      .child(this.ring(t, done ? t.done : t.dim, ctx, false))
      // The goal already heads the tree and the dock; here, your move (or where it runs).
      .child(this.state(move ? t.accent : done ? t.done : t.dim, move ? "Your move" : done ? "Done" : "Idle"))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_family("Geist")
        .text_color(where?.waiting || where?.next ? t.foreground : t.muted)
        .child(where?.waiting || where?.next || folder(p.cwd) || name))
      .when(Boolean(ttl), (e) => e.child(div().flex_none().text_color(ttlLeft > 0 && ttlLeft < 300000 ? t.blocked : t.dim).child(ttl))));
  }
}
