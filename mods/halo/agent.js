// AGENT group of the dock: context split, activity log, prompt cache for the focused
// agent. Each export returns { summary, body } for a dock section, or null when the
// focused agent has no data for it yet.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, run, hc } from "herdr";
import { MONO, CATS, STATUS_LABEL, label, cacheTtl, tok, ago, clean, folded, toggleFold } from "./lib.js";
import { halo, clip } from "./tree.js";
import { groupTurns } from "./parse.js";

// Tags are categories, so they stay dim; only edits (they change files) and errors stand out.
const KIND = {
  read: ["read", "dim"], edit: ["edit", "ansi3"], run: ["run", "dim"], search: ["find", "dim"],
  agent: ["agent", "dim"], skill: ["skill", "dim"], mcp: ["mcp", "dim"], tool: ["tool", "dim"],
  error: ["error", "blocked"], reply: ["reply", "dim"],
};
const TURNS_SHOWN = 4;
const EVENTS_PER_TURN = 5;

export const mono = (size, color, text) => div().font_family(MONO).text_size(size).text_color(color).child(text);

// The dock's head: the agent's halo (large), its goal, and one line of facts:
// program · status · model · cache (TTL, hit). Replaces the separate cache section.
export function agentHeader(t, term) {
  const a = agents().find((x) => x.address === term.address) ?? { status: term.status ?? "idle", program: term.program };
  const status = label(term, "halo.status");
  const where = label(term, "halo.where") ?? fallbackWhere(term);
  const ttl = cacheTtl(status, t);
  const hit = status?.hit != null ? `${Math.round(status.hit * 100)}% hit` : null;
  const fact = (text, color = t.dim) => div().flex_none().child(mono(10, color, text));
  const facts = [
    fact(a.program?.name ?? "agent", t.muted),
    fact(STATUS_LABEL[a.status] ?? a.status, t[a.status] ?? t.dim),
    status?.model ? fact(status.model) : null,
    ttl ? fact(`cache ${ttl.text}`, ttl.color === t.done ? t.dim : ttl.color) : null,
    hit ? fact(hit) : null,
  ].filter(Boolean);
  return h_flex().gap(12).items_center().pb(4)
    .child(halo(t, a, status?.ctx, 40))
    .child(v_flex().flex_1().min_w(0).gap(4)
      .child(div().text_size(14).font_semibold().text_color(t.foreground).child(where.goal || clean(term.title) || "Agent"))
      .child(h_flex().flex_wrap().gap(8).children(facts)))
    // Only when the window is nearly full and the agent is free to take a command.
    .when((status?.ctx ?? 0) >= 80 && a.status !== "working", (el) => el.child(div().id("ctx-compact").flex_none().h(26).px(10)
      .rounded(6).flex().items_center().cursor_pointer().border(1).border_color(`${t.ansi3}66`).text_size(11.5).text_color(t.ansi3)
      .hover((s) => s.bg(`${t.ansi3}1a`)).tooltip(`Context ${status.ctx}%: send /compact to this agent`)
      .on_click(() => hc(["send", "--force", term.address, "--", "/compact"]).catch(() => null))
      .child("Compact")));
}

// Your move: what the agent needs from you (where-am-i's "waiting on you") and the next
// step, the loudest block in the dock. Amber while the agent is blocked on you, accent
// when it has stopped and the ball is yours, nothing while it works on its own.
export function yourMove(t, term) {
  const w = label(term, "halo.where") ?? fallbackWhere(term);
  const blocked = term?.status === "blocked";
  if (term?.status === "working" && !blocked) return null;
  const first = w.waiting || w.next;
  if (!first) return null;
  const color = blocked ? t.blocked : t.accent;
  return v_flex().id("your-move").px(12).py(10).gap(5).rounded(6).bg(`${color}1a`).border(1).border_color(`${color}40`)
    .when(blocked, (el) => el.cursor_pointer().on_click(() => run("mod.open", { name: "halo-reply" })).tooltip("Reply (cmd-shift-j)"))
    .child(h_flex().gap(7).items_center()
      .child(svg(`mods/halo/icons/${blocked ? "ask" : "next"}.svg`).size(13).text_color(color))
      .child(div().text_size(11.5).font_semibold().text_color(color).child(blocked ? "Waiting on you" : "Your move")))
    .child(div().text_size(14).font_medium().text_color(t.foreground).child(first))
    .when(Boolean(w.waiting && w.next), (el) => el.child(h_flex().gap(6).items_start()
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child("then"))
      .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.muted).child(w.next))));
}

export function contextSection(t, term) {
  const ctx = label(term, "halo.context");
  const status = label(term, "halo.status");
  if (!ctx && !status) return { summary: "waiting", body: div().text_size(11.5).text_color(t.dim).child("Waiting for the first turn…") };

  const used = status?.used || ctx?.used || 0;
  const win = status?.win || 200000;
  const pct = status?.ctx ?? Math.round((used / win) * 100);
  const pctColor = pct >= 80 ? t.blocked : pct >= 60 ? t.ansi3 : t.foreground;
  // The split comes from the last hook run; rescale it to the live total shown above.
  const raw = ctx?.cats ?? {};
  const sum = Object.values(raw).reduce((x, y) => x + y, 0) || 1;
  const cats = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, (v / sum) * used]));
  // What fills the window, biggest first: the top three answer it, the rest wait behind "more".
  const ranked = CATS.filter(([key]) => cats[key] > 0).sort((x, y) => cats[y[0]] - cats[x[0]]);
  const shade = (i) => (i === 0 ? t.accent : i === 1 ? `${t.accent}80` : t.ansi8);
  const more = !folded("ctx:more", true);
  const shown = more ? ranked : ranked.slice(0, 3);

  const row = ([key, name], i) => {
    const value = cats[key];
    const open = !folded(`ctx:${key}`, true);
    const top = open ? (ctx?.top?.[key] ?? []).slice(0, 3) : [];
    return v_flex().gap(2)
      .child(h_flex().id(`ctx-${key}`).h(22).gap(8).items_center().rounded(4).cursor_pointer()
        .hover((s) => s.bg(t.hover)).on_click(() => toggleFold(`ctx:${key}`, true))
        .child(div().size(7).rounded(2).bg(shade(i)))
        .child(div().flex_1().text_size(11.5).text_color(i < 2 ? t.foreground : t.muted).child(name))
        .child(mono(10, t.muted, tok(value)))
        .child(div().w(34).flex().justify_end().child(mono(10, t.dim, `${Math.round((value / (used || 1)) * 100)}%`))))
      .children(top.map(([n, v]) => h_flex().pl(15).gap(8)
        .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.dim).child(n))
        .child(mono(10, t.dim, tok((v / sum) * used)))));
  };

  const compacts = ctx?.compacts ?? [];
  const lastCompact = compacts[compacts.length - 1];
  const gauge = halo(t, { status: "idle", color: pctColor === t.foreground ? t.accent : pctColor }, pct, 56, mono(12.5, pctColor, `${pct}%`));
  const body = v_flex().gap(10)
    .child(h_flex().gap(14).items_center()
      .child(gauge)
      .child(v_flex().gap(2)
        .child(mono(12.5, t.foreground, `${tok(used)} of ${tok(win)}`))
        .child(mono(10, t.dim, `${tok(Math.max(0, win - used))} free`))
        .when(Boolean(lastCompact), (el) => el.child(mono(10, t.dim, `compacted ×${compacts.length}, ${ago(lastCompact.at)} ago`)))))
    .child(v_flex().gap(2).children(shown.map(row)))
    .when(ranked.length > 3, (el) => el.child(div().id("ctx-more").h(20).flex().items_center().cursor_pointer()
      .text_size(10).text_color(t.dim).hover((s) => s.text_color(t.foreground))
      .on_click(() => toggleFold("ctx:more", true))
      .child(more ? "Show fewer" : `${ranked.length - 3} more`)));
  return { summary: `${pct}% · ${tok(used)}`, summaryColor: pctColor, body };
}

export function activitySection(t, term) {
  const entries = label(term, "halo.activity") ?? [];
  const now = term?.status === "working" ? clean(term?.report?.msg) : null;
  if (!entries.length && !now) return { summary: "idle", body: div().text_size(11.5).text_color(t.dim).child("No events yet") };

  const event = (e, key) => {
    const [tag, color] = KIND[e.k] ?? KIND.tool;
    return h_flex().id(key).gap(10).items_center().h(24)
      .child(div().w(34).flex_none().child(mono(10, t.dim, ago(e.at))))
      .child(div().w(40).flex_none().child(mono(10, t[color] ?? t.muted, tag)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(e.k === "reply" ? t.muted : t.foreground)
        .child(e.d || e.n || ""));
  };

  // Your prompts are the steps: each heads a tinted block with your words (two lines),
  // what the agent did after it follows in order. Newest step first.
  const turn = ({ prompt, events }, i) => {
    const hidden = Math.max(0, events.length - EVENTS_PER_TURN);
    const shown = events.slice(-EVENTS_PER_TURN);
    return v_flex().gap(2)
      .when(Boolean(prompt), (el) => el.child(v_flex().id(`turn-${i}`).px(10).py(7).gap(3).rounded(6)
        .bg(i === 0 ? `${t.accent}14` : t.hover)
        .child(h_flex().gap(6).items_center()
          .child(div().size(6).rounded(3).bg(i === 0 ? t.accent : t.dim))
          .child(div().flex_1().text_size(10).font_medium().text_color(i === 0 ? t.accent : t.muted).child(i === 0 ? "Your last step" : "You"))
          .child(mono(10, t.dim, ago(prompt.at))))
        .child(div().text_size(12.5).text_color(t.foreground).child(clip(prompt.d ?? "", 180)))))
      .when(hidden > 0, (el) => el.child(div().pl(44).h(18).text_size(10).text_color(t.dim).child(`${hidden} earlier`)))
      .children(shown.map((e, k) => event(e, `act-${i}-${k}`)));
  };

  const turns = groupTurns(entries).slice(0, TURNS_SHOWN);
  const body = v_flex().gap(10)
    .when(Boolean(now), (el) => el.child(h_flex().gap(8).items_center().h(28).px(8).rounded(6).bg(t.hover)
      .child(div().font_family(MONO).text_size(12.5).text_color(t.working).frames(["◐", "◓", "◑", "◒"], 160))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(now))))
    .children(turns.map(turn));
  return { summary: now ? "working" : `${entries.length} evt`, summaryColor: now ? t.working : null, body };
}

// Goal / doing / waiting / next. Prefers the where-am-i Claude mod's summary (label
// halo.where); without it, falls back to what the session already reports.
function fallbackWhere(term) {
  const status = label(term, "halo.status");
  const activity = label(term, "halo.activity") ?? [];
  const lastOf = (kind) => [...activity].reverse().find((e) => e.k === kind)?.d ?? "";
  const blocked = term?.status === "blocked";
  return {
    goal: status?.name ? status.name.replace(/-/g, " ") : lastOf("prompt"),
    doing: term?.status === "working" ? clean(term?.report?.msg) : lastOf("reply"),
    waiting: blocked ? clean(term?.report?.msg) || "needs your input" : "",
    next: "",
    isFallback: true,
  };
}

export function briefSection(t, term) {
  const w = label(term, "halo.where") ?? fallbackWhere(term);
  // The goal heads the dock (agentHeader); the brief is what's happening around it.
  if (!w.doing && !w.isFallback) return null;
  const row = (icon, color, text, strong = false) => text
    ? h_flex().gap(10).items_start()
      .child(div().w(16).h(strong ? 19 : 17).flex_none().flex().items_center()
        .child(svg(`mods/halo/icons/${icon}.svg`).size(strong ? 15 : 13).text_color(color)))
      .child(div().flex_1().min_w(0).text_size(strong ? 14 : 12.5).line_height(1.35)
        .text_color(strong ? t.foreground : t.muted).when(strong, (el) => el.font_semibold()).child(text))
    : null;
  // row() is null for an empty field; gpui children must be elements, so filter them out.
  // What you do comes first (yourMove, in the dock head); here only what the agent does.
  const rows = [
    row("doing", t.working, w.doing),
    w.isFallback ? div().text_size(11.5).text_color(t.dim).child("Auto summary. The where-am-i brief arrives with the next session.") : null,
  ].filter(Boolean);
  if (!rows.length) return null;
  const body = v_flex().gap(7).children(rows);
  return { summary: w.doing || w.goal, body };
}
