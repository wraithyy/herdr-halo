// bun test mods/halo-space/rank.test.js
import { expect, test } from "bun:test";
import { fuzzy, merge, parseWaypoints, typedPath, score } from "./rank.js";

test("waypoints win over the same repo, labels shortened", () => {
  const wps = parseWaypoints("chezmoi\t/h/.local/share/chezmoi\nbad line\n");
  const list = merge(wps, ["/h/.local/share/chezmoi", "/h/Development/halo"], "/h");
  expect(list.map((x) => [x.kind, x.name, x.label])).toEqual([
    ["waypoint", "chezmoi", "~/.local/share/chezmoi"],
    ["repo", "halo", "~/Development/halo"],
  ]);
});

test("typed paths and fuzzy", () => {
  expect(typedPath("~/Development", "/h")).toBe("/h/Development");
  expect(typedPath("/tmp", "/h")).toBe("/tmp");
  expect(typedPath("halo", "/h")).toBe(null);
  expect(typedPath("C:\\Users\\me\\repo", "C:/Users/me")).toBe("C:/Users/me/repo");
  expect(typedPath("d:/work", "C:/Users/me")).toBe("d:/work");
  expect(typedPath("~/x", "C:/Users/me")).toBe("C:/Users/me/x");
  expect(fuzzy("~/Development/acme/storefront", "acstf")).toBe(true);
});

test("name matches rank before path matches", () => {
  const sweet = { name: "Storefront", label: "~/Development/acme/storefront" };
  const portal = { name: "Acme-Portal", label: "~/Development/acme/portal" };
  expect(score(portal, "acme")).toBe(0);
  expect(score(sweet, "acme")).toBe(3);
  expect(score(sweet, "zzz")).toBe(null);
});

import { splitPath, dirRows, tilde } from "./rank.js";

test("typed paths split into the folder to list and the name typed so far", () => {
  expect(splitPath("/h/Dev")).toEqual({ dir: "/h/", frag: "Dev" });
  expect(splitPath("/h/Development/")).toEqual({ dir: "/h/Development/", frag: "" });
  expect(splitPath("/")).toEqual({ dir: "/", frag: "" });
  expect(tilde("/h/x", "/h")).toBe("~/x");
  expect(tilde("/hx", "/h")).toBe("/hx");
});

test("subfolders complete like a shell: prefix, then contains, then fuzzy; hidden on a dot", () => {
  const names = ["notes", "Development", ".config", "dev-tools", "Desktop"];
  const rows = dirRows(names, new Set(["dev-tools"]), "/h/", "dev", "/h");
  expect(rows.map((r) => [r.name, r.kind])).toEqual([["Development", "dir"], ["dev-tools", "repo"]]);
  expect(rows[0].label).toBe("~/Development");
  expect(dirRows(names, new Set(), "/h/", "", "/h").map((r) => r.name)).toEqual(["notes", "Development", "dev-tools", "Desktop"]);
  expect(dirRows(names, new Set(), "/h/", ".c", "/h").map((r) => r.name)).toEqual([".config"]);
  expect(dirRows(names, new Set(), "/h/", "dsk", "/h").map((r) => r.name)).toEqual(["Desktop"]);
});
