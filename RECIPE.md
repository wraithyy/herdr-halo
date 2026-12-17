# Halo

A dark, sci-fi agent console for Herdr on macOS: a blurred translucent window, a tree of
spaces as cards with their Claude Code agents (goal, status, context, prompt-cache TTL),
an agent dock with the session's brief, context split, activity and cache, and a dev dock
with the branch's merge request, review queue and every space's dev servers. Each pane wears a
HUD strip that shows when its agent is processing, waiting on you, or idle.

![Halo](preview.png)

## What you see

Left to right, 8 px padding and gaps, translucent `chrome` (`#11111bc4`) panels with 1 px
teal-tinted borders (`#00e8c624`), radius 10-12, accent `#00e8c6`, built-in theme `ink`
with the Catppuccin Mocha palette inline in the layout's `colors` (no theme file), window
blur on, own title bar with macOS traffic lights at 18,16.

- **Sidebar** (280 px): brand row (46 px, drags the window): the HALO mark (accent picker),
  the agent count, a waypoint button (only when the waypoint mod is installed), Tidy up and
  `+` (new space). The list starts right under it; with no spaces it says how to add one.
  - Each space is a heading, not a box: folder glyph (accent when shown) and name in 14 px
    semibold over a hairline (accent for the shown space), its branch only when shown. Its MR
    (`!23` + pipeline glyph) and first port (`:5173 +1`) sit in the heading as small badges.
    Worktree actions are in its right-click menu.
  - Worktrees belong to their repo, never a space of their own:
    - an open one is a branch row inside the repo (branch glyph and name, accent while
      shown), its agents under it;
    - every repo's heading has a `⎇ N` badge (N: worktrees nobody has open); a click on it
      lists them (one click opens one) with `+ New worktree` (Herdr's worktree dialog).
      Selecting a space never unfolds anything by itself, so the list doesn't jump;
    - a worktree whose repo has no space stands in for the repo (its name, branch beside);
    - a closed worktree whose branch is merged (or whose upstream is gone) says `merged` and
      gets an × that runs `git worktree remove` (no --force: one with changes stays).
    Git is read again as soon as a space opens or closes.
  - Each agent is one line: its halo, the task, the cache TTL (dim, amber or red when it
    is about to go cold). The halo is a ring around the program's glyph (Claude, Codex, ...):
    the arc is the context used, the color its status; a satellite orbits it while it works,
    a second halo pulses while it waits. Only a waiting agent gets a second line (its
    question, amber). Running subagents follow, one dim line each. Hover tells the rest.
  - Agents waiting on you also lead the list in an amber "Waiting on you" panel (with their
    space and a count); they stay in their own space too, tinted amber. An agent that
    finished while you were away (done) is tinted green with its next step ("→ …"); an idle
    one stays bright while its prompt cache is warm and fades once it is cold (no cache: after
    an hour). A space where every agent went cold folds itself. `alt-1..9` jumps
    to the agents in this order.
  - Footer: Usage, two small rings (5h and 7d) with their % and reset countdowns, and session cost.
- **Tab bar** (40 px, drags the window), from left:
  - an amber `! N WAITING` chip when agents wait;
  - the space as a heading: folder (or branch) glyph in accent, name over its branch, closed
    by a divider, so it never reads as a tab;
  - tab pills (agent tabs with a small halo and the title's first words, hideable); a close
    `×` shows on hover, in a slot kept reserved so the pill never changes width;
  - `+` right after the tabs (menu: new terminal, new Claude, new task, openr);
  - on the right: the Agent / Dev / Files / Diff switch (one "on" look for all), Collie as a
    phone icon with a status dot (green: phone live, amber: an agent waits), agent tabs,
    sidebar.
- **Panes**: each with a 26 px HUD header (see below), radius 10, teal focus border.
- **Agent dock** (400 px, right), foldable sections in one or two columns (layout icon at
  the bottom):
  - head: the agent's halo (40 px), its goal, and one line: program · status · model ·
    cache TTL · hit %.
  - Your move, right under the head and the loudest block: what the agent needs from you
    (where-am-i's "waiting on you", else its next step), "then: <next>" under it. Amber and
    clickable (reply) while the agent is blocked, accent once it stopped; hidden while it
    works. The pane header shows the same as `YOUR MOVE` when the agent is idle.
  - Brief: what the agent is doing.
  - Context: % inside a halo ring, used of total, the three biggest categories (accent
    shades, the rest gray) with their top entries, the rest behind "more".
  - Activity: your steps, newest first: each prompt heads a tinted block (the last one in
    accent, "Your last step"), the agent's events after it follow in order (last 5, "N
    earlier" above them). Tags dim except edit and error.
  - Changes: one line, `N files +a −d`.
- **Dev dock** (380 px):
  - Git: this branch (branch, pipeline pill, the MR title, merge state in words, Review
    with Claude and Open buttons; without an MR, Create MR opens the provider's form); the
    review queue and your MRs, grouped by project, each MR with its age and pipeline glyph
    (untouched for a month: dimmed). The shown
    space's project comes first, tinted and marked `this space`; its branch's MR says
    `this branch`.
  - DEV: SERVERS of every space (the shown one first; each row names its project, the folder
    its terminal is in), and OTHER APPS on dev ports with a warning.

## How it behaves

- **Pane header**: led by the agent's halo ring (16 px; arc = context, satellite while
  working) and the state in sentence case, context % on the right.
  - **working**: `Working`, a slow scanner beam sweeping the strip (6 s, stepped alpha
    slices), the agent's current message and a mm:ss clock.
  - **blocked**: a solid amber `Waiting on you` chip, an amber edge bar, a slower amber sweep
    and the question, which is clickable and opens the reply dialog.
  - **done** / **idle**: `Done` / `Idle`, or `Your move` with what you should do next, and
    the cache TTL (amber under 5 minutes).
  - Tree: the same ring per agent (see Sidebar).
- **Clicks**:
  - A space switches to it. Its chevron folds the card.
  - An agent focuses it.
  - Right-click opens a menu:
    - agent: show, peek, reply, pin, rename, interrupt, kill;
    - port: open, copy URL, stop;
    - MR: open, copy, review with Claude;
    - tab: Herdr's tab menu;
    - space: Herdr's space menu.
- **Docks**: the agent dock shows by itself for a focused agent. The dev dock is toggled by
  hand and works without Claude.
- **Dialogs** (popups):
  - new space: waypoints and repos under the usual code folders, fuzzy-filtered; a typed path
    (`~/`, `/`) completes like a shell: the folder's subfolders (repos marked) filtered by
    what you typed, Tab goes into the selected one (also from a repo or waypoint), Enter opens.
    Clicking a plain folder goes into it (double-click opens); a repo or waypoint opens on
    click; the › at the end of every row goes into it;
  - new task (`cmd-shift-t`): a git worktree `task/<slug>` and a new space with Claude
    given the prompt;
  - quick reply (`cmd-shift-j`): every waiting agent, its screen tail and an input;
  - repo scripts (`cmd-shift-r`): package.json, Makefile and justfile.
  - tidy up (`cmd-shift-backspace`): merged worktrees nobody has open and quiet spaces
    (nothing working, waiting or serving, unchanged for 4 hours) come checked; agents idle
    for 4 hours come unchecked (closing ends the session). Enter tidies.
- A toast fires when a branch pipeline finishes; a failed one's click starts Claude on it
  ("Fix with Claude", also in the dev dock while it is failed).
- The MR menu offers "Review in a worktree" when a space works on that repo: the MR's head
  is fetched into `review/mr-N` (or `pr-N`), checked out in a worktree and opened as a space
  with Claude reviewing.
- The agent dock head shows Compact (sends `/compact`) once context reaches 80 % and the
  agent is not working.

## Built from

- `layouts/halo.json`, a row:
  - `sidebar` column: `brand` and `tree` blocks (halo, roles `brand` and `tree`);
  - `work` column:
    - `tabs` block (role `tabs`);
    - `work-body` row: `main` (`{tab:"active"}` with pane header mod `halo-pane`, reveal
      always), `dock` (role `dock`, hidden), `devdock` (role `devdock`, hidden), `side`
      stack with the shipped `files` and `changes`.
- `mods/halo`: one mod, roles chosen by `props.role`.
  - `tree.js`, `tabs.js`, `dock.js`, `agent.js`, `changes.js`, `servers.js`, `git.js`.
  - `parse.js` holds the pure helpers and has bun tests.
  - The tab bar copy polls ports (`lsof`, `ps`, every 10 s) and git (`glab` / `gh`, every
    60 s) and publishes `shared("halo.servers")` and `shared("halo.git")`.
  - Docks show and hide with edge-triggered `layout.show` / `layout.hide`.
  - Prefs and folds live in `shared("halo.prefs")` and `shared("halo.fold")`.
- `mods/halo-reporter/report.py` (Python stdlib):
  - Claude Code hooks parse the transcript incrementally.
  - The statusline publishes its JSON.
  - Both land as terminal labels `halo.status`, `halo.context`, `halo.activity` and
    `halo.cache` via `hc label`.
- `mods/halo-pane` (pane header), `halo-menu` (right-click menus), `halo-reply`,
  `halo-task`, `halo-space`, `halo-scripts` (overlays with `mod.json` overlay specs, opened
  with `mod.open`).
- Herdr functions: `agents`, `terminals` (labels, report, records), `panes`, `spaces`,
  `focused`, `shared` / `setShared`, `openOverlay`, `run`, `exec`, `hc`, `notify`,
  `setAgentOrder`.
- Programs run: `git`, `lsof`, `ps`, `glab`, `gh`, `hc`, `open`, `osascript` (clipboard), `kill`.
  On Windows (`window().platform`), `mods/halo/os.js` swaps them for `powershell`
  (`Get-NetTCPConnection`, `Win32_Process`, `Set-Clipboard`), `rundll32 url.dll` and
  `taskkill /F`; `mods/halo-menu/os.js` is a copy (mods can't import across folders).
  The tab bar draws minimize / maximize / close where `window().buttons`.

## Watch out

- Network: GIT calls GitLab and GitHub only through the user's logged-in `glab` / `gh`.
  Nothing reads tokens.
- Files: the reporter reads only the local transcript and statusline JSON, and writes
  labels and `~/.cache/halo/`.
- `hc run --bg` called from a mod never resolves (the child keeps the pipe). Don't spawn
  long-lived programs from a mod with `exec`.
- `hc send` won't type into a blocked agent without `--force`.
- `bg()` takes flat colours only, so the beam is built from alpha-stepped slices.
- Children must be elements; filter out nulls.
- A space's `folder` is where its first terminal started (often `~`). The repo comes from
  its panes' live folders.
- `glab`'s default host may not be the logged-in one; it is read from `glab auth status`.
- `keys.json`: keep alt-arrows out of the `terminal` section. It outranks `layout:*`.
- A symlinked `themes/*.json` is not picked up, which is why the palette lives in the
  layout. Herdr also doesn't watch symlink targets: `touch -h` the layout and mod links after edits.
- The goal / doing / waiting / next summary needs the where-am-i Claude Code mod (optional).
  Without it BRIEF falls back to the session name and the agent's message (marked AUTO).

## Done when

- `herdr-app check` passes for every mod.
- `herdr-app do layout.switch '{"name":"halo"}'` shows the layout and `herdr-app status`
  reports no errors.
- After one Claude prompt in a Herdr tab:
  - `hc get <t> --json` lists the `halo.*` labels;
  - focusing it opens the agent dock with CONTEXT and ACTIVITY filled;
  - the pane header shows PROCESSING while it works and AWAITING INPUT while it asks.
- A dev server started in a tab shows up as a port under its space.
- `python3 -I mods/halo-reporter/test_report.py` and `bun test mods/` pass.
