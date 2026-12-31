# Features

What AgenticOps Desk does and how to use it. The same material, shorter, is in the app under **Help** (F1). For how it is built, see [ARCHITECTURE.md](./ARCHITECTURE.md). For what protects your secrets and where that stops, see [SECURITY.md](./SECURITY.md).

## Quick start

1. **Sign in** under **Settings → Engine & sign-in**. The first chat downloads the agent engine once.
2. **Add** a project folder in the sidebar, then **New chat** (Ctrl+N).
3. Type what you want and press **Enter**. The agent edits files and runs commands. The first command in a folder asks once; after you allow it, ordinary coding runs without asking.
4. Review what changed on the **change bar** under the chat: **Keep** or **Undo** each file.
5. Optional, all in Settings: **Set up local model** (cheaper follow-ups), **Sync** (your other computers), **Direct AI providers** (other models), **Privacy Mode** (on already).

Stuck? **F1** opens Help, and **Ctrl+Shift+P** searches every action.

## Contents

- [The window](#the-window)
- [Settings](#settings)
- [Projects and the sidebar](#projects-and-the-sidebar)
- [Chats](#chats)
- [Sending a message](#sending-a-message)
- [Engines and models](#engines-and-models)
- [Permissions](#permissions)
- [Privacy Mode](#privacy-mode)
- [Saved logins](#saved-logins)
- [Sync](#sync)
- [Setting up another computer](#setting-up-another-computer)
- [Where chats live and Cursor](#where-chats-live-and-cursor)
- [Deleting a project from the disk](#deleting-a-project-from-the-disk)
- [Files and the editor](#files-and-the-editor)
- [Around the chat](#around-the-chat)
- [Manager chats](#manager-chats)
- [Cloud agents](#cloud-agents)
- [Canvas](#canvas)
- [Activity log and recovery](#activity-log-and-recovery)
- [Memory](#memory)
- [Plugins](#plugins)
- [Updates](#updates)
- [Keyboard](#keyboard)
- [License](#license)

## The window

- **Messages:** a short note pops up after something you did, such as "Saved CLAUDE.md", and clears after 8 seconds. First-launch download progress shows the same way and stays until the download ends.
- **Top bar:** **Files** opens the Code window. On the right are **Waiting on you** (the inbox, with a count when something waits on you), **Help** and **Settings**. The sidebar is the projects and chats list. Drag its right edge to widen it; double-click the edge to reset it.
- **Separate windows:** under Settings › Appearance › **Open in their own window**, tick any of Chats, Files, Waiting on you, Chat status, Help and Settings. A ticked panel opens as its own window, which you can move beside the chat, and it stays in sync with the main window. Its top-bar button opens or closes that window. Help and Settings are ticked to start with. When both Chats and Files are ticked, the sidebar goes away and the chat uses the full width. If a window can't open, the panel shows inside the main window instead.
- **Title bar:** shows the running version and the commit it was built from, for example `AgenticOps Desk v0.1.78 (94dafd4a)`, so you can tell which build is running versus what is in the repo. A build made without git shows `dev`. Agents see the same line in their system prompt.
- **Left side:** projects and chats, or the folder tree.
- **Right side:** the conversation and message box. **Code** (under the message box) opens the Code window.
- **Pinned above the message box:** a **Terminal** button that lists the shell commands the agent is running in this chat (background ones included, tailed from their output file) plus the project shell. Each running command has its own tab with a ■ button that stops it after you confirm. ■ stops only that command: the agent is told it failed and carries on, and reads any message you sent while it ran. The agent reads your messages only between steps, so while a foreground command runs the chat says your message waits for it; ■ is how to go now. A background command on the default engine has no handle of its own, so there ■ stops the agent's whole run. The agent is told to run anything longer than about a minute in the background, so its steps stay short. Finished commands leave the tab row and sit under **Past commands**, read-only. With none running it shows the project shell. A foreground command is shown line by line while it runs (Bash and PowerShell; PowerShell logs normal output only, not errors or warnings).
- **Under the message box:** Terminal, Git and Preview. **Canvas** opens in its own window, **Status** shows the chat briefing, and **Open work** lists what the project still has open.

There is no status bar. Sign-in state and the agent engine's state are in **Settings → Engine & sign-in**. If you are signed out, sending a message shows the error in the chat.

## Settings

**Settings** opens a list of sections. Pick one, and **‹ Back** returns to the list. Closing Settings starts at the list again.

| Section | What is in it |
|---|---|
| **Appearance** | Theme, window font size, agent list font size, Open in their own window (Files always opens as its own window, so it isn't listed), Permissions (Allow everything without asking), Preview (inline or default browser), Code editor (Show the minimap, off by default; applies to editors opened afterwards) |
| **Privacy & logins** | Privacy Mode, Always hide these values, Saved logins |
| **Sync** | The sync repository, and what Cursor chats do |
| **Chats & projects** | Hidden items, Project cleanup, Where chats live, Import from other tools, Older chats, and Cursor folders in Git mode |
| **Engine & sign-in** | Claude Code status, your Claude accounts (Default plus named ones, each showing its email and organization, with Sign in, Check, Remove and Add), Sign in, Check, and **Don't use Claude Code** (every run goes to the Claude API with the saved key) |

| **AI models** | Direct AI providers, Second opinion, Editor autocomplete, Summaries and the local model, Spending cap, Auto model |
| **Manager chats** | Worker limit, Vibe mode |
| **Memory** | Memory reader and writer switches, and the suggestions waiting for you to keep or skip |
| **Instructions & rules** | What the agent reads (`CLAUDE.md`, `AGENTS.md`, `.mcp.json`) and the standing orders the app enforces. **Open Instructions** and **Open Rules** close Settings and open that panel under the chat; they need an open project |
| **Usage** | Plan limits, and tokens and cost per engine, provider and model (runs, second opinions and autocomplete) |
| **Your own model** | GPU machine, Leave out chats that mention, Count examples, Train, Check progress |
| **Cloud agents** | Pair remote agents, user codes, limits and reports |
| **Activity log** | Recent runs, git operations, approvals and errors, with **Refresh** and **Show each tool call** (hidden by default) |
| **Plugins** | Browse, install and manage plugins |
| **Updates** | Check for a newer release, and Restart to update |

The command palette opens **Plugins** and **AI models** directly.

## Projects and the sidebar

The list has three sections, top to bottom:

| Section | What is in it |
|---|---|
| Main list | Projects on GitHub, projects that still have chats, and whatever is open or running now |
| **Other folders** | Folders with no chats. One row until you open it |
| **Archive** | Projects not opened for 90 days, and any you moved there |

**Clicking a project**

- Clicking another project goes to the chat you used there last and opens its list.
- Clicking the project you are in collapses or reopens it. That never changes the chat on screen.
- An open project lists every chat. The arrow collapses the project; clicking the name does not, so the chats stay in view. Opening a collapsed project shows them again. Two folders with the same name show the parent folder after the name.

**Running chats** show one word in the sidebar: Starting, Thinking, Working, Writing, Pushing, or Needs permission. The detail, such as which command is running, stays in the chat header. A collapsed project shows the same word on its row.

**The archive** is only a view. Nothing moves on disk, and search still finds archived projects.

- **To archive:** drag a project onto the **Show archive** row (it lights up), or right-click and choose **Move to archive**.
- **To bring one back:** open the archive and drag it onto any row outside, right-click and choose **Bring out of archive**, or open it. Bringing one back restarts its 90 days.
- A project with a running chat never counts as archived. A project that is open stays out of the automatic archive, but one you archived by hand stays there until you open it.
- Archive placement is saved per computer and is not synced.

**Older chats:** inside a project, chats not used for 14 days fold under a **Show N older chats** row at the end of its list. Open the row to see and read them. Search still finds them. The top chat, pinned chats, the open chat and running chats always stay in view. Change the number of days, or turn it off, in **Settings > Chats & projects > Older chats**.

**Other sidebar actions**

- **Add** puts a folder on the list. **New chat** starts one in the open project.
- Drag projects or chats to reorder them.
- Right-click a project to change or locate its folder, hide it, archive it, or delete its folder. Right-click a chat, or use the **⋯** that appears when you hover it, to rename, pin, branch, move, hide or delete it. Double-click or **F2** renames a chat in place; **Delete** deletes the selected one.
- Hidden chats, and chats in a hidden project, are listed under **Show hidden** at the bottom of the sidebar. Search finds them too. Opening one puts it back in the list. **Settings → Chats & projects** has the same list, with **Unhide all**.

**Projects keep their identity.** A project has a permanent ID. If its folder moves or disappears, it shows **no folder** and its chats stay with it. Use **Locate folder…** to point it at the new place. A chat stays in its project until you use **Move to project…**. **Settings → Chats & projects → Project cleanup** offers to merge one project found in two places.

## Chats

### How a follow-up works

A quick follow-up continues the same session, so the agent still has the files it read. That happens when the last reply was under 45 minutes ago, the chat is still small (up to about 120,000 tokens) and the model is the same. Any other follow-up starts fresh, which is cheaper by then, and carries:

1. **A short summary** of the chat, written on this computer by a local model after each run.
2. **The last two replies, word for word**, and any older markdown tables, so a table or plan you were just given is never lost to the summary.
3. **Work already verified.** A run whose checks (type check, tests, lint, build, commit) passed after its last edit leaves a small record: what was asked, the result and the files changed. The record is dropped once one of those files changes, so the agent trusts only what still holds and does not re-check it.
4. **A short local reading of the project** (what changed, which files matter), then your new request.

Project memory still applies, and the agent opens a file again only to change it.

If the local model is off or the summary isn't ready, the message carries a short brief of the first request and the latest replies instead. **Settings → AI models → Summaries** picks a different summary model.

### Keeping costs down

- **Long output is shortened** before the paid model sees it: a long file read, search or command result keeps its head and tail. A run whose context passes about 350,000 tokens is condensed in place, so its helpers keep running.
- **Each chat starts on Sonnet.** A local model reads the chat's record and the new message and can step it up to Opus. It never takes the chat unless you pick it in the menu. Sending the same request again, or switching the menu to a heavier model, moves the chat up; several accepted messages move it back down. Auto tries the signed-in agent first and uses a local model only when the others are unavailable.
- **Images are described on this computer** and the image itself isn't sent when that works.
- **A second opinion** uses the local model unless you pick another.
- **Memory is fixed for the length of a chat's cache.** A memory written mid-chat reaches that chat only when it next starts fresh, so it doesn't invalidate the cached start of the conversation every turn.
- **Follow-ups pick the cheaper way.** A quick one continues the session from its cache. A late one, or one in a large chat, continues from a short summary of the conversation (from the local model, or a brief when that isn't available).
- **Interrupted runs.** A message sent while a run is going joins that run. A run cut off by quitting resumes its session if it is still recent (under about 45 minutes); after that it asks you to send again, and that message continues from the summary.

### Local model

The local model is off until you install it: nothing downloads or runs by default. **Settings → AI models → Summaries → Set up local model** (or the box on the installer's last page, unchecked by default) downloads llama.cpp's small server and a 7B coding model (about 4.5 GB, the sizes are checked as they download), starts it on this computer, and turns Summaries on. No Ollama install is needed. Loading runs at low priority so the window keeps responding, and the server stops when you quit. Progress shows in Settings; if it fails, for example with no network, press the button again.

### Your own model

**Settings → Your own model** trains an open coding model (Qwen2.5-Coder 7B) on your own chats: the requests you made and the agent's replies, from this app, the agent's transcripts and Cursor. Only conversation text is used: tool output is dropped, and passwords, keys and tokens are masked. Words under **Leave out chats that mention**, such as a client's name, skip every chat whose folder or text contains them. **Count examples** reads your chats on this computer and shows how many examples they make, without sending anything. **Train** sends the examples over SSH to the GPU machine you name, an NVIDIA GPU with 24 GB or more plus Python 3 and Ollama, such as your Cloud GPU. On that machine it installs the training tools, fine-tunes the model, and loads the result into Ollama as `desk-coder`, which then appears under Cloud GPU in the model menu. That takes about two hours for 2,000 examples on one L4. If the machine stops partway, for example a spot VM being preempted, press **Train** again to resume with the same examples. Once a run is done, **Train** starts a new one on your latest chats. **Check progress** shows the current step. Training is unavailable in Local only mode, because it sends your chats off this computer.

**Setting up your own GPU machine.** Any Linux machine (Ubuntu is what it is tested on) with an NVIDIA GPU of 24 GB or more, its driver loaded (`nvidia-smi` works), Python 3, Ollama, passwordless `sudo` for installing packages, internet access for the tools and the base model, and at least 30 GB of free disk. The desk reaches it only through the plain `ssh` and `scp` on this computer, so whatever you type under **GPU machine** must work as `ssh <that name>` in a terminal here without a password prompt: a `user@host`, or a host alias from your SSH config (put any jump host or proxy there). Everything lives in `~/train` on that machine. A run builds three things: the fine-tuned model, loaded into the machine's Ollama as `desk-coder`; its adapter, `~/train/desk-adapter.gguf`, which comes back to `models\writer-adapter.gguf` here; and, on the daily Learner run, the memory ranker, which comes back to `models\ranker.bin`. When a run cannot start or finish, the status under the buttons says why and what to do: the machine can't be reached over SSH (stopped, or its address in your SSH config is out of date), another program is using the GPU, the NVIDIA driver is not loaded (on Ubuntu the run first tries to install the driver module for a newly upgraded kernel itself), the disk is too full, a step failed (its log is `~/train/all.log`), or the machine went away partway, in which case **Train** resumes.

**Your trained models on every computer:** when a training run finishes, its adapter (about 80 MB, saved as `desk-adapter.gguf` on the GPU machine) is copied to `models\writer-adapter.gguf` in the app's data folder the next time the app checks the GPU machine (**Check**, or the daily Learner). The nightly Learner's memory ranker is saved in the same folder as `models\ranker.bin`. With desk sync on, both go to the `desk-models` branch of your desk-sync repository, and your other computers download them after their next sync. The branch holds one commit with only the newest models, replaced on each change, so old versions do not pile up in the repository. Files are split into 50 MB parts because GitHub rejects files over 100 MB. If two computers each have a newer model, the more recent one wins. On each computer, the adapter is added to Ollama as `desk-coder` (on top of `qwen2.5-coder:7b-instruct`, which Ollama downloads if needed). The memory Writer uses it before any other Ollama model. With no Ollama on a computer, the adapter is still downloaded and is added to Ollama after the next app start. The Memory Reader starts using a downloaded ranker on its next prompt. Models are downloaded in the background with a one-hour limit, so chats keep syncing while a model downloads.

**Daily learning:** with the memory Learner setting on and a GPU machine set, the app checks every 30 minutes and, at most once per 24 hours while the computer has been idle for 5 minutes, collects your chats plus the memory suggestions you kept or edited. If there are at least 50 new examples since the last run, it sends them and starts training, which continues from the previous adapter instead of starting over. Last run, next run and the result show under the buttons; failures go to the crash log. With no GPU machine set, it does nothing and says so there.

Before that, the same run retrains the **memory ranker** that picks which notes and past exchanges are added to your prompts. Every memory suggestion you kept or edited counts as "this note fits that chat", every one you skipped as "it doesn't", and your newest 1,000 chat turns add "this message goes with its own answer, not with another one". The ranker trains on the GPU machine in a few minutes (it needs the machine's training setup from one earlier Train run) and comes back as `models\ranker.bin` in the app's folder (and syncs to your other computers, below); from the next prompt on, notes and past exchanges are ordered by meaning through it as well as by keywords. Your notes stay in their markdown files; the ranker only learns which ones to show. It is kept only when it orders a held-out slice of the examples better than plain search; otherwise the old one stays. It needs at least 20 examples, both kept and skipped. Without a ranker, the order is the same as before.

The Learner does not start while another program (anything but Ollama) is using the GPU; it says which one and tries again in 30 minutes. If the GPU machine is stopped or Google had no spot capacity to start it, the status says so and it tries again the next day.

**GPU reservations.** Everything the desk runs on a GPU reserves its memory first in one GPU ledger on this computer: the Learner (12 GB on the GPU machine while its training runs), the memory Writer (8 GB on the GPU it uses through Ollama, skipped on a computer without one), and any chat. Chats get `gpu_reserve`, `gpu_release` and `gpu_status`; a manager can reserve for a worker with `gpu_target` and `gpu_mb` on `start_chat`. A reservation is refused when it is over **Max GPU per worker (MB)** (Settings › Manager, default 12288) or would fill the GPU past its memory (the GPU machine has 24 GB; this computer's comes from `nvidia-smi`); the caller waits and asks again. A chat's reservations end when its run ends, when it is closed or deleted, and when the app restarts. The ledger is per computer and not synced.

### Working in a chat

- A chat opens at its last message. If you scroll up, it stays where you are until you scroll back to the end.
- Several chats can run at once. **Stop** ends only the chat on screen.
- **Subagents:** when the agent starts subagents inside a chat's run, each shows under that chat in the sidebar while it runs, with its description, running time, and a colored dot and word for what it is doing (the same words and colors as chats). Click one to watch it live, read-only, in its own window; the window stays open with the full exchange after it finishes. Its **Stop** ends that subagent only; the chat's run goes on. In a manager chat they also count in **Manager · n running** and are listed there.
- **5-hour meter:** the bottom of the sidebar shows how much of the 5-hour window is used and when it resets, read from the default engine for the account in use and read again when it is 5 minutes old. If the engine gives no figure it says "no reading" instead of showing an old one (an API-key sign-in has no such limit).
- **Rounds:** each message you send starts a round: your request, a record of the work that stays open while it runs and folds away when the reply is in, then the reply. While the model is reasoning, that text streams in the round and folds away when the reply starts. Open **Thought** to read it again. It stays in the chat and is not sent back on the next command. An instruction sent mid-run joins the same round. A plan or task list the agent writes shows above the messages. Long chats show the latest rounds; earlier ones open from the top.
- **Notifications:** when a chat finishes or needs you and the window isn't in front, a desktop notice appears. Clicking it brings the window back, even from the tray.
- Closing the window while a chat is working hides the app to the tray and keeps going. **Quit** from the tray icon stops it. A run cut off by quitting resumes as described under **Interrupted runs**.
- Closing the window when nothing is running saves open chats first. On macOS the app stays open after its window closes, and a reopened window saves its chats the same way.
- On a message you sent: **Rewind** drops everything after it, **Retry** sends it again, **Branch** copies the chat up to that point, and **Replay on…** sends the same message to another model in a new branch, so you can compare the two answers.
- Search looks inside messages as well as titles.

**Watch a log file.** Right-click a chat and choose **Watch a log file…** (or use the palette or `/watch`) and pick a log. When new lines contain error, exception, failed, traceback, panic or fatal, the last 60 lines go to that chat, which starts investigating without being asked. It waits 4 seconds for the burst to finish and at most once every 2 minutes, so a noisy log can't loop. The chat shows a chip for each watched file; **×** stops it. Watches survive restarts.

**Why a file changed.** When the editor shows a file a chat edited, a line above it quotes the request that made the change and how long ago. Clicking it opens that chat.

**Own worktree.** In a git project, **Own worktree** in the chat header gives the chat its own copy of the repository on its own branch (`desk/…`), so two chats in one repository don't edit the same files. The copy lives in the app's data folder, never in the project, and is per computer. The chat's next message starts there with the chat's history.

- **Merge** commits what the chat changed and merges its branch into the branch checked out in the project folder. A conflict stops the merge and leaves the project folder as it was.
- **×** removes the worktree and its branch. If it holds work that isn't merged, you are asked first.
- Deleting a chat removes its worktree only when nothing in it is unmerged.

## Sending a message

- **Enter** sends, **Shift+Enter** starts a new line. Sending while a chat is working guides that run: the agent reads the new instruction as soon as the command in progress finishes, and continues the same run. A long command such as a build is never cut off by a message.
- The box grows to fit your text, up to 40% of the window, and then scrolls.
- **Spelling:** misspelled words are underlined. Right-click one for suggestions or **Add to dictionary**; right-click in any text box also gives Cut, Copy, Paste and Select all. In the message box, an obvious typo is fixed as you finish the word, such as *recieve* to *receive*. Ctrl+Z takes the fix back. Autocorrect leaves alone words under four letters, words with capitals, digits or symbols, and anything inside backticks.
- **Drafts stay with their chat.** Switch away and come back, and your text is there with the cursor at the end.
- `@` attaches a file, or a function, class or type by name (`@handleLogin` points the agent at its file and line; this needs a git repository).
- Paste or drop images: up to 10, each under 5 MB.
- **Send preview:** while you type a longer message, a line under the box lists files whose names match its words and an earlier chat about the same thing, which you can click to open. It searches only this computer.
- Enter works with Windows text suggestions: the message sends once the suggested word lands.
- `/` opens the commands below, plus the commands of installed plugins.

| Command | Does |
|---|---|
| `/agent`, `/plan`, `/auto` | Switch to Agent, Plan or Auto-edit mode |
| `/catchup` | Hand this chat's history to the agent as a briefing |
| `/terminal`, `/git`, `/preview`, `/notes` | Open the Terminal, Git, Preview or Instructions panel |
| `/rename`, `/pin`, `/branch` | Rename, pin or branch this chat |
| `/watch` | Watch a log file for errors |
| `/plugins`, `/autopick` | Open Settings at Plugins, or at the Auto model list |
| `/theme`, `/palette`, `/help` | Switch light and dark, open the command palette, open Help |
- **Agent** edits and runs commands. **Plan** writes a plan and waits. **Auto-edit** applies edits without an extra prompt.
- The **Context** meter by the message box is about this chat only: how full its context is and its estimated cost. The 5-hour allowance is shown once, at the bottom of the sidebar.
- **Settings → Usage** has one card per engine and provider. The Claude sign-in card shows the plan limits, such as the 5-hour session and the weekly limits, with the percent used and when each one resets; **Refresh** reads them again. Each card shows tokens for today, the last 7 days and the last 30 days, with a 14-day chart for each model. Cost appears where the provider reports a price. The first time you open it, the last 30 days are counted from the default engine's session logs. Second-opinion and autocomplete calls count tokens but not cost.
- **Settings → AI models → Spending cap** stops a run once it has spent $1–$50 (off by default). It covers the default engine and Claude API keys, which report cost; with a Claude sign-in that cost is an estimate. Other providers don't report a price and stop after 80 steps. A capped run leaves a note, and your next message continues the chat.

## Engines and models

Picked in the model menu, per chat. The menu opens a submenu for each engine or provider, and Claude models sit in a submenu per family (Fable, Opus, Sonnet, Haiku): **Claude Code → Opus → Opus 4.6**, for example. Under Claude Code, each family starts with **Latest**, which follows your sign-in's newest model, then every fixed version. Auto uses the default and Latest entries, not the fixed versions, since they share one sign-in's limits.

- **Claude Code** (default): the official agent, using your Claude sign-in and subscription. No separate CLI install is needed. The installer doesn't contain the agent itself: the first chat downloads Anthropic's agent SDK and the engine for this computer from npm (about 270 MB), checks npm's SHA-512 fingerprint, and keeps them in the app's data folder. Progress shows as a message. A new app version that needs a newer engine downloads it once and removes the old one.
- **Direct:** the app's own agent loop, calling the Claude API (every model it still serves: Fable 5.2 to 5, Opus 5.5 to 4.5, Sonnet 5.5 to 4.5, and Haiku 5.5 and 4.5; Mythos and the retired Opus 4.1, Opus 4 and Sonnet 4 are not listed), OpenAI (GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Terra, and GPT-6 Sol), OpenRouter, Google Gemini, DeepSeek, xAI Grok, Mistral, Qwen, or Ollama with your key. The model menu lists only providers that are ready: add a key (and, where needed, **Load models**) in **Settings → Providers** first. If a provider rejects its key, its models leave the menu and Settings shows **Key rejected** until you save a new key. Any other service that speaks the OpenAI chat API can be added in **Settings → AI models → Direct AI providers** with a name, address, and key; **Add and test** loads its models into the menu. Billed per token by that provider, except local Ollama. **Cloud GPU** is your own Ollama server reached through an SSH tunnel at `localhost:11435`; start the server and the tunnel yourself, then **Load models**. It counts as a cloud provider, so Privacy Mode still hides secrets before they are sent. DeepSeek's models are in the model menu; pick one and paste the key there. Agent runs turn DeepSeek thinking off, and Gemini is asked for a short think, so a tool round does not wait out a chain of thought. A new command is added before the next model call; nothing streaming or running is stopped. A failed call, such as a rejected key or a rate limit, still shows as an error. The other providers load their model list when you add a key, from the menu or from **Settings → AI models → Direct AI providers**.
- **Auto:** uses the signed-in agent first, then a cheaper ready model (DeepSeek Flash, Gemini Hydrogen, GPT Sol, and the other keys you have added), then a stronger paid model. A model on this computer or your own GPU is used only after those are off. **Settings → AI models → Auto model** can replace which hosted models are tried, and in what order. On a rate limit, quota error, a full 5-hour sign-in window, a busy or unavailable model, an empty reply, rejected key, unreachable service or refusal, that AI turns off and the same message goes to the next one. The chat does not show the provider error, including the sign-in limit sentence. The reason is listed under Auto model until the limit resets or you press **Try it again now**. While that 5-hour window is still full, Auto does not start the signed-in agent again. If nothing is left that can run, the chat says no AI models are available. Errors about the work itself, such as a failing test, stay in the chat. A chat keeps the last hosted AI that worked for it, and a label next to the model menu says which one answered. If an AI fails after changing files, the next one is told which files.
- **Second opinion:** a model from another provider reviews each change against your request after the run is done. Its notes appear in the chat; it never restarts the agent, so the chat, the manager and updates don't wait on it. Tell the agent if you want a concern fixed.
- **MCP servers on Direct:** Direct chats use the same MCP servers as the default engine: the project's `.mcp.json`, and the servers in your user settings (`~/.claude.json`). A server from the project's `.mcp.json` came with the repository, so the chat asks once before starting it, and again if that entry changes. Each tool call goes through the same permissions as the agent's other tools. Servers stop after 15 minutes unused. Plugins' own servers still need the default engine.

## Permissions

- File edits inside the open folder happen without asking, and appear on the change bar to review or undo.
- "Inside the folder" means where the file really is. A shortcut or junction in the project that points elsewhere is treated as outside, for the agent's file tools and for the editor.
- The first command in a folder asks once. After **Allow**, tests, git (including push), deletes and network commands run without asking.
- Disk format, administrator commands and shutdown still ask, once each, and are remembered if you allow them.
- **Allow always** on either prompt remembers the answer for every folder, so new chats (each in its own new folder) don't ask again. To undo it, delete the `"*"` entry in `allows.json` in the app's data folder.
- Questions and plan approvals always ask.
- **Saved logins** always ask, once per chat for each login, even in a trusted folder.

## Privacy Mode

On by default, in **Settings → Privacy & logins**.

- Passwords, keys and tokens in what you send, in files the agent reads and in command output become placeholders like `{{SECRET_n}}` before anything reaches the AI. The real value goes back on your computer just before a tool runs.
- Key, certificate and credential files are blocked outright.
- **Always hide these values** covers secrets with no label next to them.
- **Local only** keeps every chat on an Ollama model on this computer. **Standard** turns filtering off.
- Images are not filtered, so crop out anything secret. Detection follows patterns, so an unusual secret can slip through; add it to Always hide first when it matters.

## Saved logins

**Settings → Privacy & logins → Saved logins** stores passwords, tokens and SSH keys that the agent can use by name without seeing them. Privacy Mode must be on.

**To add one:** give it a name such as `core-router`, pick **Password**, **Token or PAT**, or **SSH private key**, optionally add a username and host, and save. A key locked with a passphrase takes the passphrase in the field under it; ssh gets it the same way it gets a saved password. To change a value, use **Replace** and save with the same name. A saved value can't be read back, so keep your own copy if you might need it elsewhere.

**Or give it to the agent:** paste it into the chat and say what it is, for example "save this as github-work, it's my PAT: ghp_…". Privacy Mode hides it before it leaves your computer, and the agent saves it from the hidden copy, so it never sees the value. The agent can only add new logins. To replace or remove one, use Settings. The value stays in that chat's saved history on this computer, as anything you type does.

**Using one:** ask the agent in plain words, for example "check uptime on the core router using core-router". The agent runs one of these:

| Use | Command |
|---|---|
| SSH | `desk-ssh NAME admin@10.0.0.1 "show version"` |
| File copy | `desk-scp NAME file user@host:/path`, `desk-sftp NAME user@host` |
| Telnet | `desk-telnet NAME host [port] --run "show version" --run "show clock"` |
| Git over HTTPS or SSH | `desk-git NAME push origin main` |
| Anything else | The variable `DESK_SECRET_NAME`, used in the command that needs it |

The variable name is the login's name in capitals with other characters as underscores, so `my-pat` becomes `DESK_SECRET_MY_PAT`:

```bash
curl -H "Authorization: Bearer $DESK_SECRET_MY_PAT" https://api.example.com
```

```powershell
Invoke-RestMethod -Headers @{ Authorization = "Bearer $env:DESK_SECRET_MY_PAT" } https://api.example.com
```

**What to expect**

- You are asked once per chat before each login is first used. Read where the command sends it.
- An unknown SSH server is refused. The agent has to ask you before trusting a new one.
- SSH tries a password once, so a wrong one doesn't lock an account on network gear.
- One command can use one saved password or key passphrase. Split the work to use two.
- Telnet is unencrypted: the password crosses the network in the clear. Use SSH where the device supports it.

**Limits**

- Logins are per computer and do not sync. Add them again on another computer.
- Reinstalling Windows or changing Windows accounts makes the saved file unreadable.
See [SECURITY.md](./SECURITY.md#saved-logins) for what this does and doesn't protect against.

## Sync

**Settings → Sync** keeps your chats, memory, project list and settings in a private git repository shared by your computers.

- **Turning it on:** leave the address empty and click **Create repository and sync**. The app looks on your GitHub account and its organizations for a private repository named `desk-sync` or `desksync`, and creates a private `desk-sync` if there is none. This needs the GitHub CLI signed in. Or paste the address of any repository.
- **Git logins:** Settings → Sync → **Git logins** lists every login the app can use, as many as you like: GitHub (including Enterprise hosts), GitLab (gitlab.com or self-hosted), Bitbucket Cloud and Azure DevOps (pull requests only). Sign-ins from the GitHub CLI (`gh`) and the GitLab CLI (`glab`) appear by themselves. For anything else, pick the service, give the host and paste a personal access token: the app asks the host whose token it is, then keeps it encrypted on this computer. It is never shown again, never leaves the app's main process and is never synced. **Remove** deletes a pasted token; a `gh`/`glab` sign-in is removed by signing out of that tool. **Repositories** lists that login's private repositories (the 100 most recently active); click one to use it as the chat repository.
- **Logins stay separate:** each repository uses only its own login. A repository's login is the one signed in on its host; when two logins share a host (two GitHub accounts), Settings → Sync asks you to pick one for each project, and until you do, the app does not guess and git uses this computer's own setup. The token goes to that one git process only, and other credential helpers are switched off for it. The computer's active `gh`/`glab` account is never changed. Logins are used for https addresses; an ssh address uses this computer's ssh keys. The chat repository is tied to the login chosen in Settings → Sync (remembered in `sync-config.json`); with several logins and none chosen, sync stays off with a note until you choose. Privacy is checked with the host for GitHub and GitLab; a host with no login can't be checked, so make sure that repository is private.
- **Sidebar groups:** with more than one login in use, projects are grouped under a heading for their login (for example `me · github.com`, `work · gitlab.example.com`), and projects with no remote or no matching login are under **Local**, last. With one login or none the list looks as before.
- **Who commits:** sync commits, and commits the agent makes in your projects, are authored as your GitHub CLI login plus `-desktop` (for example `octo-desktop`), with your own git email. Without the GitHub CLI it uses your global git name. The agent adds no co-author line.
- **Phone:** a project in a private GitHub repository keeps its chats, and a job log (one line when a chat's run starts and one when it ends), on a `desk-chats` branch of that repository. To sign the phone app in (Android, or an iPhone build you sign yourself; see [MOBILE.md](./MOBILE.md#building-for-iphone)), open Settings → Sync → Phone on the desk, click Show pairing code, and tap Scan in the app. The code carries the desk's GitHub CLI sign-in, so treat it like a password; it hides itself after two minutes. The app is a remote control with two tabs (Chats and Settings), and nothing is set up on the phone: the pairing code also carries the desk's Claude API key (if one is saved) and, when cloud agents are on, a cloud login for a "Your phone" user. To change any of it, change it on the desk and tap Settings → Scan the desk's code again. The app opens on **Chats**: a split screen with what needs you and your active projects on top, and the rest below. A project moves to the top when one of its chats starts, needs you, or gets a message from the phone, and back down when its work ends. Each card shows how many chats are running or need you. Tap a project to see its running chats, what you sent that the desk hasn't picked up yet, its cloud jobs and its earlier chats. The box at the bottom starts new work in that project, and its **To** menu picks who gets it (Desk, Cloud agents or AI, showing only what the desk set up). Desk work becomes a new chat on the desk; cloud work goes to any free agent with the project's repository; AI answers on the phone itself (Haiku, handing real coding to Sonnet or Opus, writing only to a phone-work branch). A message or new chat sent from the phone is picked up by the computer that last ran that chat within about 15–30 seconds while that desk is on (it checks the branch tip every 15 seconds) and runs there. Its reply reaches the phone on the sync after that. Every phone message is encrypted and sealed with a key that only the desk and the phones it paired hold, so someone else who can push to the repository can't read, fake or change one; the desk deletes anything that doesn't open with its key. Phones paired before 0.1.77 must scan the desk's code again before they can send. Prompts the desk is waiting on show under "Needs you", on the home screen and in their project, with Allow/Deny buttons: folder trust, risky commands, the agent's questions (pick the options, then Answer) and plans (read in full, then Approve plan or Keep planning). A manager's row says how many workers it has and how many need you. An open chat shows the messages, a send box, its state (running, needs you, done, idle, desk offline) and a **Stop** or **Resume** button, and below that its workers, each with its own state and Stop or Resume, and tappable to open. Resume sends the chat "Continue where you left off.", the same nudge the desk gives a worker it parked for a usage limit. Stop and Resume travel as sealed phone messages like everything else, so they take effect within about 15–30 seconds and the state catches up on the desk's next status write; until then the button says "Stop sent" or "Resume sent". A desk that has gone quiet shows its chats as desk offline with no buttons. Replies are not streamed: new messages appear after the desk's next sync. Saved-login prompts never go to the phone. The GitHub token, the desk's message key, the phone agent's API key and the cloud desk token are sealed with a key in the Android Keystore (the iPhone keychain on iOS), not kept in the app's web storage. The phone reaches cloud agents at the desk's network address and trusts only the desk's own key (sent in the pairing code), so no certificate is installed on it. A photo (shrunk to 1280 px) is saved on the desk and named in the message; the Voice button dictates when the phone supports it. While the app is closed, the Android app checks the desk about every 15 minutes (an iPhone checks when iOS lets it, often less often) and posts a notification for each new prompt and finished chat (turn it on in Settings → Notifications; battery saver can delay checks). There is no push server: the checks read the same GitHub branch the app does.

- **Plan authority and dashboard:** a manager with plan steps left, and its workers, skip the folder-trust prompt and are told to decide questions themselves. A risky command (deleting files, a force push), a saved login and a plan approval still ask you. Ctrl+Shift+D or the palette entry "Dashboard: all active work" opens a pane of every running chat (workers under their manager, plan progress, cost since launch) plus the eight most recently finished.
- **When it commits:** chats are batched. A change waits and shares one commit, within about 3 minutes, instead of going up as each message is sent. Also when the app starts and quits, and when you press Sync now.
- If the repository is emptied or recreated, the next sync fills it again from this computer. At startup, duplicate copies of a chat and empty leftover projects with no folder are removed; branches and blank chats are kept.
- **What goes up:** chats, project names and remotes, memory, and these settings: fonts, theme, code panel, hidden chats, Auto model list, reviewer and autocomplete model, privacy mode, and Cursor mode.
- **What stays on the computer:** API keys, saved logins, project folder paths, and the rest of the settings.
- **Hidden in the pushed copy:** passwords and tokens in chats become `[hidden]`. Your local copy keeps them, so the repository alone can't restore them.
- **Crash logs:** when sync is on, each computer also copies its crash and error log (main-process errors, a closed window, a crashed helper process) to `logs/<computer name>/crash.jsonl` in the sync repository, on the next sync. Secrets are hidden, your home folder shows as `~`, and no chat text is included; it keeps the last 100 entries from the last 30 days. **Settings → Sync → Crash logs from your computers** lists entries from every computer and has a checkbox to stop sharing this computer's log.
- Your project code is not part of this. It stays in each project's own repository.

**Two computers, one chat.** If both add to the same chat between syncs, both sets of messages are kept, this computer's first. A rewind on the computer that changed the chat last stands. If another computer pushed first, sync takes its commit and merges again on top of it; nothing is force-pushed.

Other git hosts work with a pasted https or ssh address, including GitLab subgroups and Azure DevOps (`dev.azure.com`, `ssh.dev.azure.com` and `visualstudio.com` forms). Creating the repository for you, and the pull request button, are GitHub only.

## Setting up another computer

1. Install [Git for Windows](https://git-scm.com) and the [GitHub CLI](https://cli.github.com) if you want Git or Hybrid. The setup signs in with `gh auth login`.
2. Install the app from the release's `-win-setup.exe`. Windows SmartScreen asks once, because the build isn't code-signed: choose **More info → Run anyway**. The setup asks Git, Local, or Hybrid, then whether to import Cursor, then whether to set up a free local model for chat summaries (ticked by default). The setup only saves those answers and finishes. Git and Hybrid sign in to GitHub and create the repository when the app first opens, with a message and a Retry button if it fails. The local model downloads in the background at that first start. Under **Settings → AI models → Summaries** you can pick brief notes (about 1 GB), a model that keeps more detail (about 2 GB), a code-focused model (about 2 GB), or none. None keeps a short brief, and the agent can re-read details. It loads only when the computer has enough free memory, on two threads at idle priority, and it stops itself if memory runs low so the window keeps responding. If it fails, for example with no network, press **Set up local model** there to try again.
3. Sign in under **Settings → Engine & sign-in**.
4. A computer that skipped the questions can use **Settings → Sync**: leave the address empty and click **Create repository and sync**. It finds your existing repository, so your chats do not split across two.
5. Your chats, projects and memory come down. Passwords and tokens stay hidden in those chats, because the repository only holds the hidden copy.
6. On the first sync after each app start, projects with no folder here are matched against clones in your home folder, up to three levels deep. A match links only when there is no doubt.
7. For the rest, use **Find repositories…** to search a folder you pick, or **Clone all (N)…** to download them into one folder. These buttons appear only when a project with a remote has no folder on this computer.
8. Add your saved logins again in **Settings → Privacy & logins → Saved logins**.

**Needs a hand:**

- Two projects on one repository get one clone. Use **Locate folder…** on the second.
- A project with no git remote has its chats but no files to fetch.

## Where chats live and Cursor

The Windows setup asks where chats live, then which installed AI IDE to import. The setup saves the choice and finishes. When the app first opens, Git and Hybrid open GitHub sign-in if the GitHub CLI is not already signed in, then create the private repository. A banner shows progress. If sign-in does not finish, the banner has a **Retry** button, and the choice stays on disk until it works. When gh is installed, Retry reads **Sign in to GitHub** and reopens the sign-in window. The banner also offers **Create a GitHub account** (opens github.com/signup), **Install the GitHub CLI** (only when gh is missing), and **Use Local for now**, which keeps chats on this computer and stops the setup from retrying. A silent install skips both questions. The first start still asks when Cursor chats are found and no choice was saved. **Settings → Chats & projects → Where chats live** can change it.

- **Git:** every chat is copied here at full length and synced through a private repository. **Settings → Chats & projects → Cursor folders** can then delete Cursor's folders. That's permanent, needs Cursor closed, copies again and backs up Cursor's databases first, and refuses if either fails. It never touches project folders, and it keeps `.cursor\worktrees`.
- **Hybrid:** the same copying and sync, and Cursor keeps its files.
- **Local:** chats stay in Cursor's database and are read from there. Nothing is copied or pushed.

**Catch up** hands one of those chats to the agent as a briefing. Nothing is written into the project folder.

**Other tools.** The setup also offers, and **Settings → Chats & projects → Import chats** does any time:

- **Claude Code sessions typed in a terminal**, from `~/.claude/projects`. Each becomes a chat in its folder, and its next message continues that same session. Sessions started by apps, this one included, are skipped.
- **VS Code chats**, from VS Code's workspace storage. Text only; the next message hands the transcript to the agent.

Importing again adds new ones and never overwrites a chat you continued here. Windsurf keeps its history encrypted, so it is not read.

## Deleting a project from the disk

Right-click a project and choose **Delete folder from this computer…**.

- **You are told first** what exists only here: uncommitted files, unpushed commits, stashes, no remote, or not a git repository. **Cancel** is the default button.
- **The folder goes to the Recycle Bin.** It can be restored from there, and the disk space comes back when you empty the bin. If Windows refuses the move, the app says so. Network and some removable drives may have no Recycle Bin, so treat a delete there as permanent.
- **Refused:** a whole drive, your home folder, the app's own folders, a folder holding other projects, and anything with a running chat.
- **What stays:** the project's chats. The project moves to the archive and can be cloned again. Other computers aren't affected.

Close any terminal or editor using the folder first, or Windows may refuse the move.

## Files and the editor

- **Files** and **Code** open the **Code window**: its own window with the project's folder tree and the editor. Click the folder name at the top of the tree to switch folders. Clicking a file path or a changed file in the chat opens it there. A file's changes from the agent open as a Keep/Undo diff. Right-click a file and pick the @ entry to mention it in the chat.
- **Source control** (the tab next to **Files** in the Code window) works like VS Code's. Changed files are listed under **Staged changes** and **Changes**. Hover a file to open it, stage it (+), unstage it (−) or discard it (↶; it asks first). Click a file to see its diff against the last commit, with **Stage** and **Discard** buttons. Write a message and press **Commit**, or Ctrl+Enter. With nothing staged, the button reads **Commit all**. **Amend** rewrites the last commit. The branch menu switches branches, checks out a remote branch, or makes a new one. The ↓/↑ button pulls and then pushes, and a branch with no upstream shows **Publish**. ⟳ fetches. **History** lists the last 60 commits.
- **Staging part of a file:** in a file's diff, **Hunks** switches to a list of its changes. **Stage hunk** (or **Unstage hunk** for a staged file) stages one hunk; tick lines and use **Stage N lines** to stage only those (it runs `git apply --cached`). New, deleted, renamed and binary files and changes at a missing end-of-file newline are refused with a message: stage those as whole files.
- **Merge conflicts:** a file in conflict shows **Resolve**. It lists each conflict block (diff3 base included) with **Ours**, **Theirs** and **Both**. **Save and mark resolved** writes the file and runs `git add` once no block is open; **Edit by hand** opens the file in the editor. **Mine**/**Theirs** on the row still take a whole side.
- **Remote hosts:** for GitHub, GitLab, Bitbucket and Azure DevOps remotes, buttons open the repository, the branch, the open file, a new pull request, or the list of pull requests on the web. For GitHub and GitLab, **Show open pull requests** lists them in the app and lets you check one out. This needs the GitHub CLI (`gh`) or GitLab CLI (`glab`), installed and signed in. For Bitbucket Cloud and Azure DevOps the list and **Create pull request here** use the host's REST API with a login saved in Settings → Git logins (Bitbucket: `username:app-password`, with the Account: Read scope so it can be checked; Azure DevOps: a personal access token). Without a saved login they keep the open-on-the-web buttons (Azure DevOps lists also work through the `az` CLI). **Clone another repository** takes any https or ssh address, or lists your GitHub repositories, then opens the clone.
- **Ctrl+P** opens a file by name.
- The editor loads the first time you open it. **Ctrl+S** saves. A dot on a tab means unsaved changes; middle-click closes a tab. Code blocks in a reply open as read-only tabs.
- A file you pick yourself outside the project can be opened and revealed; other paths outside it are refused.
- Right-click a file to create, rename, delete, copy its path, reveal it, or add it to the chat.
- **Quick edit (Ctrl+I):** select code, say what to change, and a small fast model rewrites that part. Ctrl+Z undoes it.
- **Autocomplete** (opt-in, **Settings → AI models → Editor autocomplete**): grey text suggests the next lines, and Tab accepts. Each pause in typing is one call to that model.
- Saving writes the file in place. The editor opens files up to 2 MB.
- **The change bar** lists files the agent edited, with a diff, **Keep** and **Undo** for each. Undoing a file the agent created sends it to the Recycle Bin. Your next message clears the bar; the edits stay.

## Around the chat


- **Terminal:** a shell in the project, up to three at once. Output keeps collecting while the panel is hidden, and Restart ends the shell and everything it started. Commands the agent runs (and Git in the app) do not wait on a password, a confirmation, or a pager. That question comes back as an error, instead of a prompt outside the window that nothing can answer. Opening a local app, such as a text editor, shows that app's own window and returns at once. The shell does not sit there until the window is closed. Python started from the agent, this terminal, or a standing-order check stays on two threads and off the window's cores. If memory runs low, the window freezes, or the app quits, that Python is stopped so it cannot keep the app.
- **Git:** branch, changes, commit, fetch, pull, push, checkout, history, and a pull request through GitHub's `gh` command.
- **Preview:** loads a web address. In a project with a `dev`, `start` or `serve` script, **Run npm run dev** (or the pnpm, yarn or bun form its lockfile names) starts it in the project's terminal and opens the local address it prints. The Terminal tab shows its output, and Restart there stops it.
- **Instructions:** edits `CLAUDE.md`, `AGENTS.md` and the project's `.mcp.json`.
- **Rules:** standing orders for the folder: rules added to every run, paths the agent may not edit, and checks that must pass. Checks run on both engines when a run changed files. A failure goes back to the agent with the output, up to the attempt limit you set. A team can commit `.agenticops/orders.json` with rules and protected paths. Any `checks` in that file are ignored, so a cloned repository can't run commands by itself.
- **Waiting on you** (the inbox) lists everything waiting on you across chats: a permission request from another chat waits there instead of covering the chat you are in. **Chat status** (the briefing) shows where the last three days of chats stand, and opens by itself when you come back after 8 hours away. **Ctrl+Shift+P** opens the command palette.
- Links in replies, and pages that try to open a new window, open in your browser. The Preview frame is sandboxed and can't take over the app's window.

## Manager chats

Right-click a chat and choose **Make manager**. A manager can start worker chats in the same project, send them follow-ups and wait for their results, so one agent can split a job across several. A manager needs the default engine; on a Direct model it has no worker tools.

**Several repos.** When you make a manager, the app asks whether it is for **this repo only** or whether to **add more repos**. Pick any number of folders and the manager can start workers in each of them too, each in its own git worktree of that repo and listed under that repo's project. The folders are added to your projects if they weren't already. To change the list, choose **Stop being a manager**, then **Make manager** again.

**Plan.** Only a manager with a plan is sent back to work when it stops. Write one in the chat's plan box, or the manager copies the open items from the repo's plan files (`docs/*PLAN*.md`, `ROADMAP.md`) with `set_plan`. If those are all done, it tells you the plan is complete so you can revise it. It can't replace a plan that still has open steps. To save tokens, the manager does small steps itself (a fix touching about 1-3 files, or a quick lookup), sends read-only work (research, inventory, checks) to helpers inside its own chat, on a cheap model and at most 3 at once, and starts workers only for larger independent code changes, up to the worker limit in Settings. Once the 5-hour cutoff is reached it is told to start no helpers either; this is an instruction, while the worker limit is enforced. Its briefs name the exact files and goal and tell the worker not to explore beyond them. While any of its workers runs, it gets no "plan not finished" reminder. The limit is always the Settings value; a low usage allowance never lowers it. Each worker also claims the files its prompt names; starting a worker whose files overlap a running worker's warns the manager.

**Workers**

- **Waiting on workers:** the manager's wait_for returns on the first event, not when all workers are done: a worker finishes, a worker calls `tell_manager` (a question, blocker or extra work it found), or a worker newly needs your approval. The reply says which workers are still running, and the manager calls it again for them (20-minute cap per call). A finished worker's result is condensed by the local model into a short status (done or stuck, tests, files changed, open questions) when it is installed and running; otherwise the worker's own text is shown. The local model only reports, it never answers a worker or decides. A still-running worker shows the last few lines of its output.
- **Woken when a worker finishes:** when a worker finishes, calls `tell_manager` or `ask_manager`, or needs your approval while the manager is idle (not in `wait_for`), the manager gets one message naming that worker and carries on. If the manager is mid-run, it gets the message when its run ends, unless its `wait_for` already reported it. Nothing is announced twice, and nothing re-prompts the manager on a timer while its workers run.
- **Asking the manager:** a worker that can't go on without a decision calls `ask_manager`. It wakes the manager's wait_for, which shows "waiting on your answer" with the question, and the worker waits up to 15 minutes. The manager's `send_to_chat` reaches it at once as the answer, instead of waiting for the run to end. With no reply, the worker carries on with its best judgment.
- **Managers working together:** right-click a manager and tick **Work with “…”** for each other manager it should coordinate with; tick as many as you like, and tick again to end it. Both managers are told at once, and each new session of either one is reminded who its partners are, so they message each other directly instead of waiting for you to relay.
- **Managers talking to each other:** a manager can message any other manager chat, in any project, with `message_manager` (called without a chat id, it lists them). The message arrives the same way as a worker's `tell_manager`: at once if the other manager is idle or in `wait_for`, otherwise when its current run ends. It replies with `message_manager` too. `send_to_chat` still only reaches a manager's own workers.
- **After a restart:** what the manager knows about its workers (finished, read, model, queued messages and unread worker messages) is saved in `team-state.json`, so managers and workers keep track of each other. Workers whose chat was deleted leave the roster, unless their worktree still holds unmerged work.
- Each worker is an ordinary chat. It shows in Chats, and its questions and approvals come to you in **Waiting on you**; the manager can't answer them.
- **Allow** on a worker trusts that worker's folder only. If the manager's folder is already trusted, the worker doesn't ask again, and Chat status lists it.
- Workers run in their own git worktree unless the manager says otherwise, and a worker can't become a manager.
- A worker's worktree starts from the manager's current commit (its own worktree's HEAD), not the old project folder, and `node_modules` is linked in from the main checkout (or from the manager's worktree when the main checkout's is missing or empty) so the worker can run `tsc` and the tests. A worker started with `worktree: false` runs in the manager's worktree, not the main checkout, and `start_chat` accepts the manager's worktree path as its own project. `start_chat` warns the manager when it has uncommitted files, because the worker can't see them.
- The model `start_chat` asks for is pinned: no message to a worker goes through the learned model pick, including ones the user or the phone sends, and a run resumed after a restart keeps its model. Nothing downgrades Opus to Sonnet because the allowance is low (low allowance only lowers the worker count). `wait_for` warns when the chat's recorded model differs from the request.
- **Merging:** the manager's `merge_worker` tool commits the worker's changes, merges its branch into the manager's branch, then runs `npx tsc --noEmit` and `npm test` there and reports each result and exit code. On a conflict it lists the files and undoes the merge. `plan_done` refuses while any of the manager's workers has unmerged work, and `close_worker` keeps a worker on the roster until its work is merged, unless the manager passes `discard: true` to drop work that can't merge or isn't wanted. When the merge target has uncommitted edits to the same files, `merge_worker` says so and tells the manager not to retry until they are committed. `wait_for` and `close_worker` take one id as a plain string as well as a list.
- **Open work and clean-up:** when a manager's run ends, workers it has already read are archived (hidden, restorable from Settings) and their worktrees removed if clean, without waiting for its next tool call. Unfinished plan steps and uncollected workers are saved to `open-work.md` in the project memory and shown in the next chat's start prompt; the file is removed when nothing is left. A worker's line is removed as soon as it is retired (collected, closed or merged). The dismissible **Open work** bubble above the chat shows this live list, and hides lines for workers that no longer exist. In the past-chats index (`chats-index.md`), titles are the user's own first words: memory blocks, continuation preambles and git-state packets are skipped, and a manager's worker brief shows only the first sentence of its task.
- Each worker's run has the same spending cap as any run.
- **Vibe mode:** **Settings → Manager chats**, off by default. A manager with plan steps left is sent back to work each time it stops, until it looks stuck (normally it gives up after 3 re-prods in a row with no step finished). Stuck means none of its workers did anything since its last run and it either only talked twice in a row or repeated the same tool calls as one of its last three runs, and is told to decide open questions itself rather than ask. Risks: it can run for hours, spend a lot (the spending cap still applies per run), make choices you would not, and with "Allow everything without asking" it edits and runs commands unattended. Stop it with the Stop button. Questions the agent still raises through the question tool still wait for you.
- **How many run at once:** **Settings → Manager chats** (default 2, up to 20; a value you already saved is kept). More workers finish sooner but use more of your allowance at the same time. A change applies to the next worker a manager starts; a manager chat that is already open keeps telling the agent the old number until you start a new one.
- **Stop starting workers at N% of the 5-hour limit:** **Settings → Manager chats** (default 80). At or above it, `start_chat` and local `submit_work` refuse with a plain message; workers on `direct:` (API-key) models and cloud agents are not stopped. **Resume anyway** under the sidebar meter lifts it until the window resets (or until the app restarts). The figure is read from the engine again before a worker starts, unless it is under a minute old. If the engine gives no reading, nothing is stopped.

**Models.** The manager picks each worker's model to fit its task, from every AI that is ready in your model menu: the default engine's models and each Direct provider you've added a key for. Cheap, fast models get simple mechanical work, mid models ordinary coding, and the strongest only hard design, math, security and debugging. Opus and Fable need a written reason: the manager says what Sonnet can't do, and you see it as a note in the manager's chat. Without a reason a new worker runs on the default, and a follow-up stays on the model it had. When the manager names no model, the worker runs on Sonnet, even if the manager is on Opus; a manager on an API-key model or Auto passes on its own. With a follow-up it can move a finished worker to another model and keep its conversation: up a tier when the result is wrong or stuck, down for easy leftovers, or to another provider when one hits a usage limit. The worker's model menu shows the choice, and you can change it.

**Usage limits.** A worker stopped by a usage limit continues by itself with "Continue where you left off." If another model is free (the Auto failover order) it continues there at once, unless the manager pinned a model for it. Otherwise it is parked: `wait_for` and `list_chats` show "parked until <time>" and count it as still running. It resumes when the limit resets (30-minute retries when no reset time is given). Parked workers are stored in `library.json`, so a restart still resumes them.

**Watching.** The chat header shows **Manager · n running** on a manager and **Worker of …** on a worker, which opens its manager. Each running worker has a bubble next to the manager label: click it to watch that worker live in its own window, with its commands, their output and its replies as they arrive. Click **Manager · n running** to pick any of its workers, finished ones too. **Open chat** in that window opens the worker in the main window so you can reply.

## Cloud agents

Settings → **Cloud agents** makes this desk the superadmin for agents that run on other machines (Windows, macOS or Linux; not Android). Only this desk can pair agents, make user codes, and see the reports.

**Job channel.** The desk and its agents never connect to each other. Jobs go through git: set **Job channel** to a private repository that only this desk and its agents can push to, and use it for nothing else. The desk writes each job there, signed with its key, within seconds of it being started, whether from this page, a worker, a phone or a manager chat's `submit_work`. Agents check it every 15 seconds and write their progress and results back, signed with their own keys. No ports need opening and neither side needs a public address.

**Server.** Turn on **Accept cloud agents and users** and pick a port (7377 by default). This starts the job channel and the server that worker desks and phones connect to. The desk is its own certificate authority. It makes a client certificate for every worker desk and phone, and refuses any connection that doesn't present one of them: plain HTTP, no certificate, a certificate from anywhere else, or one you have since removed. There is no browser page. When the desk gets a new address or computer name, its server certificate is re-issued under the same CA and key, so everything already set up keeps working. Windows may ask whether to let the app through the firewall.

**Adding an agent.** Make a Claude API key for the agent in the Claude Console, with a spend limit. Type a name, paste the key and click **Add agent**. The desk saves the agent script with the key, the job channel address and the agent's own signing key as one file, `agentd-NAME.mjs`. Copy it to the other machine, which needs Node 18 or newer and git that can push to the job channel, and run `node agentd-NAME.mjs`. It shows online after its first check of the channel. Keep the file private, like an SSH key: whoever has it can act as that agent and spend its key. The page sets how many agents this desk allows. **Remove** makes the desk ignore the agent from then on; revoke its API key in the Claude Console too. Agents added before the job channel can't take jobs. The page marks them: remove them and add them again.

**Linux service.** On Debian/Ubuntu or Fedora/RHEL, install `agenticops-agent_<version>_all.deb` or `agenticops-agent-<version>-1.noarch.rpm` instead (built by `scripts/build-agent-packages.sh`). Copy the agent file with `sudo install -o root -g agenticops-agent -m 0640 agentd-NAME.mjs /etc/agenticops-agent/agentd.mjs`, then run `sudo systemctl enable --now agenticops-agent`. The service runs as its own `agenticops-agent` user with its data in `/var/lib/agenticops-agent`. It still needs Node 18 or newer. It does not update itself: for a new agent version, add the agent again and replace the file.

**What an agent does.** It takes one job at a time. If the job names a git repository, the agent clones it, works on a new `agent/<job>` branch, and pushes that branch when it finishes, using that machine's own git sign-in. It can list, read and write files and run commands, all inside its job folder. It calls the Claude API with its own key and reports the tokens it used, so the monthly report still adds up; the Claude Console shows the billed usage per key.

**Desktop workers.** The agents are one pool, and the superadmin controls who may use it. **Add worker** makes a one-time join key for a person's desktop. On that desktop, they paste it into Settings → Cloud agents → **Join a pool**. That desk can then send `submit_work` jobs to the pool, and its phone pairing QR signs their phone in to the pool as that worker, so every person pairs their own phone. Your own phone needs no key. **Agents at once** is how many agents a worker may keep busy, phones included. When more than one agent is paired, you can tick which agents each worker may use. **Deny** pauses a worker and stops their jobs, and **Allow** lets them back in. **New join key** adds another desktop. **Revoke device** signs out a single desktop or phone. **Delete** signs out all of them and stops their jobs. Phones reach the superadmin desk directly, so they must be on its network. Join keys and phone pairing QRs carry that device's certificate, so share them only with the person they are for. Worker desks and phones set up before 0.1.77 need a new join key or a new scan.

**Jobs and reports.** The superadmin only controls access to the agents. Workers' prompts and results stay with them. You can start your own jobs from the page too, and each one shows its log, result and cost. **Report** totals jobs, failures, tokens, cost and minutes per user and per agent for a month. **Export CSV** saves the report as a CSV file.

## Ask the agent to arrange the desk

Anything you do with the mouse to arrange projects, chats and windows, you can also ask the agent to do: "pin this chat", "move my old chats into the archive", "put the API project at the top", "open the Git panel", "show demo.js", "use the light theme". The agent first reads the current layout, then makes the change with the same buttons you use, so the result is the same as if you had clicked.

- **Chats:** open, new, rename, pin, hide, move to another project, reorder, branch, delete.
- **Projects:** open, add a folder, expand or collapse, hide, archive, reorder, move the folder to the Recycle Bin.
- **Panels and windows:** Terminal, Git, Preview, Instructions and Standing orders under the chat or in their own windows; the project terminal, Canvas, Code, Waiting on you, Dashboard, Status, Settings, Help; the archive, hidden and other-folders rows in the sidebar.
- **Look:** theme, font sizes, which panels get their own window, and the sidebar search.

Deleting a chat or moving a folder to the Recycle Bin still asks you first, and the agent is told when you say no. Files open only from inside your projects, never key or credential files, and the app data folder cannot be added as a project. The agent cannot close the Canvas or Code window. This works in chats on the default engine; Direct chats do not have these tools.

## Canvas

**Canvas** is where the agent shows what it makes for you: reports, network and architecture diagrams, charts, tables and one-page summaries. Ask for one ("draw a network diagram of these servers", "write this up as a report") and it opens in its own window. The agent fills it with its `show_canvas` tool, as an HTML page, an SVG picture or Markdown.

- **Export:** PDF (real text, not a picture), PNG (one tall image, up to 16,000 px), HTML, SVG for a diagram, Markdown for a text document. A canvas made of pages (a carousel, a comic) exports as one PDF page per page, and as one PNG per page (`name-1.png`, `name-2.png`…).
- **The agent sees what it drew.** After showing an HTML or SVG canvas, the agent gets a picture of the result and a list of measured problems: text that overlaps, runs off the page, is cut off, is under 14 px or is too faint to read. It fixes those before telling you it is done.
- **Every canvas the chat made.** The **Canvas** button in the chat header, or the **▣ Canvas** button on the step where the agent made one, opens the newest. When the chat has made more than one, the title becomes a list: pick an earlier canvas to see and export it. A canvas shown again under the same title replaces that one (it is another round of the same piece); a new title keeps the one before. The last 20 earlier canvases are kept, on this computer only.
- **Part of the chat.** The newest canvas is saved in `canvas/<chat id>.json` in the app data folder, survives restarts, goes with the chat in desk sync (secrets hidden the same way as in the chat) and is removed when you delete the chat, along with the earlier ones.
- **Locked down.** Canvas pages can't run scripts or load anything from the internet, so images have to be embedded in the page.
- Canvas works with the default engine. Direct chats don't have the tool yet.

## Making content

Ask for a post image, a link banner, a carousel, a comic, an infographic or a one-pager, and the agent makes it in the Canvas with the tools above. Before it draws, its `content_brief` tool gives it:

- **The format.** Each one has a size and a structure. A carousel, for example, is 1080×1350 pages with a hook on the first, one idea per page and an ask on the last.
- **Facts first.** The agent reads your project (README, docs, memory, earlier chats) and uses only numbers, names and claims found there or given by you. It tells you which sources it used.
- **A checklist** of everything you asked to see, with counts and exact words, which it ticks off against the picture of the result.
- **Your house style.** Lasting preferences ("more professional, less whimsical", brand colors, fonts) are saved as `house-style.md` in the project's memory folder, so you say them once. You can edit that file.
- **A look that differs from last time.** The medium, composition, light and color scheme are drawn so they are unlike the project's last ten pieces. Palettes are computed, not picked from a list: text always reaches 7:1 contrast on the background. When you say you like or dislike a piece, looks like it come up more or less often afterwards.
- **A design kit**: shared type sizes, paper grain, shadow, halftone and hatching, and starter figures (robot, person, desk, monitor) the agent can use and dress up.

Feedback on a piece is a revision: the agent lists what changes and what stays, and edits only the first list. Without an image key the picture is drawn as vector art; with one, the agent can have the scene painted and then lay exact captions over it as real text, because image models misspell words. Looks and likes are kept per project in `content/` in the app data folder. Default engine only.

## Activity log and recovery

- **Activity log** (**Settings → Activity log**): a timeline of agent runs (shown by project folder) and their outcomes, each tool call and whether it failed, git operations, approvals and errors. Tool calls are hidden unless you tick **Show each tool call**. It keeps labels and outcomes only, never prompts, replies or secrets.
- **Crash and freeze recovery:** if the window's page crashes, or stays frozen for 15 seconds, it reloads by itself. Chats run in the app's main process, so a reload never stops them. A long tool argument is no longer re-read in full on every streamed chunk, so that work does not pin the window.
- **Image tools for the agent:** every chat on the default engine can read an attached image as text (local vision first, cloud fallback) and run one read-only `git` or `gh` status command through a local-model summary (`ops_triage`), so busywork doesn't use the paid model. With an OpenAI, Google Gemini or xAI key saved under **Settings → AI models → Direct AI providers**, it can also create an image from a prompt. It uses the first of those with a key (`gpt-image-2`, `gemini-3.1-flash-image`, `grok-imagine-image-2.0`) and moves on to the next if one fails. The agent writes an art-directed prompt, can add a style preset (editorial 3D, isometric, flat vector, photoreal, cinematic, blueprint), and can pass a reference image, such as your logo or an earlier post, to match its look (OpenAI and Gemini only). The image goes to the app's data folder, not your project. Cloudflare Workers AI works too and has a free daily allowance: add it under **Add an AI** with the address `https://api.cloudflare.com/client/v4/accounts/<your account id>/ai/v1` and an API token (its pictures are always square). Two more are added the same way and are tried first. **Google Cloud (Vertex AI):** the address `https://aiplatform.googleapis.com/v1/projects/<your project>/locations/global/publishers/google/models/<model>`, with no key; it uses the `gcloud` sign-in on the computer and says so plainly when `gcloud` is missing or signed out. **Your own image server:** any address ending in `/images/generations` that speaks the OpenAI images API and returns `b64_json`; the key is optional and reference images are not sent to it. For a scene with counts ("three managers and nine workers"), the agent first draws a flat layout sketch and checks its counts on the Canvas. The sketch then goes to the image model as the picture to paint over, so positions and counts come from the drawing and the look comes from the model (providers that take a reference image only). How the agent plans and checks what it makes is under [Making content](#making-content).

## Memory

Plain markdown files that carry over between chats, in three scopes:

- **Global:** applies everywhere.
- **Organization:** shared by repositories with the same GitHub owner.
- **Project:** this codebase, in Claude Code's own memory folder.

The agent reads the indexes at the start of a run and writes to them as it learns. Memory syncs with your chats.

**Resources.** Every chat, in every project, starts with a list of what you have beyond this computer's CPU. It has two parts. The app finds the first part itself: the cloud command-line tools on your PATH (`gcloud`, `aws`, `az`, `gh`, `docker`, `ollama` and so on) and the names, never the values, of API-key environment variables. The second part is your resource list: accounts, cloud projects, servers, GPUs, key locations and free allowances. The agent adds an entry in the same turn you tell it about one (its `save_resource` tool), corrects it under the same name, and removes it when the thing is gone. The list is encrypted on this computer next to the saved logins, never synced, and shown under **Settings → Saved logins → Resources**, where you can remove entries. It holds no passwords or keys: the agent saves those as saved logins, and the entry names the login. An older plain `resources.md` in the global memory folder is moved into the list and deleted the next time a chat starts. The agent is told to check the list before heavy work, say which resource it picked, and ask before anything that costs money.

**Memory suggestions.** Every half hour, an open model reads chats that have been quiet for 10 minutes and suggests notes to add, change or delete. A change to an existing note only stands if the new text is still about that note's topic; otherwise it becomes a new note. If your Cloud GPU (through its tunnel on port 11435) or Ollama on this computer already has `qwen3-coder:30b` or `qwen3:8b`, it uses that. Otherwise it runs `qwen3:4b-instruct` on the app's own background model server on this computer (port 11438, a 2.5 GB download on first use, stopped after five idle minutes or when memory runs low). It reads the same masked text as recall, with your leave-out list applied, and only Claude Code chats from the last three days on first use. Suggestions wait under Settings › Memory (the Memory writer switch turns the half-hourly pass off), where you can edit, keep or skip each one. Nothing is written until you keep it, and a deleted note is moved to `memory-trash` in the app's data folder, not removed. Every keep, edit and skip is logged to `memory-brain-decisions.jsonl` in the app's data folder, as training data for teaching the model what's worth remembering.

**Recall.** Every chat has a `recall` tool that searches all your past chats, in every project, by meaning and by keywords, so the agent can find earlier work when you say "that bug" or "fix all". Keyword search always works. For search by meaning, `nomic-embed-text` turns exchanges into vectors on your GPU machine when one is set up, and otherwise on this computer's background model server (a 270 MB download on first use, a batch every ten minutes). Exchanges without a vector yet are still found by keywords. Text is masked and your leave-out list applies; vectors stay in `recall` in the app's data folder.

**Memory Reader.** Before each message, the app looks up the 5 closest memory notes (by meaning and keywords) and the 3 closest past exchanges (by meaning, from recall's index) and puts them at the top of the prompt, so the agent doesn't have to call `recall` first. It is local and cheap: one query embedding through `nomic-embed-text` on this computer (Ollama if it is running, otherwise the app's own local server, or your GPU tunnel), with an 8-second limit on each. It never builds the index or downloads a model, falls back to keywords when the model isn't ready, and skips very short messages. While it is on, only the top 2,000 characters of the project's `MEMORY.md` go to the model, plus the index line of every `feedback` and `user` note further down, so your corrections and preferences are always sent. Exchanges are the masked ones recall uses with your leave-out list applied (that is how excluded work stays out), and the whole prompt goes through the usual secret scrub. Turn it off under **Settings → AI models → Memory reader**.

**Past chats.** Each run also refreshes two generated files in the project's memory folder, from the newest 300 chats of that project (older ones drop out):

- `chats-index.md`: one line per chat (date, first request, transcript path), so the agent can find earlier work by searching it.
- `chats-train.jsonl`: plain prompt and reply pairs in the `messages` format most fine-tuning tools accept, for training a model yourself. Tool calls and injected text are left out, and key-like strings, tokens, `password=` values and `{{SECRET_n}}` placeholders become `[redacted]`. Redaction follows patterns, so read the file before you train on it. It stays on this computer and is not synced.

### Memory in other agent apps

The same memory works in Claude Code on its own, the Claude desktop app and Cursor, through a small MCP server that runs without the desk. It has four tools: `recall` (the desk's search over past chats, with the same masking, leave-out list and ranking) and `memory_list`, `memory_read` and `memory_write` for the global, organization and project folders and their `MEMORY.md` indexes. Writes only go to a plain `name.md` inside a memory folder.

Build it once from a checkout (needs Node 22.6 or newer). The result is one file you can copy anywhere:

```
npm run build:memory-mcp     # writes dist-mcp/memory-mcp.mjs
```

Claude Code:

```
claude mcp add --scope user agenticops-memory -- node C:\path\to\dist-mcp\memory-mcp.mjs
```

Claude desktop app (`claude_desktop_config.json`, opened from Settings › Developer › Edit Config) and Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "agenticops-memory": {
      "command": "node",
      "args": ["C:\\path\\to\\dist-mcp\\memory-mcp.mjs"],
      "env": { "AGENTICOPS_WORKSPACE": "C:\\path\\to\\your\\project" }
    }
  }
}
```

It reads the folders the desk uses: `%APPDATA%\AgenticOps Desk` (`~/Library/Application Support/AgenticOps Desk` on macOS, `~/.config/AgenticOps Desk` on Linux) and the chats under `~/.claude` and `~/.cursor`. Change them with `AGENTICOPS_DESK_DIR` and `AGENTICOPS_HOME`. The organization and project scopes belong to a project folder: the `workspace` argument of each tool, else `AGENTICOPS_WORKSPACE`, else the folder the app started the server in. Claude Code starts it in your project; the Claude desktop app does not, so set `AGENTICOPS_WORKSPACE` there or pass `workspace`.

Recall searches by meaning when the vectors the desk made exist and `nomic-embed-text` answers on your GPU tunnel (port 11435, skipped in Local only mode) or Ollama (`OLLAMA_HOST`, default port 11434). Otherwise it searches by keywords. It does not make new vectors; the desk does that. The first search reads every transcript, which takes several seconds with thousands of chats; the index is reused for ten minutes.

## Plugins

**Settings → Plugins** (or `/plugins`) browses, installs, updates and turns off Claude Code plugins. They add slash commands, skills, agents, hooks and MCP servers, and work with the Claude Code engine, not Direct models. A plugin that ships MCP servers and needs a browser sign-in (such as Lucid) shows a **Sign in** button once it is on. It opens the sign-in page in your browser; finish signing in there within five minutes and the button reports the result. Windows only for now.

Clicking **Install** opens a confirmation under that row. If a plugin runs a setup command, you see that exact command and are asked again; **Update** asks the same way when that command has changed. A plugin runs with the agent's permissions, so install ones you trust.

## Updates

On Windows setup installs, the app checks git tags every six hours, when you open **Settings → Updates**, and when you press **Check for updates** there. A beta prerelease counts. A draft release does not.

- If only the app's own code changed, it downloads a signed patch, which loads at the next start or from **Restart to update** (which waits while a chat is running). If a patch keeps the window from opening, the next start goes back to the code before it.
- A change to Electron or an installed package needs the full installer. On a Windows setup install, **Download and install** fetches the setup for this computer's chip, checks it against the release's signed list, and runs it once the app has saved and closed. The new version opens by itself. It waits while a chat is running. Copies on 0.1.20 or older don't have this button, so they need the setup downloaded by hand once.
- Portable copies, macOS and Linux need the installer from the release page.
- The repository is public, so no sign-in is needed. If the GitHub CLI is signed in (`gh auth login`), its login is used to avoid GitHub's anonymous rate limit. The app does not carry a token.

### Crash log

When the app or one of its windows stops unexpectedly, the reason goes to `crash-log.jsonl` in the app's data folder: errors the app caught and kept running through, a window's page crashing (it reloads by itself), a helper process dying, and, on the next start, a note that the previous run never closed normally. Secrets are hidden, the home folder shows as `~`, and the file keeps the last 100 entries from the last 30 days. Crash dumps for hard crashes stay in the `Crashpad` folder next to it; nothing is uploaded. **Settings → Updates → Show crash log** opens the folder with the file selected. With sync on, the log is also copied to the sync repository (see Crash logs under Sync).

## Keyboard

| Keys | Action |
|---|---|
| Enter / Shift+Enter | Send (or guide a running chat) / new line |
| Ctrl+N | New chat |
| Ctrl+K | Focus the message box |
| Ctrl+P | Open a file |
| Ctrl+I | Quick edit |
| Ctrl+S | Save the file |
| Ctrl+Shift+E | Switch between chats and files |
| F1 | Help |

The command palette (**Ctrl+Shift+P**) lists the same actions as the `/` commands, plus New chat, Open a file, Rules, Inbox, Briefing and Use the Auto model in this chat.

## License

AgenticOps Desk is licensed under the Apache License 2.0 ([LICENSE](../LICENSE)). You may use, change and share it, including in closed products, as long as you keep the license and copyright notices. Anthropic's agent SDK and engine keep Anthropic's own terms and are not in the installer ([NOTICE](../NOTICE)).

## Several Claude accounts

**Settings → Engine & sign-in** lists the Default account (`~/.claude`) and any you add, such as `work` and `personal`, each with the email and organization it is signed in as. Pick one: every Claude Code run on this computer uses it, and nothing needs a browser sign-in after the first one. **Add and sign in** gives the account its own folder under the app's data (`claude-accounts/<name>`) and opens that account's sign-in; the login stays in that folder and is never copied or synced. Each account folder links its `projects` folder to `~/.claude/projects`, so chats, resume and memory work the same whichever account is active. **Remove** deletes the account's login folder, not the shared chats. The choice is per computer, not per chat.

**Pictures on this computer.** Settings › Providers › "Make pictures on this computer" runs Z-Image Turbo through stable-diffusion.cpp. It is offered only when an NVIDIA GPU with 12 GB of video memory (or an Apple silicon Mac with 16 GB) is found; there is no CPU fallback. The first picture downloads several GB into the app's data folder, and the size is shown before you turn it on. It is tried after your own image server and before the cloud providers.

**House style that learns.** When you tell the agent you liked a picture made by an open model (your own image server, this computer, Cloudflare), it is saved with its prompt to the training set in the app's data folder. Pictures from OpenAI, Google and xAI are not saved, because their terms forbid training on them. Settings › Providers shows how many are saved and has a **Retrain** button. It sends the set to your own image server (`scripts/image-server/server.py`), which trains a house-style add-on (a LoRA) on its GPU and uses it for every picture after that. Nothing trains unless you click.
