// bun test mods/halo/parse.test.js
import { expect, test } from "bun:test";
import { parseChanges, lightsPadding } from "./parse.js";

test("changes merge numstat with untracked and deleted files, biggest first", () => {
  const numstat = "3\t1\tsrc/a.ts\n40\t0\tsrc/big.ts\n-\t-\tlogo.png\n0\t12\told.ts\n";
  const porcelain = " M src/a.ts\n?? notes.md\n D old.ts\n";
  expect(parseChanges(numstat, porcelain)).toEqual([
    { path: "src/big.ts", add: 40, del: 0, kind: "M" },
    { path: "old.ts", add: 0, del: 12, kind: "D" },
    { path: "src/a.ts", add: 3, del: 1, kind: "M" },
    { path: "logo.png", add: 0, del: 0, kind: "M" },
    { path: "notes.md", add: 0, del: 0, kind: "?" },
  ]);
});

import { parseListeners, parseParents, attribute } from "./parse.js";

test("listeners are parsed, deduped per pid and port, sorted", () => {
  const lsof = "p707\ncControlCenter\nf10\nn*:7000\nf11\nn*:7000\nf12\nn*:5000\np900\ncnode\nf20\nn127.0.0.1:5173\nf21\nn[::1]:5173\n";
  expect(parseListeners(lsof)).toEqual([
    { pid: 707, cmd: "ControlCenter", port: 5000 },
    { pid: 900, cmd: "node", port: 5173 },
    { pid: 707, cmd: "ControlCenter", port: 7000 },
  ]);
});

test("the Windows snapshot (PowerShell, IPv4 and IPv6 per socket) parses the same", () => {
  const ps = "p900\ncnode\nn0.0.0.0:5173\np900\ncnode\nn:::5173\np4\ncSystem\nn0.0.0.0:445\n";
  expect(parseListeners(ps)).toEqual([
    { pid: 4, cmd: "System", port: 445 },
    { pid: 900, cmd: "node", port: 5173 },
  ]);
  expect([...parseParents("900 850\n850 0\n")]).toEqual([[900, 850], [850, 0]]);
});

test("a server is owned by the space of the terminal up its parent chain", () => {
  const parents = parseParents("  900   850\n  850   800\n  800     1\n  950     1\n  707     1\n");
  const owners = new Map([[800, { terminal: "t5", space: "spA", cwd: "/src/shop/apps/web" }]]);
  const listeners = [
    { pid: 900, cmd: "node", port: 5173 },
    { pid: 950, cmd: "next-server", port: 3000 },
    { pid: 707, cmd: "ControlCenter", port: 5000 },
    { pid: 900, cmd: "2.1.331", port: 59255 },
  ];
  expect(attribute(listeners, parents, owners)).toEqual({
    bySpace: { spA: [{ pid: 900, cmd: "node", port: 5173, terminal: "t5", cwd: "/src/shop/apps/web" }] },
    foreign: [{ pid: 950, cmd: "next-server", port: 3000 }],
  });
});

import { parseRemote, providerOf, pipelineFinished, rollupStatus, loggedInHosts } from "./parse.js";

test("remotes in every common shape", () => {
  expect(parseRemote("https://gitlab.example.com/group/sub/repo.git")).toEqual({ host: "gitlab.example.com", path: "group/sub/repo" });
  expect(parseRemote("https://user@gitlab.example.com/group/repo.git")).toEqual({ host: "gitlab.example.com", path: "group/repo" });
  expect(parseRemote("git@github.com:me/dotfiles.git")).toEqual({ host: "github.com", path: "me/dotfiles" });
  expect(parseRemote("ssh://git@gitlab.example.com:2222/a/b.git")).toEqual({ host: "gitlab.example.com", path: "a/b" });
  expect(parseRemote("")).toBe(null);
  expect(providerOf("gitlab.example.com")).toBe("gitlab");
  expect(providerOf("github.com")).toBe("github");
});

test("pipeline toasts only on running -> finished", () => {
  expect(pipelineFinished("running", "failed")).toBe(true);
  expect(pipelineFinished("pending", "success")).toBe(true);
  expect(pipelineFinished("success", "success")).toBe(false);
  expect(pipelineFinished(undefined, "failed")).toBe(false);
  expect(rollupStatus([{ conclusion: "SUCCESS" }, { state: "PENDING" }])).toBe("running");
  expect(rollupStatus([{ conclusion: "FAILURE" }])).toBe("failed");
  expect(rollupStatus([{ conclusion: "SUCCESS" }])).toBe("success");
});

test("logged-in glab hosts", () => {
  const out = "gitlab.com\n  x No token\ngitlab.example.com\n  \u2713 Logged in to gitlab.example.com as me (/x/config.yml)\n";
  expect(loggedInHosts(out)).toEqual(["gitlab.example.com"]);
  const two = `${out}git.acme.io\n  \u2713 Logged in to git.acme.io as me (/x/config.yml)\n`;
  expect(loggedInHosts(two)).toEqual(["gitlab.example.com", "git.acme.io"]);
});

test("a self-hosted GitLab is known by glab's login, not its name", () => {
  expect(providerOf("git.acme.io")).toBe(null);
  expect(providerOf("git.acme.io", ["git.acme.io"])).toBe("gitlab");
  expect(providerOf("github.com", ["git.acme.io"])).toBe("github");
});

import { groupByProject } from "./parse.js";

test("MRs group by project, first-seen order", () => {
  const list = [
    { id: "!3", ref: "acme/web/monorepo!3" },
    { id: "!4", ref: "acme/tools/skynet!4" },
    { id: "!9", ref: "acme/web/monorepo!9" },
  ];
  expect(groupByProject(list).map((g) => [g.name, g.parent, g.items.map((m) => m.id)])).toEqual([
    ["monorepo", "acme/web", ["!3", "!9"]],
    ["skynet", "acme/tools", ["!4"]],
  ]);
});

test("tab bar clears the macOS window buttons only when the sidebar is hidden", () => {
  const w = { platform: "macos", titlebar: "none", fullscreen: false };
  const root = { traffic_lights: [18, 16], padding: 8 };
  expect(lightsPadding({ w, root, sidebar: { hidden: true, size: { px: 280 } }, zoom: 1 })).toBe(74);
  expect(lightsPadding({ w, root, sidebar: { hidden: false, size: { px: 280 } }, zoom: 1 })).toBe(10);
  expect(lightsPadding({ w: { ...w, fullscreen: true }, root, sidebar: { hidden: true }, zoom: 1 })).toBe(10);
  expect(lightsPadding({ w: { ...w, platform: "linux" }, root, sidebar: { hidden: true }, zoom: 1 })).toBe(10);
});

import { parseRevParse, pipelinesByRef, nestWorktrees } from "./parse.js";

test("rev-parse tells a linked worktree from a main checkout", () => {
  expect(parseRevParse("/r/app\n/r/app/.git\n/r/app/.git\n")).toEqual({ top: "/r/app", worktree: false, main: "/r/app" });
  expect(parseRevParse("/w/app/task-x\n/r/app/.git/worktrees/task-x\n/r/app/.git\n"))
    .toEqual({ top: "/w/app/task-x", worktree: true, main: "/r/app" });
  expect(parseRevParse("")).toBeNull();
});

test("pipelines keep the newest status per MR and per branch", () => {
  expect(pipelinesByRef([
    { ref: "refs/merge-requests/12/head", status: "running" },
    { ref: "main", status: "success" },
    { ref: "refs/merge-requests/12/head", status: "failed" },
    { ref: "main", status: "failed" },
  ])).toEqual({ "!12": "running", "branch:main": "success" });
});

test("worktrees nest under their open main checkout, orphans stay roots", () => {
  const info = {
    a: { top: "/r/app", worktree: false, main: "/r/app" },
    b: { top: "/w/app/x", worktree: true, main: "/r/app" },
    c: { top: "/w/lib/y", worktree: true, main: "/r/lib" },
  };
  const tree = nestWorktrees([{ id: "b" }, { id: "a" }, { id: "c" }, { id: "d" }], (id) => info[id] ?? null);
  expect(tree.map((n) => [n.space.id, n.children.map((c) => c.id)])).toEqual([["a", ["b"]], ["c", []], ["d", []]]);
});

import { groupTurns } from "./parse.js";

test("activity groups into turns, newest first, events in order", () => {
  const e = (k, d) => ({ k, d });
  const turns = groupTurns([e("read", "a"), e("prompt", "p1"), e("edit", "b"), e("reply", "c"), e("prompt", "p2"), e("run", "d")]);
  expect(turns.map((x) => [x.prompt?.d ?? null, x.events.map((y) => y.d)])).toEqual([
    ["p2", ["d"]], ["p1", ["b", "c"]], [null, ["a"]],
  ]);
  expect(groupTurns([])).toEqual([]);
});

import { parseWorktrees } from "./parse.js";

test("worktree list keeps linked worktrees with a branch", () => {
  const text = [
    "worktree /r/app\nHEAD a\nbranch refs/heads/main",
    "worktree /w/app/fix\nHEAD b\nbranch refs/heads/fix/login",
    "worktree /r/app/.claude/worktrees/agent-1\nHEAD c\nbranch refs/heads/feat/x",
    "worktree /private/tmp/scratch/wt\nHEAD d\ndetached",
    "worktree /w/app/gone\nHEAD e\nbranch refs/heads/gone\nprunable gitdir file points to non-existent location",
  ].join("\n\n") + "\n";
  expect(parseWorktrees(text, "/r/app")).toEqual([{ path: "/w/app/fix", branch: "fix/login" }]);
  expect(parseWorktrees("", "/r")).toEqual([]);
});

import { doneBranches } from "./parse.js";

test("done branches: merged ones and ones whose upstream is gone", () => {
  const merged = "* main\n  fix/old\n+ wt/merged\n";
  const refs = "main \nfeat/live [ahead 2]\nfix/squashed [gone]\n";
  expect([...doneBranches(merged, refs)].sort()).toEqual(["fix/old", "fix/squashed", "main", "wt/merged"]);
  expect(doneBranches("", "").size).toBe(0);
});
