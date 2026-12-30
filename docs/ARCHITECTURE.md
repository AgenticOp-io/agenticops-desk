# Architecture

How AgenticOps Desk is built, for anyone changing it. Rules for agents working in this repo are in [`AGENTS.md`](../AGENTS.md). Security reasoning is in [SECURITY.md](./SECURITY.md). Cloud agents and the phone app have their own references: [CLOUD-AGENTS.md](./CLOUD-AGENTS.md) and [MOBILE.md](./MOBILE.md).

## Overview

An Electron app with three layers:

```
Renderer (React, src/)            the window; no Node access
   │  window.desk.*  (electron/preload.ts)
Main process (electron/)          state, secrets, git, agent runs
   │
   ├─ Claude Code engine ── agent SDK ── Claude Code binary
   ├─ Direct engine ─────── provider APIs (Claude API, OpenAI-compatible, Ollama)
   ├─ git and gh ────────── project repos, sync repository
   ├─ Fleet server (fleet.ts) ──── [Enterprise] superadmin HTTP server for cloud agents
   └─ %APPDATA%\AgenticOps Desk   all app data
```

**Local-first by default.** The desk runs locally on your machine. Claude Code and git tools work in your project folder. You work in this window; nothing happens in the cloud without you asking.

**Enterprise: cloud agents (opt-in).** When enabled, this desk becomes the superadmin for remote agents (Linux, Windows, macOS). It never connects to them: it writes signed jobs to a git repository's agent-jobs branch, agents poll it and push signed results back, and each agent uses its own Claude API key. Agents run only AI jobs—they take prompts, run them via Claude, and send results back. The cloud has no human UI: you work in the desk window, and cloud agents just execute. The cloud system is off by default and requires explicit setup.

Nothing is written into a project folder by the app itself. Chats, transcripts and briefings stay in app data or the prompt.

## Main process modules

| Module | Role |
|---|---|
| `main.ts` | Window, tray, IPC handlers, workspace watcher, startup and timers |
| `preload.ts` | The renderer's whole API |
| **Engines** | |
| `claude.ts` | Claude Code runs: streaming, approvals, tool hooks, resume after restart |
| `capsules.ts` | Verified run records per chat (Intelligence Shorthand IS-T3), fed into the handoff brief; dropped when their files change. Also the running chat summaries the Summaries model writes after each run |
| `localModel.ts` | Local notes model: downloads llama.cpp's `llama-server` and the GGUF chosen in Settings (`localModelId`: brief notes, more detail, code heavy, or none) from Ollama's registry into `userData/llama`. Ready only when `/v1/models` lists that model. The installer's box leaves `local-model-setup.json`, which the first normal start consumes. Also a second server on port 11438 for background jobs (`withJobModel`: one job at a time, its own model under `llama/jobs`, stopped after five idle minutes or low memory) |
| `recall.ts`, `recallCore.ts` | The `recall` tool: keyword and vector search over every chat's masked exchanges. Vectors from `nomic-embed-text` on the GPU machine, or the local job server |
| `memoryBrain.ts`, `memoryBrainCore.ts` | Memory Writer: every half hour reads quiet chats (via `chatPieces` in `recall.ts`) and suggests memory edits, shown in Settings › Memory. Ollama or the GPU tunnel when they have a big enough model, else `qwen3:4b-instruct` on the job server |
| `gpuLedger.ts`, `pure/gpuLedger.ts` | GPU ledger (`gpu-ledger.json`): chats (`gpu_reserve`/`gpu_release`/`gpu_status` on the ops server, `gpu_mb` on `start_chat`), the Learner and the Writer reserve GPU MB per target before using it. Refuses over the per-worker cap (chats only) or past capacity (`GPU_CAPACITY_MB`, plus `local` from `nvidia-smi`). Holds end on the chat's `done`, close_worker, chat delete; a restart keeps only the Learner's. `gpu-train.sh`'s foreign-process check stays as the backstop |
| `resourceGuard.ts` | Memory and CPU cap for that server: refuses to start without 3 GB spare, two threads, idle priority off the app's cores, and stops the server if free RAM drops under 1.5 GB. Python opened by the agent, the terminal, or a check is capped at two threads, kept off the app's cores, and stopped when memory is low, the window freezes, or the app quits |
| `claudeBinary.ts` | Finds or downloads the agent SDK and the binary for this computer; installers carry neither |
| `direct.ts` | Own agent loop and tools for API providers |
| `directMcp.ts` | MCP servers for Direct runs: config from `.mcp.json` and `~/.claude.json`, start, list tools, call, idle stop |
| `worktrees.ts` | A chat's own git worktree and branch: create, merge back, remove |
| `providers.ts` | Provider presets and encrypted keys |
| `autoRoute.ts` | The Auto model. Watches events through `setSendFilter` in `claude.ts` |
| `team.ts` | Manager chats. Gives a manager's Claude Code runs the in-process `desk` tools (`setToolServers` in `claude.ts`), watches workers through `onChatEvent`, and asks the window to start or message workers (`team:start`, `team:send`), so a worker is an ordinary chat. A manager may also be given other repos (project ids) to start workers in. Vibe mode keeps re-prodding a manager with plan steps left until `managerStuck` (`pureFeatures.ts`) says it is stuck. Saved in `team.json` |
| `opsTools.ts`, `opsTriage.ts`, `imageVision.ts`, `imageGen.ts` | The in-process `ops` tools every chat gets: local triage of a read-only git or gh command, image-to-text (local vision first), and image generation through OpenAI, then Gemini, then xAI, then Cloudflare Workers AI (an added AI whose address is a Cloudflare account), with style presets from `pure/imagePrompt.ts` (file to `userData/images`) |
| `contentBrief.ts`, `canvasRender.ts`, `pure/content.ts`, `pure/canvasPage.ts` | Content making. `content_brief` (`briefFor`) returns the format rules, the project's `house-style.md` memory note and a look from `pickLook` (8 candidates, the farthest from the last 10; each part chosen by Thompson sampling over like/dislike counts; `palette` solves OKLCH lightness for contrast). Looks and likes live in `userData/content/<hash of the project memory folder>.json`. `show_canvas` adds the design kit (`withKit`) and then `renderCanvas` loads the page in a hidden, offline window (`withCanvasPage`, shared with the PDF/PNG export), runs `CANVAS_PROBE_JS` to measure text boxes, pages (`.page`) and `data-role` counts, and returns JPEG previews plus `canvasIssues` to the agent |
| `main/layout.ts`, `pure/layout.ts` | The agent's layout tools on the `ops` server (`desk_layout`, `desk_chat`, `desk_project`, `desk_panel`). `askLayout` checks the request (`layoutProblem`; `openFileProblem` keeps files inside a project and refuses key files; `addProjectProblem` refuses the app data folder), sends `layout:do` to the main window and waits for `layout:done`. `runLayout` in `App.tsx` runs it with the same handlers the mouse uses, so order, hidden and expanded state go to `settings.json` and chat changes to `library.json` the usual way. Deleting a chat and trashing a folder keep their confirmations. Claude Code engine only: Direct does not get the `ops` tools |
| `activityLog.ts` | Append-only log of runs, tool and git operations, approvals and errors: labels and outcomes only. Shown in Settings → Activity log |
| `quickEdit.ts`, `review.ts`, `briefing.ts` | Quick edit and autocomplete, Second opinion, catch-up and morning briefings |
| **Permissions and safety** | |
| `gate.ts`, `allows.ts` | Folder trust and the commands that still ask |
| `orders.ts` | Standing orders and protected paths |
| `redact.ts`, `privacy.ts` | Finding secrets, the placeholder vault, Privacy Mode |
| `credentials.ts`, `credentialHelpers.ts` | Saved logins and the helper programs |
| **Data** | |
| `library.ts` | Projects and chats. Every `library.json` change goes through `withLibrary` |
| `jsonStore.ts` | `writeJsonAtomic`, serialized writes |
| `settings.ts` | `settings.json`, normalized on load |
| `memory.ts`, `memoryPath.ts` | Memory folders and the system-prompt addendum |
| `crashLog.ts`, `crashLogCore.ts` | Crash log: `logCrash` (Electron wiring) calls `appendCrash` in the core, which writes `crash-log.jsonl` in userData (secrets masked, home as `~`, 100 entries / 30 days); `exportCrashLog` copies it to `logs/<host>/crash.jsonl` in the sync repo during `doSync` unless `crashLogsOff`; `readCrashLogs` feeds Settings → Sync |
| `deskSync.ts` | Sync, repository creation, linking and cloning repos |
| `cursor.ts`, `cursorConvert.ts`, `cursorLink.ts`, `cursor-plugin/` | Cursor import, conversion, and archive integration |
| `ideImport.ts` | Claude Code terminal sessions and VS Code chats into the library |
| **Other** | |
| `features.ts` | `run` and `runGit`, git panel, terminal, project docs, update check |
| `plugins.ts` | `claude plugin` commands |
| `watch.ts`, `provenance.ts` | Log watches, and which chat changed which file |
| `patcher.ts`, `tarMember.ts` | Signed code patches, and the full setup checked against the signed manifest |
| `pureFeatures.ts` | Logic with no Electron dependency, so plain Node can unit test it. `staysInside` reads the disk to follow links |
| `fleet.ts`, `fleetCore.ts` | **Cloud agents (enterprise feature, off by default).** This desk is the superadmin: it runs an HTTPS server (default port 7377) where remote agents (`agent/agentd.mjs` on Linux, Windows, or macOS) pair using a secure code and receive jobs. Agents run only AI jobs—they take prompts from the desk, run them via Claude API, and send results back. The cloud has no human UI; you work in the desk window. Users can pair phones or browsers by redeeming one-time codes to submit jobs to the cloud. Every agent model call uses this desk's Claude API key and is metered per job. `fleetCore.ts` is the testable state logic (no Electron). `agentd.mjs` is bundled into `main.js` with `?raw` and served at `/agent.mjs` |

The renderer's main files: `App.tsx` (sidebar, chat pane, settings), `Composer.tsx`, `Conversation.tsx`, `Dock.tsx`, `Canvas.tsx` (the Canvas popup, this same page opened with `?canvas=<chatId>`; shows what the agent's `show_canvas` tool sent, sandboxed; the document lives in `canvas/<chatId>.json` through `electron/canvas.ts` and syncs with the chat in `deskSync.ts`; PDF and PNG via `canvas:export` in `main/windows.ts`; the page shell is `canvasShell` in `electron/pure/canvasPage.ts`), `ActivityLog.tsx`, `CodePane.tsx`, `Windowed.tsx` (virtualized sidebar), `SyncSettings.tsx`, `SavedLogins.tsx`, `PrivacySettings.tsx`, `Plugins.tsx`, `Help.tsx`.

`boot/boot.mjs` is the packaged entry point. It chooses between the installed code and a patch, and falls back if a patch fails to open a window.

`build/installer.nsh` adds the Windows setup's three pages (where chats live, importing Cursor and other tools, and the local Summaries model) and only writes `install-choices.json`; sign-in and the local model happen in the app on first start.

## App data

All under `%APPDATA%\AgenticOps Desk`, or `AGENTICOPS_DESK_DATA` when set.

| Path | Contents | Synced |
|---|---|---|
| `library.json` | Projects, chat rows, deletions, merges | As `projects.json`, `chats.json`, `deleted.json`, `project-merges.json` |
| `threads\<id>.json` | Each chat's messages | Hidden copy |
| `settings.json` | Preferences | Portable subset |
| `memory\` | Global and organization memory | Yes |
| `credentials.json`, `providers.json`, `privacy-vault.json` | Encrypted secrets | No |
| `resources.json` | Encrypted list of what the user has (accounts, servers, GPUs); no secret values | No |
| `bin\`, `run\` | Login helpers, one-time secret files | No |
| `sync-config.json`, `desk-sync\` | Sync address and its working clone | n/a |
| `allows.json` | Folder trust | No |
| `claude-sessions.json`, `direct\` | Engine session state and Direct history | No |
| `activity.jsonl` | Activity log: labels and outcomes only, no prompts or secrets (`activityLog.ts`) | No |
| `usage.json` | Tokens and cost per day, source and model (60 days), plus the last plan-limit reading (`usageLog.ts`) | No |
| `capsules.json` | Verified run records per chat (last 12) | No |
| `chat-summaries.json` | Running summary per chat and how many turns it covers | No |
| `local-model-setup.json` | Left by the setup's local-model box; the next normal start deletes it and runs `setupLocalModel` | No |
| `recall\` | Recall's vectors (`vectors.bin`) | No |
| `memory-brain.json`, `memory-brain-decisions.jsonl`, `memory-trash\` | Writer suggestions waiting for you, every keep/edit/skip, and notes deleted by a kept suggestion | No |
| `models/ranker.bin` | The Reader's query ranker (768x768 float32), trained nightly by `scripts/eval/rank-train.py` on the GPU machine from those decisions and chat turns; `recall.ts` reloads it when it changes. Synced through the `desk-models` branch (`modelSync.ts`), not the chat sync | No |
| `gpu-ledger.json` | Who holds how many MB on which GPU (`gpuLedger.ts`) | No |
| `claude-code\` | Downloaded agent SDK (`sdk.mjs`) and binary, per SDK version | No |
| `orders\`, `watches.json`, `provenance.json` | Standing orders, log watches, file origins | No |
| `cursor-archive\`, `cursor-converted.json`, `cursor-import.json` | Cursor import state | Partly, by Cursor mode |
| `backups\` | `library.json` and settings copies taken before cleanups | No |
| `install-choices.json` | The setup's answers until the app has applied them (flags already done are cleared) | No |
| `worktrees\`, `worktrees.json` | Chats' own worktrees, and which chat has which | No |
| `mcp-approvals.json` | Project MCP servers the user allowed, by folder and exact entry | No |
| `tools-import.json` | When Claude Code and VS Code chats were last imported | No |
| `fleet.json` | Cloud agents: superadmin ID, paired agents, users, the last 2000 jobs. Tokens only as sha256 hashes | No |

Project memory lives in Claude Code's folder: `~/.claude/projects/<encoded-path>/memory`. `memory.ts` also regenerates `chats-index.md` and `chats-train.jsonl` there from the newest 300 chats (`writeChatIndex`). A session records its memory addendum with the system prompt (`snapshot: true` in `claude.ts`), so a new memory reaches the chat at its next fresh session and doesn't change the cached prefix. `settings.maxWorkers` (1–20) caps a manager's running workers (`team.ts`). Project folders on disk are per computer.

## Key flows

### A message

1. `App.tsx` saves the thread, which joins the next batched sync, then calls the run IPC.
2. The run starts on the chat's engine, or through `autoRoute.ts`. Memory and standing orders go in the system prompt, through `privateAppend`.
3. Events stream back to the renderer as `ClaudeEvent`s: `status`, `tool`, `thinking`, `line`, `approval`, `changes`, `done`. Thinking is the model's reasoning, shown in the round and kept out of the text sent back on the next command.
4. The renderer saves the thread on a timer. Those saves stay on this computer until the next batched sync (`SYNC_BATCH_MS`, about 3 minutes), or until the app quits.

### Tool hooks (Claude Code engine)

In `claude.ts`, under `hooks`:

- **PreToolUse, Bash and PowerShell:** restore placeholders, block secret files, check logins (`approveLogins`), ask permission, fill logins (`fillCredentials`), then `wrapCommand`, so a failing command's output still goes through the scrub.
- **PreToolUse, edits:** apply protected paths, snapshot the file for undo, and restore placeholders.
- **PostToolUse, every tool:** scrub the output before the agent sees it.
- **Stop:** standing-order checks run when the run changed files. A failure blocks the finish and goes back with the output, up to `maxFixes` times.

`direct.ts` does the equivalent in `runPrivateTool` and `runTool`, and runs the same checks through `orderFeedback` before a turn with no tool calls ends.

### Folder boundary

`staysInside` in `pureFeatures.ts` resolves links and junctions with `realpath`. A file that doesn't exist yet is judged by its nearest existing parent. `resolveIn` in `direct.ts` and `inWorkspace` in `main.ts` use it, so the agent's file tools and the editor's IPC can't reach outside the folder through a link. `insideFolder` in `gate.ts` is a string check that only decides whether to ask; it stays free of Node.

### Steering a Direct run

A message sent while a Direct run is going sets `session.guide`. Nothing is aborted: the loop adds the guide as a user message before its next model call, after the reply and tool calls in progress finish. `session.abort` still stops the whole run.

### Own worktree

`worktrees.ts` runs `git worktree add` into `worktrees\<chat id>` on branch `desk/<id>`. `runFolder` in `main.ts` sends a chat's runs there when its worktree belongs to the folder the chat runs in. `runClaude` already starts a fresh session when the folder changes, with the chat's history. Merge commits in the worktree and runs `merge --no-ff` in the project folder, aborting on a conflict. `createWorktree(chat, folder, from)` branches from `from`'s HEAD (a manager's worktree) and stores it as `into`, the folder `mergeWorktree` and `unmergedWork` use instead of the project folder; `linkModules` junctions the main checkout's `node_modules` in (and lists it in `info/exclude`; `removeWorktree` unlinks it first). `team.ts` adds the manager tool `merge_worker` (merge, then `tsc` and `npm test`), `plan_done` refuses while a worker has unmerged work, and `retireWorker` keeps an unmerged worker on the roster. `canTouch` (reads) accepts any file under `worktrees\`; `fs:write` accepts only the open folder and the worktree of the chat the Code window is showing (the main window sends its chat id with `code:push`). `fleet.ts` keeps its `0.0.0.0` bind but caps `maxConnections` at 200, and an uncaught exception also shows a note in the title bar.

### MCP on Direct

`mcpToolsFor` in `directMcp.ts` merges user, project and local entries as Claude Code does. An entry from `.mcp.json` needs an approval, asked with the `login` gate so folder trust can't answer it, and remembered by a hash of folder, name and entry. Connections are cached per entry and closed after 15 minutes unused or at quit. Tools are named `mcp__server__tool` (`mcpToolName`), offered next to the built-in ones, and go through `allowed` like any tool; `readOnlyHint` tools pass in Plan mode.

### Install

1. The setup writes `install-choices.json` (`{"storage":"github"|"hybrid"|"local","importCursor":bool,"importTools":bool,"localModel":bool}`) and finishes. It never signs in, downloads or waits on the app.
2. After the first window loads, `firstRunSetup` in `main.ts` (background, not blocking) imports Cursor or writes the skip marker, imports other tools' chats, writes `local-model-setup.json` if a local model was asked for (the start-up code then runs `setupLocalModel` with progress in Settings), then rewrites the file with `afterFirstPass` so those steps don't repeat. For Git and Hybrid it runs `ensureGitHubLogin` (the sign-in console window; off Windows it asks for `gh auth login` in a terminal) and `chooseChatStorage`.
3. Progress and failures go to the `firstrun:status` channel and show as a toast with a **Retry** button (`firstrun:retry`). The file is removed only when storage is applied, so an unfinished setup is also retried on the next start.

### Handoff brief, capsules and summaries

A follow-up resumes its session while that is cheap: last turn within `RESUME_TTL_MS`, context up to `RESUME_MAX_TOKENS`, same model and Privacy Mode, last run not failed (`shouldHandOff` in `pureFeatures.ts`). Runs pass `snapshot: true`, so the system prompt is recorded once; rebuilt on resume it would miss the cache. Making a chat a manager starts a fresh session, because a recorded prompt ignores new instructions. Every other follow-up, and every Direct one, starts fresh without the transcript. `withBrief` in `claude.ts` builds the opening message. A review round and an interrupted run pass no history, so they keep the session. An interrupted run idle longer than `RESUME_TTL_MS` asks the user to send again.

1. `capsulesBrief` (`capsules.ts`) lists the chat's verified runs: a run whose checks (type check, tests, lint, build, commit) passed after its last edit leaves a capsule with the request, the outcome and the changed files' hashes. A capsule whose files have changed since is left out.
2. `ensureSummary` returns the chat's running summary when it covers every turn so far. Otherwise `summarizeRun` asks the Summaries model, or `direct:ollama:` plus `LOCAL_MODEL` when that setting is empty, to write one. The call gives up after 30 seconds. `withBrief` puts the summary first, labeled rough (the exact turns win), then `recentTurns` (`pureFeatures.ts`): the last 8 turns, user and assistant, word for word within 16,000 characters, placed last, right before the new message. Without a summary it leads with the first request (clipped) when that is not among the recent turns. The closing instruction says this is one conversation, so "it" and "that" mean the agent's last reply.
3. After each run, `refreshSummary` merges the new turns into the summary and shortens a long capsule outcome. Text goes through `scrubOutgoing` first. A failure keeps the plain brief. The Direct engine drops its saved message list on a follow-up and uses the same brief.
4. `chooseLearned` (`modelLearn.ts`) picks Sonnet or Opus for the chat from `model-learn.json` and one local call. A local recommendation still runs on Sonnet. A menu change away from the last pick is kept and counted, including an explicit local model. Auto skips this and tries the signed-in agent before any local model. `noteLearned` records the run’s model, a prompt prefix, and its cost when the run ends.
5. `paidPacket` (`gather.ts`) adds git status and a local summary to the prompt. A PostToolUse hook replaces a long read, search, or command result with `shrinkGatherResult`. Past `AUTO_COMPACT_TOKENS` of context the engine compacts in place (`autoCompactWindow`), which keeps background agents alive. Images go through `imagesToText` first. An empty reviewer setting uses the local model. Sonnet and the local model run at low effort. Opus does not.

### Local model setup

`setupLocalModel` in `localModel.ts`, one at a time, progress sent as `localModel:status`:

1. If `llama-server` is missing, download the CPU build for this computer into `userData/llama/server` and check its sha256 while it downloads.
2. If `model.gguf` is missing, download `LOCAL_MODEL` from `registry.ollama.ai` into `userData/llama/model.gguf` and check its sha256 while it downloads.
3. Start `llama-server` on `127.0.0.1:11434` with that file only when free RAM can hold the model and still leave 3 GB. It is not detached, and quit kills it. It runs at idle priority on at most two threads, off the app's first two CPU cores, with a small batch and no GPU. A watch stops it if free RAM falls under 1.5 GB, and a frozen window stops it immediately. Setup waits up to three minutes. The server is ready only when `GET /v1/models` lists `LOCAL_MODEL`. If something else is already on that port and does not list the model, setup stops and says so. A chat that wants a local completion does not wait on a cold start: it falls back, and the server keeps starting in the background only when the budget allows.
4. `pullProviderModels("ollama")`, then `patchSettings({ summarizer: "direct:ollama:<model>" })`.

### Saved login

`planCredentials` in `pureFeatures.ts` is the pure part. It turns a command naming logins into one that doesn't contain secrets, plus a list of variables to load. `fillCredentials` writes the one-time files and prepends the shell lines. `Vault.sealed` stops a saved value being filled in through a placeholder.

`credentials.ts` and `privacy.ts` import each other. Each only calls the other at run time, so this is safe, but don't add top-level calls across them.

### Sync

`doSync` in `deskSync.ts`, one at a time through `oneAtATime`:

1. `ensureRepo`: create or fix the clone, `fetch --prune`, pull. A non-chat clone facing an empty repository is renamed aside, not published. A pull that fails, or a rebase an older version left stopped, ends in `takeRemote`: reset to `origin/main`.
2. Merge settings, projects and merges. Link local repos, once per app run.
3. Merge chats (`mergeChats`), threads and memory. Threads in both places merge by message (`mergeThreads`); a thread goes up through `hideThreadForSync`.
4. Write sorted snapshots, so the files are the same whichever computer wrote them.
5. Commit, then push. Commits that are already there but not yet pushed go up too. On a rejected push, `takeRemote` and run steps 2–5 again, up to three times. Never force.

The clone is a snapshot built from this computer's library, threads and memory, which stay where they are. That is why dropping its commit for the other computer's loses nothing.

The project ID is the identity. Remotes are only a clue used to recognize a clone (`matchSyncedProjects`, `matchLocalRepos`), and a match needs to be free of doubt.

### Sidebar

`groups` joins projects and chats. `archivedKeys` decides the archive from `lastUsedAt` and `prefs.projectArchive` (`"in"` is archived by hand, a time is when it was brought out). `sideRows` flattens this into rows for `Windowed`. Row heights come from `sideRowHeight` and must match the CSS.

`lastUsedAt` comes from `lib.lastUsed` and chat use. Being added to the list doesn't count as being opened, because a bulk import would date every row at once.

## Building and testing

```powershell
npm install
npm run dev                     # dev server and app
npx tsc --noEmit                # types
npm test                        # unit tests
npx vite build; npm run smoke   # click-through of the built app on throwaway data
```

When testing on a copy of real data, read `AGENTICOPS_DESK_DATA` carefully. It doesn't isolate everything: on Windows the home folder still comes from the system (`app.setPath("home", ...)` fixes it), and a copied `settings.json` keeps `lastWorkspace`, so a Save in the Instructions panel writes to the real project.

To fake a git remote that looks like GitHub, use an `ssh://git@github.com/...` address with `GIT_SSH_COMMAND` pointing at a script that runs `git upload-pack` or `receive-pack` on a local bare repository. `insteadOf` doesn't work, because it also changes what `git remote get-url` returns.

**Dev instance:** saving a file under `electron/` rebuilds the main process, and the app restarts itself once no chat is running. `src/` changes hot-reload. `dist-electron/main.js` is only a stub; the code is in a hashed chunk beside it.

**Working on this repo under Privacy Mode:** a numbered placeholder typed into a file edit is filled in with the real value before the file is written. Write `{{SECRET_n}}` in docs, or join the string in code and tests.

## Releasing

1. Bump `version` in `package.json` and the lockfile. Use a plain `X.Y.Z`: the patch manifest takes its version from there, and `patchRefusal` only accepts that form. Beta is the GitHub prerelease flag, not part of the tag.
2. Commit, tag `vX.Y.Z` on that commit, and push both.
3. (Tags no longer start the workflow; releases are built locally, see below. This describes the manual run.) The **Release** workflow creates a draft release, and each of the Windows, macOS and Linux builds (both chip types; Windows also signs the patch) attaches its files to it. Once all three succeed, the draft becomes a **beta** prerelease and every older release is deleted (their git tags stay). A failed build leaves the draft unpublished and the older release in place. The builds use no Actions artifacts: on a Team plan their 400 MB files overran the 2 GB storage quota, and a full quota fails every build until the billing month resets. The repository is public, so installed copies need no sign-in to read it.
4. A beta is visible to installed copies. They read git tags anonymously, or with `gh auth token` when there is one (`checkForUpdate` in `features.ts`), then download the patch. A draft is not.

Runtime packages that Vite bundles (`openai`, React, Monaco, KaTeX) stay in `devDependencies`. Only `dependencies` are copied into the installer, and there are none: the agent SDK is a dev dependency that a packaged app downloads (`loadAgentSdk`). The main build keeps it and `node:sqlite` external.

An installed app takes the patch only if `shell` in its manifest matches: the Electron version and `dependencies`. Changing either means that release needs the full installer. `make-patch.mjs` also puts each Windows setup (`-win-setup.exe`, or `-win-<arch>-setup.exe` in older releases) and its SHA-256 in `installers`, so **Download and install** (`installFullUpdate`) can check the unsigned setup against the signed manifest before running it with `/S --force-run`. The signing key is the `PATCH_SIGNING_KEY` secret and the release computer's `~/.agenticops-patch-key`. If it is lost, make a new pair and ship one full install (last done for 0.1.44).

`scripts/release-local.ps1` releases without GitHub Actions: it builds a clean clone of the tag, Windows on this computer (Linux AppImages in WSL only with `-Linux`) (`scripts/build-linux-wsl.sh`, needs Node in `~/.local/node`), plus the Android APK as `AgenticOps-Remote-<tag>.apk` (debug-signed) when the Android SDK is installed, then uploads, publishes and keeps the three newest releases. It refuses a tag whose `package.json` version differs or is not newer than the latest published release, since installed copies only update upward. It cannot build macOS: run the Release workflow with `only=mac` afterwards and it adds those files to the same release. Nor the iPhone app: run the **iPhone app** workflow (`.github/workflows/ios.yml`) with the tag; it attaches a signed `.ipa` only when the Apple signing secrets are set (see [MOBILE.md](./MOBILE.md#building-for-iphone)).

CI (`.github/workflows/ci.yml`) runs types, tests, build and smoke on Windows for every push to `main`.
