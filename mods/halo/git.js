// GIT: merge requests / pull requests and pipelines through the user's own glab and gh
// logins (no tokens here). The tab bar copy polls every 60 s and publishes
// shared("halo.git"); the dev dock and the tree read it. Network failures (VPN off) are
// stored as errors and shown dim, never as toasts.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run, spaces, panes, shared, setShared, notify, settings, home } from "herdr";
import { MONO, openMenu, prefs, setPrefs, folded, toggleFold } from "./lib.js";
import { parseRemote, providerOf, pipelineFinished, rollupStatus, loggedInHosts, groupByProject, parseRevParse, pipelinesByRef, parseWorktrees, doneBranches } from "./parse.js";
import { openUrl } from "./os.js";

export const GIT_POLL_MS = 60000;
const TIMEOUT = { timeout: 8000 };

const json = (r) => { try { return r?.code === 0 ? JSON.parse(r.stdout) : null; } catch { return null; } };
// null when the command failed (cannot start, non-zero exit: VPN off, no auth).
const run_ = async (cmd, args, cwd) => {
  const r = await exec(cmd, args, { ...TIMEOUT, cwd }).catch(() => null);
  return r?.code === 0 ? r : null;
};

function shapeMr(m) {
  return {
    id: `!${m.iid}`, ref: m.references?.full ?? `!${m.iid}`, title: m.title, url: m.web_url,
    branch: m.source_branch, status: m.detailed_merge_status ?? m.merge_status, draft: Boolean(m.draft),
    notes: m.user_notes_count ?? 0, author: m.author?.username ?? null, updated: m.updated_at ?? null,
  };
}

async function gitlabSpace(folder, remote, branch) {
  const project = encodeURIComponent(remote.path);
  const host = ["--hostname", remote.host];
  const [mrs, pipes] = await Promise.all([
    run_("glab", ["api", ...host, `projects/${project}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}`], folder),
    run_("glab", ["api", ...host, `projects/${project}/pipelines?ref=${encodeURIComponent(branch)}&per_page=1`], folder),
  ]);
  if (!mrs && !pipes) return { error: "gitlab unreachable" };
  const mr = json(mrs)?.[0];
  const p = json(pipes)?.[0];
  return { mr: mr ? shapeMr(mr) : null, pipeline: p ? { status: p.status, url: p.web_url } : null };
}

async function githubSpace(folder) {
  const r = await exec("gh", ["pr", "view", "--json", "number,title,url,isDraft,reviewDecision,statusCheckRollup,headRefName"], { ...TIMEOUT, cwd: folder }).catch(() => null);
  if (!r) return { error: "github unreachable" };
  // gh exits non-zero both offline and when the branch has no PR; only the latter says so.
  if (r.code !== 0) return /no pull requests found/i.test(r.stderr) ? { mr: null, pipeline: null } : { error: "github unreachable" };
  const pr = json(r);
  if (!pr) return { mr: null, pipeline: null };
  return {
    mr: { id: `#${pr.number}`, ref: `#${pr.number}`, title: pr.title, url: pr.url, branch: pr.headRefName,
      status: (pr.reviewDecision || "").toLowerCase().replace(/_/g, " ") || "open", draft: pr.isDraft, notes: 0 },
    pipeline: { status: rollupStatus(pr.statusCheckRollup), url: pr.url },
  };
}

// A space's own folder is where its first terminal started (often ~); its panes' live
// folders say where the work is. Active tab first, focused pane first.
function candidateFolders(s, all) {
  const order = [...(s.tabs ?? [])].sort((a, b) => Number(b.active) - Number(a.active)).map((tab) => tab.id);
  const mine = all.filter((p) => order.includes(p.tab) && p.cwd)
    .sort((a, b) => order.indexOf(a.tab) - order.indexOf(b.tab) || Number(b.focused) - Number(a.focused));
  return [...new Set([...mine.map((p) => p.cwd), s.folder].filter(Boolean))].slice(0, 4);
}

async function repoOf(s, all) {
  for (const folder of candidateFolders(s, all)) {
    const r = await run_("git", ["-C", folder, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"]);
    const local = parseRevParse(r?.stdout);
    if (local) return { folder, local };
  }
  return null;
}

// An ssh remote may name a Host alias from the user's ssh config (git@gitlab-work:group/app):
// `ssh -G` resolves it to the real hostname without connecting. Asked once per alias.
const sshHosts = new Map();
async function realHost(host) {
  if (!host || host.includes(".")) return host;
  if (!sshHosts.has(host)) {
    const r = await run_("ssh", ["-G", host]);
    sshHosts.set(host, /^hostname (\S+)$/m.exec(r?.stdout ?? "")?.[1]?.toLowerCase() ?? host);
  }
  return sshHosts.get(host);
}

// Local facts (checkout, worktree, branch) come for any repo; MR and pipeline only for a
// remote on GitLab or GitHub.
async function spaceInfo(s, all, gitlabHosts) {
  if (s.machine) return null;
  const found = await repoOf(s, all);
  if (!found) return null;
  const { folder } = found;
  const [remoteR, branchR] = await Promise.all([
    run_("git", ["-C", folder, "remote", "get-url", "origin"]),
    run_("git", ["-C", folder, "branch", "--show-current"]),
  ]);
  const parsed = parseRemote(remoteR?.stdout);
  const remote = parsed ? { ...parsed, host: await realHost(parsed.host) } : null;
  const branch = branchR?.stdout.trim() || null;
  const local = { ...found.local, branch };
  const provider = providerOf(remote?.host, gitlabHosts);
  if (!remote || !branch || !provider) return local;
  const info = provider === "gitlab" ? await gitlabSpace(folder, remote, branch) : await githubSpace(folder);
  return { ...local, provider, host: remote.host, repo: remote.path, ...info };
}

// Pipelines of every open MR in the repos the spaces work on, one call per repo:
// { "host:path": { "!12" | "#12" | "branch:x": status } }.
async function projectPipelines(bySpace, previous = {}) {
  const repos = new Map();
  for (const g of Object.values(bySpace)) {
    if (g.provider && !g.error) repos.set(`${g.host}:${g.repo}`, g);
  }
  const entries = await Promise.all([...repos].map(async ([key, g]) => {
    if (g.provider === "gitlab") {
      const r = await run_("glab", ["api", "--hostname", g.host, `projects/${encodeURIComponent(g.repo)}/pipelines?per_page=50`]);
      return [key, r ? pipelinesByRef(json(r)) : null];
    }
    const r = await run_("gh", ["pr", "list", "-R", g.repo, "--state", "open", "--limit", "30", "--json", "number,statusCheckRollup"]);
    const list = json(r);
    return [key, list ? Object.fromEntries(list.map((p) => [`#${p.number}`, rollupStatus(p.statusCheckRollup)]).filter(([, st]) => st)) : null];
  }));
  // Offline: keep a repo's last known pipelines; repos no space works on drop out.
  return Object.fromEntries(entries.map(([key, v]) => [key, v ?? previous[key]]).filter(([, v]) => v));
}

// Every GitLab host glab is logged in to gets its own queues; each MR carries its host.
async function gitlabQueues(hosts, previous) {
  const per = await Promise.all(hosts.map((h) => gitlabHostQueues(h, previous?.gitlab?.[h])));
  return Object.fromEntries(hosts.map((h, i) => [h, per[i]]));
}

async function gitlabHostQueues(gitlabHost, previous) {
  const host = ["--hostname", gitlabHost];
  const tag = (m) => ({ ...shapeMr(m), host: gitlabHost });
  const user = json(await run_("glab", ["api", ...host, "user"]))?.username;
  const [reviews, mine] = await Promise.all([
    user ? run_("glab", ["api", ...host, `merge_requests?reviewer_username=${user}&state=opened&scope=all&per_page=20`]) : null,
    run_("glab", ["api", ...host, "merge_requests?scope=created_by_me&state=opened&per_page=20"]),
  ]);
  // Offline: keep the last good lists instead of wiping them.
  return {
    reviews: reviews ? (json(reviews) ?? []).map(tag) : previous?.reviews ?? [],
    mine: mine ? (json(mine) ?? []).map(tag) : previous?.mine ?? [],
  };
}

const PR_FIELDS = ["--state=open", "--limit=20", "--json", "number,title,url,repository,isDraft,author,updatedAt"];
const shapePr = (p) => ({
  id: `#${p.number}`, ref: `${p.repository?.nameWithOwner ?? ""}#${p.number}`, title: p.title, url: p.url,
  draft: Boolean(p.isDraft), author: p.author?.login, host: "github.com", updated: p.updatedAt ?? null,
});

let ghLogin = null; // gh's logged-in user, asked once
// To review: PRs that ask for my review, plus PRs others opened on my own repos
// (an outside contributor can't request a review, so theirs would never show).
async function githubQueues(previous) {
  if (ghLogin === null) ghLogin = json(await run_("gh", ["api", "user"]))?.login ?? "";
  if (!ghLogin) return previous?.github ?? { reviews: [], mine: [] };
  const [asked, onMine, mine] = await Promise.all([
    run_("gh", ["search", "prs", "--review-requested=@me", ...PR_FIELDS]),
    run_("gh", ["search", "prs", `--owner=${ghLogin}`, ...PR_FIELDS]),
    run_("gh", ["search", "prs", "--author=@me", ...PR_FIELDS]),
  ]);
  const seen = new Set();
  const reviews = asked || onMine
    // Bots (dependabot) on my repos would bury the people; a bot that asks me directly stays.
    ? [...(json(asked) ?? []), ...(json(onMine) ?? []).filter((p) => !p.author?.is_bot && !/\[bot\]$/.test(p.author?.login ?? ""))]
      .filter((p) => p.author?.login !== ghLogin && !seen.has(p.url) && seen.add(p.url))
      .map(shapePr)
    : previous?.github?.reviews ?? [];
  return { reviews, mine: mine ? (json(mine) ?? []).map(shapePr) : previous?.github?.mine ?? [] };
}

async function queues(gitlabHosts, previous) {
  const [gitlab, github] = await Promise.all([gitlabQueues(gitlabHosts, previous), githubQueues(previous)]);
  const all = [...Object.values(gitlab), github];
  return { gitlab, github, reviews: all.flatMap((q) => q.reviews), mine: all.flatMap((q) => q.mine) };
}

let polling = false;
let again = false; // asked while a poll ran: run once more after it
let authHosts = null; // glab's logged-in hosts, asked once

export async function pollGit() {
  if (polling) { again = true; return; }
  polling = true;
  try {
    do { again = false; await pollGitOnce(); } while (again);
  } finally { polling = false; }
}

// Each repo's linked worktrees, keyed by its main checkout: { "/r/app": [{ path, branch, done }] }.
// done: its branch is merged into origin's default branch or its upstream is gone.
async function worktreesOf(bySpace) {
  const mains = [...new Set(Object.values(bySpace).map((g) => g.main).filter(Boolean))];
  const lists = await Promise.all(mains.map(async (main) => {
    const [r, merged, refs] = await Promise.all([
      run_("git", ["-C", main, "worktree", "list", "--porcelain"]),
      run_("git", ["-C", main, "branch", "--merged", "origin/HEAD", "--format=%(refname:short)"]),
      run_("git", ["-C", main, "for-each-ref", "--format=%(refname:short) %(upstream:track)", "refs/heads"]),
    ]);
    const done = doneBranches(merged?.stdout, refs?.stdout);
    return [main, r ? parseWorktrees(r.stdout, main).map((w) => ({ ...w, done: done.has(w.branch) })) : []];
  }));
  return Object.fromEntries(lists);
}

// Review in its own worktree: fetch the MR's head into review/<mr-N|pr-N>, check it out in a
// worktree next to the others, open it as a space with Claude reviewing. Your own checkout
// stays as it is. Needs a space on that repo (tg.main).
export async function reviewInWorktree(tg) {
  const n = String(tg.id).replace(/\D/g, "");
  const branch = `review/${tg.github ? "pr" : "mr"}-${n}`;
  const ref = tg.github ? `pull/${n}/head` : `refs/merge-requests/${n}/head`;
  const raw = String(settings()?.worktrees?.directory ?? "~/.herdr/worktrees");
  const base = raw === "~" || raw.startsWith("~/") ? `${home()}${raw.slice(1)}` : raw;
  const path = `${base}/${tg.main.split("/").pop()}/${branch.replace("/", "-")}`;
  const fail = (what, r) => notify({ title: `Review worktree: ${what} failed`, body: (r?.stderr || "").trim().slice(0, 200), level: "error", timeout: 12000 });
  const fetched = await exec("git", ["-C", tg.main, "fetch", "origin", `+${ref}:${branch}`], { timeout: 60000 }).catch(() => null);
  if (fetched?.code !== 0) return fail("fetch", fetched);
  // Reuse the worktree when this MR was reviewed before (the fetch above updated its branch).
  const exists = await exec("git", ["-C", path, "rev-parse", "--git-dir"]).catch(() => null);
  if (exists?.code !== 0) {
    const added = await exec("git", ["-C", tg.main, "worktree", "add", path, branch], { timeout: 30000 }).catch(() => null);
    if (added?.code !== 0) return fail("worktree add", added);
  }
  run("space.new", { folder: path, argv: ["claude"], focus: true,
    task: `Review this merge request and report findings: ${tg.url}. Its branch is checked out here (${branch}).` });
}

// The task given to Claude for a failed pipeline, and where to start it.
export function fixPipeline(spaceId) {
  const g = gitOf(spaceId);
  if (!g?.pipeline?.url) return;
  const cli = g.provider === "github" ? "gh run view --log-failed" : "glab ci view / glab ci trace";
  run("tab.new", { space: spaceId, argv: ["claude"], name: "fix pipeline", focus: true,
    task: `The pipeline for branch ${g.branch} failed: ${g.pipeline.url}. Find the failing job, read its log (${cli}), find the cause and fix it. Explain before pushing.` });
}

async function pollGitOnce() {
  const list = spaces();
  const all = panes();
  // glab prints auth status on stderr; the default host need not be a logged-in one.
  if (authHosts === null) {
    const auth = await exec("glab", ["auth", "status"], TIMEOUT).catch(() => null);
    authHosts = loggedInHosts(`${auth?.stdout ?? ""}${auth?.stderr ?? ""}`);
  }
  const results = await Promise.all(list.map((s) => spaceInfo(s, all, authHosts).catch(() => null)));
  const bySpace = {};
  list.forEach((s, i) => { if (results[i]) bySpace[s.id] = results[i]; });
  const gitlabHosts = [...new Set([...authHosts,
    ...Object.values(bySpace).filter((x) => x.provider === "gitlab" && !x.error).map((x) => x.host)])];
  const before = shared("halo.git") ?? {};
  const [q, pipes, worktrees] = await Promise.all([queues(gitlabHosts, before), projectPipelines(bySpace, before.pipelines), worktreesOf(bySpace)]);
  const next = { bySpace, ...q, pipelines: pipes, worktrees };
  const toasted = new Set();
  for (const [id, info] of Object.entries(bySpace)) {
    const was = before.bySpace?.[id]?.pipeline?.status;
    const now = info.pipeline?.status;
    if (!now) continue;
    // Several spaces on one repo and branch share a pipeline: one toast.
    const key = `${info.repo}@${info.branch}`;
    if (pipelineFinished(was, now) && !toasted.has(key)) {
      toasted.add(key);
      const ok = now === "success";
      // A failed toast offers the fix: a click starts Claude on it (main.js "fix-pipeline").
      if (!ok) setShared("halo.failedSpace", id);
      notify({ title: `Pipeline ${ok ? "passed" : now}`, body: `${info.repo.split("/").pop()} · ${info.branch}${ok ? "" : " · click to fix with Claude"}`,
        level: ok ? "success" : "error", timeout: ok ? 5000 : 15000, ...(ok ? {} : { action: { name: "halo.fix-pipeline" } }) });
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(before)) setShared("halo.git", next);
}

const PIPE_COLOR = (t, s) => ({ success: t.done, failed: t.blocked, canceled: t.dim, skipped: t.dim, manual: t.ansi3 }[s] ?? t.working);

export function gitOf(spaceId) {
  return shared("halo.git")?.bySpace?.[spaceId] ?? null;
}

export function worktreesOfRepo(main) {
  return shared("halo.git")?.worktrees?.[main] ?? [];
}

// Pipeline status as a small pill: glyph + word, tinted with its color.
const PIPE_WORD = { success: "passed", failed: "failed", running: "running", pending: "pending", created: "queued",
  canceled: "canceled", skipped: "skipped", manual: "manual" };
const RUNNING = new Set(["running", "pending", "created", "preparing", "waiting_for_resource"]);
function pipeGlyph(t, status) {
  const color = PIPE_COLOR(t, status);
  return RUNNING.has(status)
    ? svg("mods/workspace-chrome/spinner.svg").size(9).text_color(color).spin(1200)
    : status === "success" ? svg("mods/workspace-chrome/check.svg").size(9).text_color(color)
      : status === "failed" ? svg("mods/workspace-chrome/x.svg").size(9).text_color(color)
        : div().size(5).rounded(3).bg(color);
}

export function pipePill(t, status, { compact = false } = {}) {
  const color = PIPE_COLOR(t, status);
  const glyph = pipeGlyph(t, status);
  return h_flex().flex_none().h(16).px(compact ? 4 : 6).gap(4).items_center().rounded(4).bg(`${color}1f`)
    .child(glyph)
    .when(!compact, (el) => el.child(div().font_family(MONO).text_size(10).text_color(color).child(PIPE_WORD[status] ?? status)));
}

// Tree: a badge in the space's heading, the MR number and its pipeline glyph.
export function treeGitBadge(t, spaceId) {
  const g = gitOf(spaceId);
  if (!g || g.error || (!g.mr && !g.pipeline?.status)) return null;
  const status = g.pipeline?.status;
  return h_flex().id(`git-${spaceId}`).flex_none().h(20).px(5).gap(4).items_center().rounded(4).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .tooltip(`${g.mr ? `${g.mr.ref}: ${g.mr.title}` : `No MR on ${g.branch}`}${status ? ` · pipeline ${PIPE_WORD[status] ?? status}` : ""}`)
    .on_click(() => openUrl(g.mr?.url ?? g.pipeline.url))
    .when(Boolean(g.mr), (el) => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu("mr", { id: g.mr.id, url: g.mr.url }); })
      .child(div().font_family(MONO).text_size(10).text_color(t.muted).child(g.mr.id)))
    .when(!g.mr, (el) => el.child(svg("mods/workspace-chrome/git-compare.svg").size(10).text_color(t.dim)))
    .when(Boolean(status), (el) => el.child(pipeGlyph(t, status)));
}

// Sentence-case actions; the primary one is filled, the other a ghost.
const smallButton = (t, id, label, onClick, primary = false) => div().id(id).h(26).px(10).rounded(6).flex().items_center().cursor_pointer()
  .border(1).border_color(primary ? t.input : t.border).when(primary, (el) => el.bg(t.hover))
  .text_size(11.5).text_color(primary ? t.foreground : t.muted)
  .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(onClick).child(label);

// Age of an ISO date in one unit ("5m", "3h", "4d", "2w", "7mo", "2y"); empty when unknown.
const ageMs = (iso) => { const ms = Date.parse(iso ?? ""); return Number.isFinite(ms) ? Math.max(0, Date.now() - ms) : null; };
function since(iso) {
  const ms = ageMs(iso);
  if (ms == null) return "";
  const m = ms / 60000;
  const [n, u] = m < 60 ? [m, "m"] : m < 1440 ? [m / 60, "h"] : m < 20160 ? [m / 1440, "d"]
    : m < 86400 ? [m / 10080, "w"] : m < 525600 ? [m / 43200, "mo"] : [m / 525600, "y"];
  return `${Math.max(1, Math.floor(n))}${u}`;
}
const STALE_MS = 30 * 24 * 3600 * 1000;

// A queue row: number, title, then fixed columns so rows line up: age, pipeline glyph.
// The MR of the shown branch gets an accent dot; the tooltip carries author and project.
function mrRow(t, mr, key, here) {
  const status = pipelineOf(mr);
  const mine = Boolean(here?.branch) && mr.branch === here.branch;
  // Untouched for a month: still listed, but it shouldn't pull the eye.
  const stale = (ageMs(mr.updated) ?? 0) > STALE_MS;
  const tip = [mr.ref, mr.author ? `by ${mr.author}` : null, mr.updated ? `updated ${since(mr.updated)} ago` : null,
    status ? `pipeline ${PIPE_WORD[status] ?? status}` : null].filter(Boolean).join(" · ");
  return h_flex().id(`${key}-${mr.ref}`).h(28).pl(16).pr(6).gap(8).items_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(t.hover)).tooltip(tip).on_click(() => openUrl(mr.url))
    .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu("mr", mrTarget(mr)); })
    .child(div().w(6).flex_none().child(mine ? div().size(6).rounded(3).bg(t.accent) : div()))
    .child(div().w(40).flex_none().font_family(MONO).text_size(10).text_color(mine ? t.accent : t.dim).child(mr.id))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(mr.draft || stale ? t.dim : t.foreground)
      .child(mr.draft ? `Draft · ${mr.title.replace(/^draft:\s*/i, "")}` : mr.title))
    .child(div().w(30).flex_none().flex().justify_end().font_family(MONO).text_size(10).text_color(t.dim).child(since(mr.updated)))
    .child(div().w(12).flex_none().flex().justify_center().when(Boolean(status), (el) => el.child(pipeGlyph(t, status))));
}

// One block per project: its name with its group path, then its MRs. The header folds it;
// right-click hides the project everywhere. The shown space's project sits on a tint.
function projectBlock(t, g, key, hideKey, here, host) {
  const id = `p:${key}:${hideKey}`;
  const isFolded = folded(id);
  const current = Boolean(here) && hideKey === here.key;
  return v_flex().gap(1)
    .when(current, (el) => el.py(4).rounded(8).bg(`${t.accent}0d`))
    .child(h_flex().id(id).h(26).px(4).gap(7).items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => toggleFold(id))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu("project", { key: hideKey }); })
      .child(chevron(t, isFolded))
      .child(div().flex_none().text_size(12.5).font_semibold().text_color(current ? t.accent : t.foreground).child(g.name))
      .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(10).text_color(t.dim).child(current ? "this space" : g.parent))
      .when(Boolean(host), (el) => el.child(div().flex_none().font_family(MONO).text_size(10).text_color(t.dim).child(host)))
      .child(div().flex_none().w(18).flex().justify_end().font_family(MONO).text_size(10).text_color(t.muted).child(String(g.items.length))))
    .when(!isFolded, (el) => el.children(g.items.map((mr) => mrRow(t, mr, key, current ? here : null))));
}

// What the MR menu needs, plus the local checkout of its repo (for "Review in a worktree")
// when some space works on that repo.
function mrTarget(mr) {
  const key = projectKey(mr);
  const local = Object.values(shared("halo.git")?.bySpace ?? {}).find((g) => g.provider && `${g.host}:${g.repo}` === key);
  return { id: mr.id, url: mr.url, main: local?.main ?? null, github: mr.host === "github.com" };
}

const chevron = (t, isFolded) => svg(`mods/workspace-chrome/chevron-${isFolded ? "right" : "down"}.svg`).size(9).flex_none().text_color(t.dim);
const projectKey = (mr) => `${mr.host ?? ""}:${String(mr.ref ?? "").replace(/[!#]\d+$/, "")}`;
// Latest pipeline of an MR: by MR pipeline first, else by its source branch.
function pipelineOf(mr) {
  const p = shared("halo.git")?.pipelines?.[projectKey(mr)];
  return p?.[mr.id] ?? (mr.branch ? p?.[`branch:${mr.branch}`] : null) ?? null;
}
// The shown space's repo and branch, to pick out its project and MR in the queues.
function hereOf() {
  const space = spaces().find((s) => s.active);
  const g = space ? gitOf(space.id) : null;
  return g?.provider ? { key: `${g.host}:${g.repo}`, branch: g.branch } : null;
}
const hiddenSet = () => new Set(prefs().hiddenProjects ?? []);
// Hidden projects count nowhere, the summaries included.
const visible = (list) => { const h = hiddenSet(); return list.filter((mr) => !h.has(projectKey(mr))); };

// Projects of every host in one flat list, the shown space's first. A host tag stands in
// for a host level (GitHub, GitLab, or the GitLab's name when there are several).
// Hidden projects are left out, with a line to bring them back.
function byProject(t, list, key) {
  const hosts = [...new Set(list.map((mr) => mr.host ?? ""))];
  const gitlabs = hosts.filter((h) => h !== "github.com").length;
  const hostTag = hosts.length < 2 ? null : (h) => (h === "github.com" ? "GitHub" : gitlabs > 1 ? h : "GitLab");
  const hidden = hiddenSet();
  const here = hereOf();
  const groups = hosts.flatMap((h) => groupByProject(list.filter((mr) => (mr.host ?? "") === h)).map((g) => ({ ...g, host: h })));
  const shown = groups.filter((g) => !hidden.has(projectKey(g.items[0])))
    .sort((a, b) => (projectKey(b.items[0]) === here?.key) - (projectKey(a.items[0]) === here?.key));
  const hiddenHere = groups.length - shown.length;
  return v_flex().gap(6)
    .children(shown.map((g) => projectBlock(t, g, key, projectKey(g.items[0]), here, hostTag?.(g.host))))
    .when(hiddenHere > 0, (el) => el.child(div().id(`unhide-${key}`).h(22).px(4).flex().items_center().cursor_pointer()
      .text_size(11.5).text_color(t.dim).hover((s) => s.text_color(t.foreground))
      .tooltip("Show every hidden project again")
      .on_click(() => setPrefs({ hiddenProjects: [] }))
      .child(`${hiddenHere} hidden project${hiddenHere === 1 ? "" : "s"} · show`)));
}

// Where to open a new MR / PR for a branch, in the browser (nothing is created here).
function newMrUrl(g) {
  const b = encodeURIComponent(g.branch);
  return g.provider === "github"
    ? `https://github.com/${g.repo}/compare/${b}?expand=1`
    : `https://${g.host}/${g.repo}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${b}`;
}

const MERGE_WORD = { mergeable: "ready to merge", can_be_merged: "ready to merge", approved: "approved",
  "review required": "review required", "changes requested": "changes requested", not_approved: "needs approval",
  ci_must_pass: "waits for CI", discussions_not_resolved: "open threads", draft_status: "draft", conflict: "has conflicts",
  broken_status: "has conflicts", need_rebase: "needs rebase", checking: "checking" };
const MERGE_OK = new Set(["mergeable", "can_be_merged", "approved"]);

// GIT › This branch: the shown space's branch, its MR / PR and pipeline, and what to do.
export function mrSection(t) {
  const space = spaces().find((s) => s.active);
  const g = space ? gitOf(space.id) : null;
  if (!g?.provider) return null;
  const kind = g.provider === "github" ? "PR" : "MR";
  const where = g.provider === "github" ? "GitHub" : "GitLab";
  if (g.error) {
    return { summary: "offline", body: div().text_size(11.5).text_color(t.dim).child(`${where} didn't answer. On the VPN?`) };
  }
  const status = g.pipeline?.status;
  // Only when it failed: the one moment the button is worth its place.
  const fix = status === "failed" ? smallButton(t, "pipe-fix", "Fix with Claude", () => fixPipeline(space.id), true) : null;
  const branchLine = h_flex().gap(7).items_center()
    .child(svg("mods/workspace-chrome/git-branch.svg").size(12).flex_none().text_color(t.dim))
    .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11.5).text_color(t.muted).child(g.branch))
    .when(Boolean(status), (el) => el.child(div().id("pipe-open").flex_none().cursor_pointer().tooltip("Open the pipeline")
      .on_click(() => openUrl(g.pipeline.url)).child(pipePill(t, status))));
  if (!g.mr) {
    return {
      summary: status ? `no ${kind} · ${PIPE_WORD[status] ?? status}` : `no ${kind}`,
      summaryColor: status ? PIPE_COLOR(t, status) : null,
      body: v_flex().gap(10).child(branchLine)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().text_size(12.5).text_color(t.dim).child(`No ${kind} for this branch yet.`))
          .when(Boolean(fix), (el) => el.child(fix))
          .child(smallButton(t, "mr-create", `Create ${kind}`, () => openUrl(newMrUrl(g)), !fix))),
    };
  }
  const merge = MERGE_WORD[g.mr.status] ?? (g.mr.status || "").replace(/_/g, " ");
  const facts = [merge, g.mr.draft ? "draft" : null, g.mr.notes > 0 ? `${g.mr.notes} note${g.mr.notes === 1 ? "" : "s"}` : null].filter(Boolean);
  const body = v_flex().gap(10)
    .child(branchLine)
    .child(v_flex().gap(4)
      .child(h_flex().gap(8).items_start()
        .child(div().flex_none().pt(2).font_family(MONO).text_size(11.5).text_color(t.dim).child(g.mr.id))
        .child(div().flex_1().min_w(0).text_size(14).font_medium().text_color(t.foreground).child(g.mr.title)))
      .when(facts.length > 0, (el) => el.child(h_flex().gap(6).items_center()
        .children(facts.map((f, i) => div().text_size(11.5)
          .text_color(i === 0 && MERGE_OK.has(g.mr.status) ? t.done : t.dim).child(i ? `· ${f}` : f))))))
    .child(h_flex().gap(8)
      .when(Boolean(fix), (el) => el.child(fix))
      .child(smallButton(t, "mr-review", "Review with Claude", () => run("tab.new",
        { argv: ["claude"], name: `review ${g.mr.id}`, task: `Review this merge request and report findings: ${g.mr.url}` }), !fix))
      .child(smallButton(t, "mr-open", `Open in ${where}`, () => openUrl(g.mr.url))));
  return { summary: `${g.mr.id}${status ? ` · ${PIPE_WORD[status] ?? status}` : ""}`, summaryColor: status ? PIPE_COLOR(t, status) : null, body };
}

export function reviewsSection(t) {
  const list = shared("halo.git")?.reviews ?? [];
  if (!list.length) return null;
  const n = visible(list).length;
  return { summary: `${n} waiting`, summaryColor: n ? t.ansi3 : null, body: byProject(t, list, "rev") };
}

export function mineSection(t) {
  const list = shared("halo.git")?.mine ?? [];
  if (!list.length) return null;
  return { summary: `${visible(list).length} open`, body: byProject(t, list, "mine") };
}
