// Collie (phone remote for agent sessions) in the tab bar: shown only while its bridge
// runs. Read through Collie's own CLI (`status --json`, `devices list`), nothing else.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, shared, setShared, appHome } from "herdr";
import { openMenu, dur } from "./lib.js";

export const COLLIE_POLL_MS = 20000;
const TIMEOUT = { timeout: 5000 };

// Herdr may start without the login shell's PATH, where ~/.local/bin lives. The binary
// that answered is kept, so the menu runs the same one.
let bin = null;
async function collie(args) {
  const home = appHome().replace(/[\\/]\.config[\\/]herdr-app[\\/]?$/, "");
  for (const candidate of bin ? [bin] : ["collie", `${home}/.local/bin/collie`]) {
    const r = await exec(candidate, args, TIMEOUT).catch(() => null);
    if (r && r.code === 0) { bin = candidate; return r.stdout; }
  }
  bin = null;
  return null;
}

// "Phone  created <iso>  last seen <iso>  no expiry" per paired device.
export function lastSeen(text) {
  let best = 0;
  for (const m of String(text ?? "").matchAll(/last seen (\S+)/g)) {
    const at = Date.parse(m[1]);
    if (at > best) best = at;
  }
  return best || null;
}

let polling = false;
export async function pollCollie() {
  if (polling) return;
  polling = true;
  try {
    const raw = await collie(["status", "--json"]);
    let s = null;
    try { s = raw ? JSON.parse(raw) : null; } catch { s = null; }
    const next = s?.running
      ? {
        bin,
        version: String(s.version ?? "").split("+")[0],
        crew: s.crew ?? "",
        devices: s.pairedDevices ?? 0,
        sessions: s.census?.sessions?.total ?? 0,
        busy: s.census?.sessions?.byState?.working ?? 0,
        waiting: s.census?.sessions?.byState?.blocked ?? 0,
        seen: lastSeen(await collie(["devices", "list"])),
      }
      : null;
    if (JSON.stringify(next) !== JSON.stringify(shared("halo.collie") ?? null)) setShared("halo.collie", next);
  } finally {
    polling = false;
  }
}

export function collieChip(t, stop) {
  const c = shared("halo.collie");
  if (!c) return null;
  const ago = c.seen ? Date.now() - c.seen : null;
  // The phone counts as "with you" for a few minutes after its last request.
  const live = ago != null && ago < 5 * 60 * 1000;
  // An icon like its neighbours; the state is a dot on it (green: phone live, amber: an
  // agent waits) and the words are in the tooltip.
  const dot = c.waiting > 0 ? t.blocked : live ? t.done : null;
  const when = ago == null ? "no phone yet" : live ? "phone live" : `phone seen ${dur(ago)} ago`;
  return div().id("collie-chip").relative().size(26).rounded(6).flex().items_center().justify_center().cursor_pointer()
    .text_color(live ? t.foreground : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(`Collie · ${when} · status, pair a device, restart`)
    .on_mouse_down("left", stop)
    .on_click(() => openMenu("collie", c))
    .child(svg("mods/halo/icons/phone.svg").size(14))
    .when(Boolean(dot), (el) => el.child(div().absolute().top(4).right(4).size(6).rounded(3).bg(dot)));
}
