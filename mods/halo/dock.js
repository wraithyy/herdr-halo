// Right docks: themed, foldable groups. The agent dock holds AGENT and follows agent focus;
// the dev dock holds DEV (and later GIT), is toggled by hand and works without Claude.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { HUE, focusedAgent, prefs, setPrefs, section } from "./lib.js";
import { agentHeader, yourMove, briefSection, contextSection, activitySection } from "./agent.js";
import { changesSection, needsRefresh, refreshChanges } from "./changes.js";
import { serversSection, foreignSection } from "./servers.js";
import { mrSection, reviewsSection, mineSection } from "./git.js";

// Each group: id, title, sections(t) -> [[id, title, info, column]] or null when it doesn't
// apply. column "a"/"b" places a section when the dock is wide enough for two columns.
const TWO_COLUMNS_FROM = 620;
export const GROUPS = [
  {
    id: "agent",
    dock: "agent",
    title: "Agent",
    sections(t, view) {
      const term = focusedAgent();
      if (!term) return null;
      // Who and what it is heads the dock (agentHeader); cache lives in that header.
      return [
        ["brief", "Brief", briefSection(t, term), "a"],
        ["context", "Context", contextSection(t, term), "b"],
        ["activity", "Activity", activitySection(t, term), "a"],
        ["changes", "Changes", changesSection(t, view, term), "b"],
      ].filter(([, , info]) => info);
    },
  },
  {
    id: "git",
    dock: "dev",
    title: "Git",
    sections(t) {
      const list = [["mr", "This branch", mrSection(t), "a"], ["reviews", "To review", reviewsSection(t), "a"], ["mine", "My merge requests", mineSection(t), "b"]]
        .filter(([, , info]) => info);
      return list.length ? list : null;
    },
  },
  {
    id: "dev",
    dock: "dev",
    title: "Dev",
    sections(t) {
      const list = [["servers", "Servers", serversSection(t), "a"], ["foreign", "Other apps on dev ports", foreignSection(t), "b"]]
        .filter(([, , info]) => info);
      return list.length ? list : null;
    },
  },
];

export function visibleGroups(t, view, dock = "agent") {
  return GROUPS.filter((g) => g.dock === dock).map((g) => ({ ...g, list: g.sections(t, view) })).filter((g) => g.list);
}

function summaryOf(list) {
  return list.map(([, , info]) => info?.summary).filter(Boolean).slice(0, 2).join(" · ");
}

function groupBody(t, list, wide) {
  const sectionsOf = (items) => items.map(([id, title, info]) => section(t, `s:${id}`, title, info)).filter(Boolean);
  if (!wide) return v_flex().gap(12).children(sectionsOf(list));
  const column = (key) => v_flex().flex_1().min_w(0).gap(12).children(sectionsOf(list.filter((item) => (item[3] ?? "a") === key)));
  return h_flex().gap(16).items_start().child(column("a")).child(div().w(1).self_stretch().bg(t.border)).child(column("b"));
}

const NEXT_COLUMNS = { auto: "1", 1: "2", 2: "auto" };
const COLUMNS_LABEL = { auto: "auto columns", 1: "1 column", 2: "2 columns" };

// A rarely changed setting: an icon at the end of the dock, its name in the tooltip.
function columnsToggle(t, mode) {
  return div().id("dock-columns").size(24).rounded(6).flex().items_center().justify_center().cursor_pointer()
    .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(`Layout: ${COLUMNS_LABEL[mode]} (click to switch)`)
    .on_click(() => setPrefs({ columns: NEXT_COLUMNS[mode] }))
    .child(svg(`mods/halo/icons/columns-${mode === "auto" ? "auto" : mode}.svg`).size(13));
}

export function renderDock(view, t, cx, dock = "agent") {
  const term = dock === "agent" ? focusedAgent() : null;
  if (term && needsRefresh(view, term)) cx.spawn(async (cx) => { await refreshChanges(view, term); cx.notify(); });
  const groups = visibleGroups(t, view, dock);
  const mode = String(prefs().columns ?? "auto");
  const wide = mode === "2" || (mode === "auto" && (view.size?.width ?? 0) >= TWO_COLUMNS_FROM);
  // A lone group needs no header of its own: the dock already says what it is.
  const content = groups.length === 1
    ? [groupBody(t, groups[0].list, wide)]
    : groups.map((g) => section(t, `g:${g.id}`, g.title, { summary: summaryOf(g.list), body: groupBody(t, g.list, wide) },
      { group: true, hue: HUE[g.id] }));
  const body = v_flex().id("dock").size_full().p(12).gap(16).overflow_y_scrollbar()
    .when(groups.length === 0, (el) => el.child(div().text_size(11.5).text_color(t.dim)
      .child(dock === "dev" ? "No repo remote, dev servers or dev-port listeners here." : "Nothing to show here.")))
    .when(Boolean(term), (el) => el.child(agentHeader(t, term)))
    .when(Boolean(term && yourMove(t, term)), (el) => el.child(yourMove(t, term)))
    .children(content)
    .child(h_flex().h(24).flex_none().justify_end().child(columnsToggle(t, mode)));
  return div().id("dock-root").size_full()
    .on_size_change((size, cx) => { view.size = size; cx.notify(); }).child(body);
}
