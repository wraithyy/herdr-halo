// DEV: listening TCP ports mapped to the space whose terminal started them. The tab bar
// copy polls (lsof + ps, PowerShell on Windows, every 10 s) and publishes shared("halo.servers"); the tree shows a
// port line per space and the dock lists the shown space's servers and foreign listeners.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { terminals, shared, setShared, spaces } from "herdr";
import { MONO, openMenu } from "./lib.js";
import { parseListeners, parseParents, attribute } from "./parse.js";
import { listenerSnapshot, openUrl as openLink, stopListener, stopHint } from "./os.js";

export const POLL_MS = 10000;

function owners() {
  const map = new Map();
  for (const t of terminals()) {
    // Remote terminals ("machine/t7") carry remote pids; mixing them in would mis-attribute local ones.
    if (t.state !== "live" || t.address.includes("/")) continue;
    const owner = { terminal: t.address, space: t.labels?.["herdr.space"] ?? null, cwd: t.cwd ?? null };
    if (t.pid) map.set(t.pid, owner);
    if (t.foreground?.pid) map.set(t.foreground.pid, owner);
  }
  return map;
}

let polling = false;

export async function pollServers() {
  if (polling) return;
  polling = true;
  try { await pollServersOnce(); } finally { polling = false; }
}

async function pollServersOnce() {
  const snap = await listenerSnapshot();
  if (!snap) return;
  const next = attribute(parseListeners(snap.listeners), parseParents(snap.parents), owners());
  // Every setShared re-renders all copies; publish only real changes.
  if (JSON.stringify(next) !== JSON.stringify(shared("halo.servers") ?? null)) setShared("halo.servers", next);
}

export function serversOf(spaceId) {
  return shared("halo.servers")?.bySpace?.[spaceId] ?? [];
}

const openUrl = (port) => openLink(`http://localhost:${port}`);
const stop = (l) => stopListener(l);

// Tree: a badge in the space's heading, the first port (+ how many more); the tooltip
// lists them all, a click opens the first, right-click its menu.
export function treePortsBadge(t, spaceId) {
  const list = serversOf(spaceId);
  if (!list.length) return null;
  const first = list[0];
  // A running server is state worth seeing from afar: a green dot and the port on a green tint.
  return h_flex().id(`port-${spaceId}`).flex_none().h(20).px(6).gap(5).rounded(4).items_center().cursor_pointer()
    .bg(`${t.ansi2}17`).font_family(MONO).text_size(10).text_color(t.ansi2).hover((s) => s.bg(`${t.ansi2}2e`))
    .tooltip(`${list.map((l) => `:${l.port} ${l.cmd}`).join(" · ")} · click opens :${first.port}`)
    .on_click(() => openUrl(first.port))
    .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu("port", first); })
    .child(div().size(6).rounded(3).bg(t.ansi2))
    .child(div().child(list.length > 1 ? `:${first.port} +${list.length - 1}` : `:${first.port}`));
}

const iconButton = (t, id, icon, tip, color, onClick) => div().id(id).size(22).rounded(6).flex().items_center().justify_center()
  .cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(color)).tooltip(tip).on_click(onClick)
  .child(svg(icon).size(12));

function serverRow(t, l, { canStop }) {
  // The shown space's servers on a faint green plate; the rest in muted text.
  const ink = l.current === false ? t.muted : t.foreground;
  return h_flex().id(`srv-${l.pid}-${l.port}`).h(28).px(6).gap(10).items_center().rounded(4)
    .when(Boolean(l.current), (el) => el.bg(`${t.ansi2}14`))
    .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu("port", l); })
    .child(div().w(52).flex_none().font_family(MONO).text_size(12.5).text_color(l.current ? t.ansi2 : ink).child(`:${l.port}`))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(ink).child(l.cmd))
    // The folder its terminal is in names the project (a space can run several, a monorepo's
    // apps); without one, the space it runs in.
    .when(Boolean(l.cwd || l.space), (el) => el.child(div().id(`srv-cwd-${l.pid}-${l.port}`).max_w(140).truncate()
      .text_size(11.5).text_color(l.current ? t.foreground : t.dim).tooltip([l.space, l.cwd].filter(Boolean).join(" · "))
      .child(l.cwd?.split(/[\\/]/).filter(Boolean).pop() || l.space)))
    .child(div().font_family(MONO).text_size(10).text_color(t.dim).child(l.terminal ?? `pid ${l.pid}`))
    .child(iconButton(t, `open-${l.pid}-${l.port}`, "mods/halo/icons/next.svg", `Open http://localhost:${l.port}`, t.accent, () => openUrl(l.port)))
    .when(canStop, (el) => el.child(iconButton(t, `stop-${l.pid}-${l.port}`, "mods/workspace-chrome/x.svg", `Stop ${l.cmd} (${stopHint()} pid ${l.pid})`, t.blocked, () => stop(l))));
}

// DEV › SERVERS in every space, the shown space's first.
export function serversSection(t) {
  const ordered = [...spaces()].sort((a, b) => Number(b.active) - Number(a.active));
  const list = ordered.flatMap((s) => serversOf(s.id).map((l) => ({ ...l, space: s.name, current: s.active })));
  if (!list.length) return null;
  return {
    summary: list.map((l) => `:${l.port}`).join(" "),
    summaryColor: t.ansi2,
    body: v_flex().gap(1).children(list.map((l) => serverRow(t, l, { canStop: true }))),
  };
}

// DEV › OTHER APPS: dev ports answered by something outside every space.
export function foreignSection(t) {
  const list = shared("halo.servers")?.foreign ?? [];
  if (!list.length) return null;
  return {
    summary: `${list.length} on dev ports`,
    summaryColor: t.ansi3,
    body: v_flex().gap(4)
      .child(div().text_size(11.5).text_color(t.ansi3)
        .child("Not started from Herdr. A check against these ports may hit the wrong app."))
      .children(list.map((l) => serverRow(t, l, { canStop: true }))),
  };
}
