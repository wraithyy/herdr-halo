// Pure helpers for halo, free of herdr imports so bun can test them.

// numstat lines are "added<TAB>removed<TAB>path"; binary files report "-".
export function parseChanges(numstat, porcelain) {
  const files = new Map();
  for (const line of (numstat ?? "").split("\n")) {
    const [add, del, ...rest] = line.split("\t");
    const path = rest.join("\t");
    if (!path) continue;
    files.set(path, { path, add: add === "-" ? 0 : Number(add) || 0, del: del === "-" ? 0 : Number(del) || 0, kind: "M" });
  }
  for (const line of (porcelain ?? "").split("\n")) {
    if (line.startsWith("?? ")) {
      const path = line.slice(3);
      files.set(path, { path, add: 0, del: 0, kind: "?" });
    } else if (line.length > 3 && (line[0] === "D" || line[1] === "D")) {
      const path = line.slice(3);
      if (files.has(path)) files.set(path, { ...files.get(path), kind: "D" });
    }
  }
  return [...files.values()].sort((a, b) => b.add + b.del - (a.add + a.del));
}

// `lsof -nP -iTCP -sTCP:LISTEN -Fpcn`: "p<pid>", "c<command>", then "n<addr>:<port>" per fd.
export function parseListeners(text) {
  const out = [];
  const seen = new Set();
  let pid = null;
  let cmd = "";
  for (const line of (text ?? "").split("\n")) {
    if (line.startsWith("p")) { pid = Number(line.slice(1)); cmd = ""; }
    else if (line.startsWith("c")) cmd = line.slice(1);
    else if (line.startsWith("n") && pid) {
      const port = Number(line.slice(line.lastIndexOf(":") + 1));
      const key = `${pid}:${port}`;
      if (port && !seen.has(key)) { seen.add(key); out.push({ pid, cmd, port }); }
    }
  }
  return out.sort((a, b) => a.port - b.port);
}

// `ps -Ao pid=,ppid=` -> Map pid -> ppid.
export function parseParents(text) {
  const parents = new Map();
  for (const line of (text ?? "").split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid) parents.set(pid, ppid);
  }
  return parents;
}

// Ports dev servers usually take; a listener there outside every space is worth a warning
// (another app answering on :3000 is how a check "passes" against the wrong server).
// Ephemeral range: tools (Claude Code's IDE bridge, browsers) listen there, dev servers don't.
export const EPHEMERAL_FROM = 49152;

export const DEV_PORTS = new Set([3000, 3001, 3002, 3003, 4000, 4200, 4321, 5173, 5174, 6006, 8000, 8080, 8081, 8888, 9000]);

// owners: Map terminal pid -> { terminal, space }. Walks each listener's parent chain to
// the shell of a herdr terminal. Returns { bySpace: {space: [listener]}, foreign: [listener] }.
export function attribute(listeners, parents, owners) {
  const bySpace = {};
  const foreign = [];
  for (const l of listeners) {
    if (l.port >= EPHEMERAL_FROM) continue;
    let pid = l.pid;
    let owner = null;
    for (let hops = 0; pid && hops < 64 && !owner; hops++) {
      owner = owners.get(pid) ?? null;
      pid = parents.get(pid);
    }
    if (owner?.space) (bySpace[owner.space] ??= []).push({ ...l, terminal: owner.terminal, cwd: owner.cwd ?? null });
    // Started from a Herdr terminal without a space label: ours, just unplaced; not "foreign".
    else if (!owner && DEV_PORTS.has(l.port)) foreign.push(l);
  }
  return { bySpace, foreign };
}

// git remote URL -> { host, path } for https (with or without user@) and scp-style ssh.
export function parseRemote(url) {
  const u = (url ?? "").trim();
  let m = u.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i);
  if (!m) m = u.match(/^(?:[^@]+@)?([^:/]+):(.+?)(?:\.git)?\/?$/);
  return m ? { host: m[1].toLowerCase(), path: m[2] } : null;
}

// `glab auth status` -> hosts with a working login.
export const loggedInHosts = (text) => [...(text ?? "").matchAll(/Logged in to (\S+)/g)].map((m) => m[1]);

// A self-hosted GitLab need not say "gitlab" in its name: a host glab is logged in to counts.
export const providerOf = (host, gitlabHosts = []) =>
  (host === "github.com" ? "github" : host?.includes("gitlab") || gitlabHosts.includes(host) ? "gitlab" : null);

// A pipeline that was running and now isn't is worth a toast; anything else is not.
const ACTIVE = new Set(["created", "waiting_for_resource", "preparing", "pending", "running", "IN_PROGRESS", "QUEUED", "PENDING"]);
export function pipelineFinished(before, after) {
  return Boolean(before && after && ACTIVE.has(before) && !ACTIVE.has(after));
}

// GitHub statusCheckRollup -> one GitLab-like pipeline status.
export function rollupStatus(checks) {
  const list = Array.isArray(checks) ? checks : [];
  if (!list.length) return null;
  const states = list.map((c) => c.conclusion || c.state || c.status || "");
  if (states.some((s) => /FAILURE|ERROR|TIMED_OUT|CANCELLED|ACTION_REQUIRED/i.test(s))) return "failed";
  if (states.some((s) => /PENDING|QUEUED|IN_PROGRESS|EXPECTED/i.test(s) || s === "")) return "running";
  return "success";
}

// MRs by project, in first-seen order. ref is "group/sub/project!23" (GitLab) or "#12".
export function groupByProject(list) {
  const groups = new Map();
  for (const mr of list ?? []) {
    const path = String(mr.ref ?? "").replace(/[!#]\d+$/, "") || "other";
    const parts = path.split("/");
    if (!groups.has(path)) groups.set(path, { path, name: parts.pop(), parent: parts.join("/"), items: [] });
    groups.get(path).items.push(mr);
  }
  return [...groups.values()];
}

// Left padding of the tab bar: on macOS with an own title bar, the traffic lights sit over it
// when the sidebar is hidden (same rule as the shipped tabs mod, less the layout's padding).
export function lightsPadding({ w, root, sidebar, zoom }) {
  if (w?.platform !== "macos" || w.titlebar !== "none" || w.fullscreen || !root?.traffic_lights) return 10;
  const covered = (root.traffic_lights[0] + 64) / (zoom || 1) - (root.padding ?? 0);
  return Math.max(10, covered - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0));
}

// `git rev-parse --path-format=absolute --show-toplevel --git-dir --git-common-dir` ->
// { top, worktree, main }: a linked worktree has its own git dir apart from the common one,
// and its main checkout is the folder holding that common .git.
export function parseRevParse(stdout) {
  const [top, gitDir, common] = (stdout ?? "").trim().split("\n").map((s) => s.trim());
  if (!top || !gitDir || !common) return null;
  const worktree = gitDir !== common;
  return { top, worktree, main: worktree ? common.replace(/\/\.git\/?$/, "") : top };
}

// GitLab pipelines (newest first) -> latest status per MR ("!12", from merge request
// pipelines) and per branch ("branch:<name>").
export function pipelinesByRef(list) {
  const out = {};
  for (const p of list ?? []) {
    const mr = /^refs\/merge-requests\/(\d+)\/head$/.exec(p?.ref ?? "");
    const key = mr ? `!${mr[1]}` : p?.ref ? `branch:${p.ref}` : null;
    if (key && !(key in out)) out[key] = p.status;
  }
  return out;
}

// Spaces in order, each linked worktree tucked under the open space of its main checkout.
// infoOf(id) -> { top, worktree, main } or null. Orphan worktrees stay roots.
export function nestWorktrees(list, infoOf) {
  const mainOf = new Map();
  for (const s of list) {
    const i = infoOf(s.id);
    if (i && !i.worktree && !mainOf.has(i.top)) mainOf.set(i.top, s.id);
  }
  const parentOf = (s) => {
    const i = infoOf(s.id);
    return i?.worktree ? mainOf.get(i.main) ?? null : null;
  };
  return list.filter((s) => !parentOf(s))
    .map((s) => ({ space: s, children: list.filter((c) => parentOf(c) === s.id) }));
}

// Activity (oldest first) -> turns, newest turn first: each of your prompts with what the
// agent did after it, in order. Events before the first prompt form a turn without one.
export function groupTurns(entries) {
  const turns = [];
  for (const e of entries ?? []) {
    if (e?.k === "prompt" || turns.length === 0) turns.push({ prompt: e?.k === "prompt" ? e : null, events: [] });
    if (e?.k !== "prompt") turns[turns.length - 1].events.push(e);
  }
  return turns.reverse();
}

// `git worktree list --porcelain` -> the linked worktrees with a branch: [{ path, branch }].
// Leaves out the main checkout, detached or prunable ones, Claude Code's own subagent
// worktrees (.claude/worktrees, short-lived) and anything under a temp folder.
export function parseWorktrees(text, mainTop) {
  const out = [];
  for (const block of String(text ?? "").split(/\n\s*\n/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1];
    if (!path || !branch || path === mainTop || /^prunable/m.test(block)) continue;
    if (/\/\.claude\/worktrees\//.test(path) || /^\/(private\/)?tmp\//.test(path)) continue;
    out.push({ path, branch });
  }
  return out;
}

// Branches whose work is done: merged into the default branch (`git branch --merged`), or
// whose upstream is gone (`for-each-ref … %(upstream:track)` says "[gone]": the remote
// branch was deleted, as GitLab and GitHub do after a squash merge). Local knowledge only:
// it is as fresh as the last `git fetch --prune`.
export function doneBranches(mergedText, refsText) {
  const done = new Set(String(mergedText ?? "").split("\n").map((s) => s.replace(/^[*+]?\s*/, "").trim()).filter(Boolean));
  for (const line of String(refsText ?? "").split("\n")) {
    const m = /^(\S+)\s+\[gone\]$/.exec(line.trim());
    if (m) done.add(m[1]);
  }
  return done;
}
