// Left sidebar: spaces as headings, their agents beneath (halo ring for status and
// context, task, cache TTL, subagents), account usage at the bottom.

import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, agents, terminals, run, exec, notify, setAgentOrder, openOverlay, shared, window } from "herdr";
import { treePortsBadge } from "./servers.js";
import { treeGitBadge, gitOf, worktreesOfRepo, pollGit } from "./git.js";
import { nestWorktrees } from "./parse.js";
import { openMenu } from "./lib.js";
import { MONO, STATUS_LABEL, label, task, cacheTtl, latestStatus, quotaColor, dur, clean, folded, toggleFold } from "./lib.js";

export function dot(t, status, size = 7) {
  const color = t[status] ?? t.dim;
  const base = div().size(size).rounded(size / 2).flex_none();
  if (status === "idle") return base.border(1).border_color(t.dim);
  // Working: a satellite circling a faint ring (native spin of one SVG), calm but alive.
  if (status === "working") return svg("mods/halo/icons/orbit.svg").size(size + 6).flex_none().text_color(color).spin(2400);
  // Blocked: the same satellite, parked at the top of a solid ring, with a signal halo
  // pulsing around it: the orbit has stopped and is calling for you.
  if (status === "blocked") {
    const box = size + 10;
    return div().relative().size(box).flex_none().flex().items_center().justify_center()
      .child(div().absolute().size(box).rounded(box / 2).border(1.5).border_color(color)
        .loop("opacity", { from: 0, to: 0.85, period: 1500 }))
      .child(svg("mods/halo/icons/orbit-hold.svg").size(size + 6).text_color(color));
  }
  return base.bg(color);
}

// Claude Code reports subagents and background tasks (Bash, monitors) alike as records;
// subagent ids are "a" + 16 hex, background tasks "b…". Only subagents belong here.
const SUBAGENT_ID = /^a[0-9a-f]{16}$/;
const SUBAGENTS_SHOWN = 3;

function subagents(terminal, all) {
  const own = Object.entries(terminal?.records ?? {})
    .filter(([id, r]) => SUBAGENT_ID.test(id) && r?.state && r.state !== "done")
    .map(([id, r]) => ({ id, title: clean(r.title) || "subagent", status: r.state }));
  const spawned = all.filter((x) => x.parent === terminal?.address && x.state === "live")
    .map((x) => ({ id: x.address, title: clean(x.report?.msg) || clean(x.title) || x.address, status: x.status ?? "idle" }));
  return [...own, ...spawned];
}

// The agent's halo: a ring whose arc is the context used and whose color is its status,
// around the program's glyph (Claude, Codex, ...). Working: a satellite orbits the ring.
// Blocked: a second halo pulses around it. It stands in for "working · ctx 49%" text.
// size: the ring's box; inner: what sits in it (the program glyph by default, or any
// element, e.g. the context % in the dock).
export function halo(t, a, ctx, size = 24, inner = undefined) {
  const color = a.color ?? t[a.status] ?? t.dim;
  const step = ctx == null ? 0 : Math.max(1, Math.min(10, Math.round(ctx / 10)));
  const p = a.program;
  const calm = a.status === "idle" || a.status === "done";
  const g = Math.round(size * 0.46);
  const glyph = inner !== undefined ? inner : !p?.icon ? div().size(4).rounded(2).bg(color)
    : p.tint ? svg(p.icon).size(g).text_color(calm ? t.dim : t.muted)
      : image(p.icon).w(g).h(g).opacity(calm ? 0.55 : 0.9);
  const pad = Math.max(2, Math.round(size / 8));
  return div().relative().size(size).flex_none().flex().items_center().justify_center()
    .when(a.status === "blocked", (el) => el.child(div().absolute().top(-pad).left(-pad).size(size + 2 * pad).rounded((size + 2 * pad) / 2)
      .border(1.5).border_color(color).loop("opacity", { from: 0, to: 0.8, period: 1500 })))
    .child(svg(`mods/halo/icons/halo-${step}.svg`).absolute().top(0).left(0).size(size).text_color(color))
    .when(a.status === "working", (el) => el.child(svg("mods/halo/icons/halo-sat.svg").absolute().top(0).left(0)
      .size(size).text_color(color).spin(2400)))
    .when(Boolean(glyph), (el) => el.child(glyph));
}

// A task cut at a word boundary, so two wrapped lines show the gist instead of one line
// of the first few words.
export function clip(text, max = 72) {
  const s = String(text ?? "").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

// Hover says what the halo draws, for when the ring alone isn't enough.
function haloTip(a, title, status, ttl, index) {
  const ctx = status?.ctx;
  const facts = [a.program?.name ?? "agent", STATUS_LABEL[a.status], ctx != null ? `context ${ctx}%` : null,
    ttl ? `cache ${ttl.text}` : null, status?.cost != null ? `$${status.cost.toFixed(2)}` : null,
    index && index <= 9 ? `alt-${index}` : null].filter(Boolean).join(" · ");
  return `${title}\n${facts}`;
}

// One line per agent: halo, task, cache TTL. A second line only when it waits for you.
// opts: { key: id prefix (an agent can show twice), space: its space's name, index: its
// alt-N number, stale: idle for an hour }.
function agentRow(t, a, terminal, all, opts = {}) {
  const status = label(terminal, "halo.status");
  const where = label(terminal, "halo.where");
  const ttl = a.app === "claude-code" ? cacheTtl(status, t) : null;
  const allSubs = subagents(terminal, all);
  const subs = allSubs.slice(0, SUBAGENTS_SHOWN);
  const ask = a.status === "blocked" ? where?.waiting || clean(terminal?.report?.msg) || "needs your answer" : null;
  const done = a.status === "done";
  const cold = Boolean(opts.cold);
  // Bright while there is something to do or to pick up; muted only once it went cold.
  const live = a.focused || a.status === "blocked" || a.status === "working" || done;
  const bright = !cold || a.focused;
  // Finished while you were away: say what comes next, so you can carry on from here.
  const next = done ? where?.next || where?.waiting || null : null;
  // A healthy cache stays dim; it takes color only when it is about to go cold.
  const ttlColor = !ttl || ttl.color === t.done ? t.dim : ttl.color;
  const indent = 39; // under the task, past the halo
  const title = where?.goal || task(a, terminal);
  const tint = a.status === "blocked" ? t.blocked : done ? t.done : null;
  return v_flex().when(cold && !a.focused, (el) => el.opacity(0.5))
    .child(h_flex().id(`${opts.key ?? "ag"}-${a.address}`).px(4.5).py(3.5).gap(9).items_center().rounded(7).cursor_pointer()
      .when(Boolean(tint) && !a.focused, (el) => el.bg(`${tint}14`))
      // The one you are looking at: a raised card, neutral fill, accent border (status tints are
      // fills, so an outline doesn't read as one). The border is always there (transparent unless focused)
      // so focusing a row shifts nothing.
      .border(1.5).border_color(a.focused ? `${t.accent}99` : `${t.accent}00`)
      .when(a.focused, (el) => el.bg(`${t.foreground}17`).ml(-6))
      .hover((st) => st.bg(a.focused ? `${t.foreground}17` : tint ? `${tint}24` : t.hover))
      .tooltip(haloTip(a, title, status, ttl, opts.index))
      .on_click(() => run("agent.focus", { terminal: a.address }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu("agent", { terminal: a.address }); })
      // An idle ring with a warm cache stays readable; it fades with the cache.
      .child(halo(t, a.status === "idle" && !cold ? { ...a, color: t.muted } : a, status?.ctx))
      .child(v_flex().flex_1().min_w(0).gap(1)
        // Two wrapped lines at most (clipped at a word): the gist, not the first three words.
        .child(div().text_size(12.5).when(live, (el) => el.font_medium())
          .text_color(bright ? t.foreground : t.muted).child(clip(title)))
        .when(Boolean(ask), (el) => el.child(div().truncate().text_size(11.5).text_color(t.blocked).child(ask)))
        .when(Boolean(next), (el) => el.child(div().truncate().text_size(11.5).text_color(t.done).child(`→ ${next}`)))
        .when(Boolean(opts.space), (el) => el.child(div().truncate().font_family(MONO).text_size(10).text_color(t.dim).child(opts.space))))
      .when(Boolean(ttl) && !opts.space, (el) => el.child(div().flex_none().self_start().pt(3).font_family(MONO).text_size(10).text_color(ttlColor).child(ttl.text))))
    .children(subs.map((sub) => h_flex().pl(indent).pr(6).h(20).gap(6).items_center()
      .child(dot(t, sub.status, 5))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(sub.title))))
    .when(allSubs.length > SUBAGENTS_SHOWN, (el) => el.child(div().pl(indent).h(18).font_family(MONO).text_size(10)
      .text_color(t.dim).child(`+${allSubs.length - SUBAGENTS_SHOWN} more subagents`)));
}

// A repo's worktrees that no space has open (open ones show as nested spaces).
function closedWorktrees(g) {
  const open = new Set(spaces().map((x) => gitOf(x.id)?.top).filter(Boolean));
  return worktreesOfRepo(g.main).filter((w) => !open.has(w.path));
}

const WORKTREES_SHOWN = 3;

// `git worktree remove` without --force: a worktree with changes stays, and says why.
async function removeWorktree(main, w) {
  const r = await exec("git", ["-C", main, "worktree", "remove", w.path], { timeout: 30000 }).catch(() => null);
  if (r?.code !== 0) notify({ title: `Kept ${w.branch}`, body: (r?.stderr || "git worktree remove failed").trim().slice(0, 200), level: "warning", timeout: 10000 });
  await pollGit().catch(() => null);
}
const WORKTREE_DIALOG = { new: { width: 440, height: 260 } };

// Under the shown repo: its worktrees nobody has open, one click opens one as a space
// (it then nests here, named by its branch), and a line to make a new one.
function worktreeList(t, s, g) {
  const list = closedWorktrees(g);
  const all = !folded(`wt:${s.id}`, true);
  const shown = all ? list : list.slice(0, WORKTREES_SHOWN);
  const line = (id, glyph, text, tip, onClick, color = t.muted) => h_flex().id(id).h(24).pl(6).pr(6).gap(8).items_center()
    .rounded(6).cursor_pointer().hover((st) => st.bg(t.hover)).tooltip(tip).on_click(onClick)
    .child(div().w(24).flex_none().flex().justify_center().child(svg(`mods/workspace-chrome/${glyph}.svg`).size(11).text_color(t.dim)))
    .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11.5).text_color(color).child(text));
  // A merged worktree says so and offers its removal (git refuses when it has changes);
  // the rest stay plain.
  const row = (w) => h_flex().gap(2).items_center()
    .child(div().flex_1().min_w(0).child(line(`wt-${w.path}`, "git-branch", w.branch,
      `Open ${w.path} as a space${w.done ? " · its branch is merged" : ""}`, () => run("space.new", { folder: w.path, focus: true }),
      w.done ? t.dim : t.muted)))
    .when(Boolean(w.done), (el) => el
      .child(div().flex_none().font_family(MONO).text_size(10).text_color(t.dim).child("merged"))
      .child(div().id(`wt-rm-${w.path}`).size(22).flex_none().rounded(6).flex().items_center().justify_center().cursor_pointer()
        .text_color(t.dim).hover((st) => st.bg(t.hover).text_color(t.blocked))
        .tooltip("Remove this worktree (its branch stays; git refuses if there are uncommitted changes)")
        .on_click(() => removeWorktree(g.main, w))
        .child(svg("mods/workspace-chrome/x.svg").size(11))));
  return v_flex().pl(14).gap(0)
    .children(shown.map(row))
    .when(list.length > WORKTREES_SHOWN, (el) => el.child(div().id(`wt-more-${s.id}`).h(20).pl(44).flex().items_center()
      .cursor_pointer().text_size(10).text_color(t.dim).hover((st) => st.text_color(t.foreground))
      .on_click(() => toggleFold(`wt:${s.id}`, true))
      .child(all ? "Show fewer" : `${list.length - WORKTREES_SHOWN} more worktrees`)))
    .child(line(`wt-new-${s.id}`, "plus", "New worktree", "A new branch in its own folder, opened as a space",
      () => openOverlay({ mod: "worktree", kind: "dialog", ...WORKTREE_DIALOG.new, props: { space: s.id, action: "new" } }), t.dim));
}

// A space is a heading over its agents, not a box: glyph, name, its git and ports as small
// badges, a hairline under it (accent for the shown space). Worktree actions live in its
// right-click menu (Herdr's own).
function spaceHeader(t, s, isFolded, count, nested, foldDefault) {
  const g = gitOf(s.id);
  const isWorktree = Boolean(g?.worktree);
  const branch = g?.branch ?? s.branch;
  // A worktree whose repo has no space stands in for the repo: its name, its branch beside.
  const title = isWorktree ? g.main.split("/").pop() : s.name;
  const showBranch = Boolean(branch) && (s.active || isWorktree);
  const fold = div().id(`fold-${s.id}`).size(18).flex_none().rounded(4).flex().items_center().justify_center()
    .when(count > 0, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover))
      .tooltip(isFolded ? "Show agents" : "Hide agents").on_click(() => toggleFold(`t:${s.id}`, foldDefault)))
    .when(count > 0, (el) => el.child(svg(`mods/workspace-chrome/chevron-${isFolded ? "right" : "down"}.svg`).size(10).text_color(t.dim)));
  const row = h_flex().id(`sp-${s.id}`).flex_1().min_w(0).h(nested ? 26 : 30).px(4).gap(7).items_center().rounded(6).cursor_pointer()
    .hover((st) => st.bg(t.hover))
    .tooltip(g?.top ?? s.folder ?? s.name)
    .on_click(() => run("space.select", { id: s.id }))
    // Herdr's own space menu (rename, worktrees, close, ...), as the shipped sidebar opens it.
    .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 290, props: { tab: "space", target: { id: s.id } } }))
    .child(svg(`mods/workspace-chrome/${isWorktree ? "git-branch" : "folder"}.svg`).size(nested ? 12 : 13).flex_none()
      .text_color(s.active ? t.accent : t.dim))
    .child(div().flex_shrink(1).min_w(0).truncate().text_size(nested ? 12.5 : 14).font_semibold()
      .text_color(s.active ? t.foreground : t.muted).child(title))
    // The branch only where you are (or for a worktree, where it is the point); else noise.
    .when(showBranch, (el) => el.child(div().flex_1().min_w(0).truncate()
      .font_family(MONO).text_size(10).text_color(isWorktree ? t.muted : t.dim).child(branch)))
    .when(!showBranch, (el) => el.child(div().flex_1()))
    .when(isFolded && count > 0, (el) => el.child(div().flex_none().font_family(MONO).text_size(10).text_color(t.dim).child(`${count}`))
      .when(s.status != null && s.status !== "idle", (e) => e.child(dot(t, s.status, 6))));
  // Badges sit beside the row, not in it: a click on one must not also switch space.
  // The worktree list opens from this badge only, never because the space became the shown
  // one: a list that appeared on click pushed everything below it down.
  const wtCount = g?.top && !isWorktree ? closedWorktrees(g).length : 0;
  const wtOpen = !folded(`wtl:${s.id}`, true);
  const wtBadge = !g?.top || isWorktree ? null : h_flex().id(`wt-count-${s.id}`).flex_none().h(20).px(5).gap(3).items_center().rounded(4)
    .cursor_pointer().when(wtOpen, (el) => el.bg(t.hover)).hover((st) => st.bg(t.hover))
    .tooltip(wtOpen ? "Hide worktrees" : wtCount ? `${wtCount} worktree${wtCount === 1 ? "" : "s"} not open · show them` : "Worktrees: make a new one")
    .on_click(() => toggleFold(`wtl:${s.id}`, true))
    .child(svg("mods/workspace-chrome/git-branch.svg").size(10).text_color(wtOpen ? t.foreground : t.dim))
    .when(wtCount > 0, (el) => el.child(div().font_family(MONO).text_size(10).text_color(wtOpen ? t.foreground : t.dim).child(String(wtCount))));
  const badges = [wtBadge, treeGitBadge(t, s.id), treePortsBadge(t, s.id)].filter(Boolean);
  return v_flex()
    .child(h_flex().gap(2).items_center().child(fold).child(row).children(badges))
    .child(div().h(1).ml(20).bg(s.active ? `${t.accent}55` : t.border));
}

// Account usage as two small rings (5h and 7d), the same halo language as the agents.
function usage(t) {
  const s = latestStatus();
  const ring = (key, name) => {
    const q = s?.rl?.[key];
    if (typeof q?.used_percentage !== "number") return null;
    const pct = Math.round(q.used_percentage);
    const color = quotaColor(pct, t);
    const step = Math.max(pct > 0 ? 1 : 0, Math.min(10, Math.round(pct / 10)));
    return h_flex().flex_1().gap(8).items_center()
      .child(svg(`mods/halo/icons/halo-${step}.svg`).size(22).flex_none().text_color(color))
      .child(v_flex()
        .child(h_flex().gap(5).items_baseline()
          .child(div().font_family(MONO).text_size(12.5).text_color(pct >= 70 ? color : t.foreground).child(`${pct}%`))
          .child(div().text_size(10).text_color(t.dim).child(name)))
        .when(Boolean(q.resets_at), (el) => el.child(div().font_family(MONO).text_size(10).text_color(t.dim)
          .child(`resets ${dur(q.resets_at * 1000 - Date.now())}`))));
  };
  const rings = [ring("five_hour", "5h"), ring("seven_day", "7d")].filter(Boolean);
  return v_flex().flex_none().px(10).pt(8).pb(10).gap(6).border_t(1).border_color(t.border)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(11.5).text_color(t.muted).child("Usage"))
      .when(s?.cost != null, (el) => el.child(div().font_family(MONO).text_size(10).text_color(t.dim).child(`$${s.cost.toFixed(2)} session`))))
    .when(rings.length === 0, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("No usage yet. Start a Claude session.")))
    .when(rings.length > 0, (el) => el.child(h_flex().gap(10).children(rings)));
}

export function renderTree(t) {
  const list = agents();
  const all = terminals();
  const byAddress = new Map(all.map((x) => [x.address, x]));

  // Agents waiting on you lead the list (and the alt-N numbers), whatever space they're in.
  const blocked = list.filter((a) => a.status === "blocked");
  const order = blocked.map((a) => a.address);
  const tabOf = new Map(spaces().flatMap((s) => s.tabs ?? []).map((tab) => [tab.id, tab]));
  // Idle for an hour (nothing changed in its tab): faded, it is history, not work.
  // Cold: idle and its prompt cache has expired (picking it up again costs a full rebuild).
  // Agents without a cache (not Claude) count as cold after an hour without a change.
  const cold = (a) => {
    if (a.status !== "idle") return false;
    const ttl = a.app === "claude-code" ? cacheTtl(label(byAddress.get(a.address), "halo.status"), t) : null;
    if (ttl) return ttl.left <= 0;
    return Date.now() - (tabOf.get(a.tab)?.changed_at ?? Date.now()) > 3600000;
  };
  // Fixed tab/pane order (agents() gives it); only cold ones sink to the end.
  // Not seq: it bumps on every status change and reshuffles rows under the cursor.
  const sorted = (spaceId) => list.filter((a) => a.space === spaceId)
    .sort((a, b) => Number(cold(a)) - Number(cold(b)));
  const row = (a, opts = {}) => {
    if (!order.includes(a.address)) order.push(a.address);
    return agentRow(t, a, byAddress.get(a.address), all, { ...opts, index: order.indexOf(a.address) + 1, cold: cold(a) });
  };
  // An open worktree is a branch inside its repo, not a space of its own: a branch glyph and
  // name on one row (accent while shown), its agents under it.
  const worktreeRow = (c) => {
    const g = gitOf(c.id);
    const agentsHere = sorted(c.id).map((a) => row(a));
    const badges = [treeGitBadge(t, c.id), treePortsBadge(t, c.id)].filter(Boolean);
    return v_flex().gap(1)
      .child(h_flex().gap(2).items_center()
        .child(h_flex().id(`sp-${c.id}`).flex_1().min_w(0).h(26).pl(6).pr(6).gap(8).items_center().rounded(6).cursor_pointer()
          .when(c.active, (el) => el.bg(t.selected))
          .hover((st) => st.bg(c.active ? t.selected : t.hover))
          .tooltip(`Worktree · ${g?.top ?? c.folder ?? c.name}`)
          .on_click(() => run("space.select", { id: c.id }))
          .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 290, props: { tab: "space", target: { id: c.id } } }))
          .child(div().w(24).flex_none().flex().justify_center()
            .child(svg("mods/workspace-chrome/git-branch.svg").size(11).text_color(c.active ? t.accent : t.muted)))
          .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11.5)
            .text_color(c.active ? t.foreground : t.muted).child(g?.branch ?? c.branch ?? c.name)))
        .children(badges))
      .when(agentsHere.length > 0, (el) => el.child(v_flex().pl(16).gap(1).children(agentsHere)));
  };

  const section = (s, children = []) => {
    const mine = sorted(s.id);
    // A space where everyone went cold folds itself (until you open it): one line, not a list.
    // Only once every agent in it went cold: a warm one is still worth picking up.
    // Selecting the space alone doesn't unfold it (that shifted the list under the click).
    const quiet = children.length === 0 && mine.length > 0 && mine.every((a) => cold(a) && !a.focused);
    // Folded, but you are in one of its worktrees: open it anyway, or the shown space would hide.
    const isFolded = folded(`t:${s.id}`, quiet) && !children.some((c) => c.active);
    // Waiting agents stay here too: the lane on top is a shortcut, not their new home.
    const shown = isFolded ? [] : mine.map((a) => row(a));
    const g = gitOf(s.id);
    const open = isFolded ? [] : children.map(worktreeRow);
    const closed = !isFolded && g?.top && !g.worktree && !folded(`wtl:${s.id}`, true) ? worktreeList(t, s, g) : null;
    return v_flex().gap(2)
      .child(spaceHeader(t, s, isFolded, mine.length + children.length, false, quiet))
      .when(shown.length > 0, (el) => el.child(v_flex().pl(14).pt(2).gap(1).children(shown)))
      .when(open.length > 0, (el) => el.child(v_flex().pl(14).pt(2).gap(2).children(open)))
      .when(Boolean(closed), (el) => el.child(closed));
  };
  // The one block in the sidebar allowed to be loud: an amber panel on top, its agents
  // repeated from their spaces (where they stay, tinted).
  const waitingLane = blocked.length === 0 ? null : v_flex().gap(2).p(4).rounded(10)
    .bg(`${t.blocked}0d`).border(1).border_color(`${t.blocked}4d`)
    .child(h_flex().h(22).px(6).gap(6).items_center()
      .child(div().size(6).rounded(3).bg(t.blocked).loop("opacity", { from: 0.4, to: 1, period: 1500 }))
      .child(div().flex_1().text_size(11.5).font_semibold().text_color(t.blocked).child("Waiting on you"))
      .child(div().font_family(MONO).text_size(10).text_color(t.blocked).child(String(blocked.length))))
    .children(blocked.map((a) => row(a, { key: "wait", space: a.space_name })));
  // Worktree spaces live inside their repo's section as branch rows.
  const blocks = nestWorktrees(spaces(), (id) => gitOf(id)).map(({ space, children }) => section(space, children));
  setAgentOrder(order);

  return v_flex().size_full()
    // The space actions live in the brand row above (renderBrand), so the list starts here.
    .child(v_flex().id("halo-tree").flex_1().min_h(0).px(6).pt(4).pb(6).gap(4).overflow_y_scrollbar()
      .when(blocks.length === 0, (el) => el.child(v_flex().px(8).py(16).gap(4)
        .child(div().text_size(12.5).text_color(t.muted).child("No spaces yet."))
        .child(div().text_size(11.5).text_color(t.dim).child("+ above opens a repo, a waypoint or a typed path."))))
      .when(Boolean(waitingLane), (el) => el.child(waitingLane))
      .children(blocks).gap(14))
    .child(usage(t));
}

// Brand row icon buttons; the row drags the window, so a press stops there and stays a click.
const brandButton = (t, id, glyph, tip, onClick) => div().id(id).size(24).rounded(6).flex().items_center().justify_center()
  .cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(onClick).child(svg(glyph).size(12));

export function renderBrand(t) {
  const count = agents().length;
  // Leaves the left 76px to the macOS traffic lights; elsewhere the tab bar draws the window buttons.
  // The brand row also carries the space actions, so the list below needs no header row.
  return h_flex().size_full().pl(window()?.platform === "macos" ? 84 : 18).pr(10).gap(4).items_center()
    // The brand is a window-drag area: the picker button stops the press so it stays a click.
    .child(h_flex().id("accent-pick").h(24).px(6).gap(8).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip("Accent color")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => openMenu("accent", {}))
      .child(div().size(9).rounded(6).bg(t.accent).loop("opacity", { from: 0.45, to: 1, period: 2400 }))
      .child(div().font_family(MONO).text_size(11.5).font_semibold().text_color(t.foreground).child("HALO")))
    .child(div().flex_1())
    .child(div().font_family(MONO).text_size(10).text_color(t.dim).mr(4).child(`${count} agent${count === 1 ? "" : "s"}`))
    .when(Boolean(shared("halo.hasWaypoint")), (el) => el.child(brandButton(t, "space-waypoint", "mods/halo/icons/waypoint.svg",
      "Waypoints (cmd-shift-n) · ctrl+s inside saves the focused folder", () => run("mod.open", { name: "waypoint" }))))
    .child(brandButton(t, "tidy", "mods/workspace-chrome/archive.svg", "Tidy up: merged worktrees, quiet spaces, idle agents (cmd-shift-backspace)",
      () => run("mod.open", { name: "halo-tidy" })))
    .child(brandButton(t, "space-new", "mods/workspace-chrome/plus.svg", "New space: a repo, a waypoint or a typed path",
      () => run("mod.open", { name: "halo-space" })));
}
