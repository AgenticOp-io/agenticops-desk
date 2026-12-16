import { PopOut, type Look } from "./PopOut";
import { PrivacySettings } from "./PrivacySettings";
import { ClaudeAccounts } from "./ClaudeAccounts";
import { SavedLogins } from "./SavedLogins";
import { SyncSettings } from "./SyncSettings";
import { ChatStorage } from "./ChatStorage";
import { CursorFolders } from "./CursorFolders";
import { ProjectCleanup } from "./ProjectCleanup";
import { ProvidersSettings } from "./ProvidersSettings";
import { AutoSettings, PluginsSettings } from "./Plugins";
import { MemorySuggestions, TrainSettings } from "./TrainSettings";
import { UsageSettings } from "./UsageSettings";
import { FleetSettings } from "./FleetSettings";
import { ActivityLog } from "./ActivityLog";
import type { DockTab } from "./Dock";
import { LOCAL_MODEL_CHOICES } from "../electron/localChoices";
import { PANELS, type PanelKey, type UiPrefs } from "./prefs";
import type { SideGroup, Setter } from "./appLib";
import type { CursorChat, CursorProject, ModelOption, PluginCommand } from "./vite-env";

// The ready Direct models, as <option>s for the reviewer, autocomplete and summary pickers.
function DirectOptions({ models }: { models: ModelOption[] }) {
  return (
    <>
      {models
        .filter((m) => m.value.startsWith("direct:") && !m.needsSetup)
        .map((m) => (
          <option key={m.value} value={m.value}>
            {m.group?.replace(/^Direct · /, "")} · {m.displayName}
          </option>
        ))}
    </>
  );
}

export function SettingsWindow({ look, popped, settingsSection, setSettingsSection, setShowSettings, prefs, patchPrefs, setPrefs, setProjects, setWorkspace, refreshTree, hiddenGroupList, hiddenChatList, unhideProject, unhideChat, reloadCursor, setChats, setActiveChat, setStatus, cli, authOk, setAuthOk, models, setModels, localModel, workspace, setDock, setPluginCmds, updateVersion, updateBusy, setUpdateBusy, updateReady, updateInstallable, updateNote, setUpdateNote, checkUpdates }: {
  look: Look;
  popped: (k: PanelKey) => boolean;
  settingsSection: string;
  setSettingsSection: Setter<string>;
  setShowSettings: Setter<boolean>;
  prefs: UiPrefs;
  patchPrefs: (partial: Partial<UiPrefs>) => void;
  setPrefs: Setter<UiPrefs>;
  setProjects: Setter<CursorProject[]>;
  setWorkspace: Setter<string>;
  refreshTree: (dir: string) => Promise<void>;
  hiddenGroupList: SideGroup[];
  hiddenChatList: CursorChat[];
  unhideProject: (key: string) => void;
  unhideChat: (id: string) => void;
  reloadCursor: () => Promise<CursorChat[]>;
  setChats: Setter<CursorChat[]>;
  setActiveChat: Setter<CursorChat | null>;
  setStatus: Setter<string>;
  cli: { found: boolean; path: string; bundled?: boolean } | null;
  authOk: boolean | null;
  setAuthOk: Setter<boolean | null>;
  models: ModelOption[];
  setModels: Setter<ModelOption[]>;
  localModel: { running: boolean; text: string; ok?: boolean };
  workspace: string;
  setDock: Setter<DockTab | null>;
  setPluginCmds: Setter<PluginCommand[]>;
  updateVersion: string;
  updateBusy: boolean;
  setUpdateBusy: Setter<boolean>;
  updateReady: boolean;
  updateInstallable: boolean;
  updateNote: string;
  setUpdateNote: Setter<string>;
  checkUpdates: () => void;
}) {
  return (
    <PopOut
      name="settings"
      title="Settings — AgenticOps Desk"
      width={720}
      height={820}
      look={look}
      windowed={popped("settings")}
      onClose={() => { setShowSettings(false); setSettingsSection(""); }}
    >
      <div className="settings">
        <div className="settings-head">
          <strong>Settings</strong>
          <button className="ghost" onClick={() => { setShowSettings(false); setSettingsSection(""); }}>
            Close
          </button>
        </div>

        {settingsSection && (
          <div className="settings-sub">
            <button className="settings-back" onClick={() => setSettingsSection("")}>
              ‹ Back
            </button>

            {settingsSection === "appearance" && (
              <>
                <div className="settings-label">Appearance</div>
                <label className="settings-row">
                  <span>Theme</span>
                  <select
                    value={prefs.theme}
                    onChange={(e) => patchPrefs({ theme: e.target.value === "light" ? "light" : "dark" })}
                  >
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                  </select>
                  <em />
                </label>
                <label className="settings-row">
                  <span>Window font size</span>
                  <input
                    type="range"
                    min={12}
                    max={28}
                    value={prefs.windowFont}
                    onChange={(e) => patchPrefs({ windowFont: Number(e.target.value) })}
                  />
                  <em>{prefs.windowFont}px</em>
                </label>
                <label className="settings-row">
                  <span>Agent list font size</span>
                  <input
                    type="range"
                    min={10}
                    max={22}
                    value={prefs.itemFont}
                    onChange={(e) => patchPrefs({ itemFont: Number(e.target.value) })}
                  />
                  <em>{prefs.itemFont}px</em>
                </label>
                <div className="settings-label">Open in their own window</div>
                <p className="settings-hint">Ticked panels open as separate windows you can move beside the chat. Unticked ones stay inside the main window. Files always opens as its own window.</p>
                {PANELS.filter((p) => p.key !== "files").map((p) => (
                  <label key={p.key} className="settings-check">
                    <input
                      type="checkbox"
                      checked={popped(p.key)}
                      onChange={(e) =>
                        patchPrefs({
                          popOut: e.target.checked ? [...prefs.popOut, p.key] : prefs.popOut.filter((k) => k !== p.key),
                        })
                      }
                    />
                    {p.label}
                  </label>
                ))}

                <div className="settings-label">Permissions</div>
                <p className="settings-hint">
                  Skip every permission prompt for commands and edits, in all folders. Questions and plan approvals still ask.
                  Only turn this on if you trust what the agent will do.
                </p>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={prefs.allowAll === true}
                    onChange={(e) => patchPrefs({ allowAll: e.target.checked })}
                  />
                  Allow everything without asking
                </label>

                <div className="settings-label">Code editor</div>
                <label className="settings-check">
                  <input type="checkbox" checked={prefs.minimap === true} onChange={(e) => patchPrefs({ minimap: e.target.checked })} />
                  Show the minimap (small file preview by the scrollbar). Applies to editors opened afterwards.
                </label>

                <div className="settings-label">Preview</div>
                <p className="settings-hint">Where a running app opens when you use Preview.</p>
                <label className="settings-check">
                  <input
                    type="radio"
                    name="previewMode"
                    checked={(prefs.previewMode ?? "inline") === "inline"}
                    onChange={() => patchPrefs({ previewMode: "inline" })}
                  />
                  Preview here (embedded in the app)
                </label>
                <label className="settings-check">
                  <input
                    type="radio"
                    name="previewMode"
                    checked={prefs.previewMode === "browser"}
                    onChange={() => patchPrefs({ previewMode: "browser" })}
                  />
                  Open in my default browser
                </label>
              </>
            )}

            {settingsSection === "privacy" && (
              <>
                <PrivacySettings mode={prefs.privacy} onMode={(privacy) => patchPrefs({ privacy })} />
                <SavedLogins privacyOn={prefs.privacy !== "standard"} />
              </>
            )}

            {settingsSection === "sync" && (
              <SyncSettings
                onChanged={() => {
                  void window.desk.listCursorProjects().then(setProjects);
                  void window.desk.getWorkspace().then((ws) => {
                    setWorkspace(ws);
                    if (ws) void refreshTree(ws);
                  });
                }}
              />
            )}

            {settingsSection === "projects" && (
              <>
                {(hiddenGroupList.length > 0 || hiddenChatList.length > 0) && (
                  <div className="settings-hidden">
                    <div className="settings-label">Hidden items</div>
                    <button
                      className="btn"
                      onClick={() => patchPrefs({ hiddenProjects: [], hiddenChats: [] })}
                    >
                      Unhide all
                    </button>
                    {hiddenGroupList.map((g) => (
                      <button key={g.key} className="more-link" onClick={() => unhideProject(g.key)}>
                        Unhide {g.name}
                      </button>
                    ))}
                    {hiddenChatList.map((c) => (
                      <button key={c.id} className="more-link" onClick={() => unhideChat(c.id)}>
                        Unhide chat: {c.title}
                      </button>
                    ))}
                  </div>
                )}
                {!hiddenGroupList.length && !hiddenChatList.length && (
                  <p className="settings-hint">Nothing is hidden.</p>
                )}
                <ProjectCleanup
                  onDone={() =>
                    void reloadCursor().then((list) => {
                      setChats(list);
                      setActiveChat((cur) => (cur ? list.find((c) => c.id === cur.id) ?? cur : cur));
                    })
                  }
                />
                <p className="settings-hint">Drag a project or chat to reorder it. Drag a project onto the archive row, or back out of it.</p>
                <div className="settings-label">Older chats</div>
                <label className="settings-row">
                  <span>
                    In each project, chats not used for this long fold under a "Show older chats" row, and hidden chats unused this long move to "Show archived chats". The top chat, pinned chats,
                    the open chat and running chats always stay. Search still finds every chat.
                  </span>
                  <select value={String(prefs.chatArchiveDays)} onChange={(e) => patchPrefs({ chatArchiveDays: Number(e.target.value) })}>
                    <option value="0">Never</option>
                    {[1, 3, 7, 14, 30, 60, 90].map((n) => (
                      <option key={n} value={String(n)}>
                        After {n} day{n === 1 ? "" : "s"}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="settings-label">Where chats live</div>
                <ChatStorage current={prefs.chatStorage} onChosen={(mode) => setPrefs((p) => ({ ...p, chatStorage: mode }))} />
                {prefs.chatStorage === "github" && <CursorFolders />}
                <div className="settings-label">Import from other tools</div>
                <p className="settings-hint">
                  Claude Code sessions typed in a terminal, and VS Code chats. An imported Claude Code session continues where it left off.
                  Importing again adds new ones and leaves chats you continued here alone.
                </p>
                <div className="signin-row">
                  <button
                    className="btn"
                    onClick={() => {
                      setStatus("Importing chats…");
                      void window.desk.importOtherTools().then(async (r) => {
                        const list = await reloadCursor();
                        setChats(list);
                        setStatus(`Imported ${r.claudeCode} Claude Code session${r.claudeCode === 1 ? "" : "s"} and ${r.vscode} VS Code chat${r.vscode === 1 ? "" : "s"}`);
                      }).catch((e) => setStatus(`Import failed: ${e instanceof Error ? e.message : String(e)}`));
                    }}
                  >
                    Import chats
                  </button>
                </div>
              </>
            )}

            {settingsSection === "engine" && (
              <>
                <div className="settings-label">Claude Code</div>
                <div className="signin-row">
                  <span>
                    {cli?.bundled ? "Ready" : cli?.found ? "Installed CLI" : "Not found"}
                    {" · "}
                    {authOk === null ? "checking sign-in…" : authOk ? "signed in" : "not signed in"}
                  </span>
                </div>
                <ClaudeAccounts prefs={prefs} patchPrefs={patchPrefs} setPrefs={setPrefs} setStatus={setStatus} setAuthOk={setAuthOk} />
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={prefs.claudeCodeOff === true}
                    onChange={(e) => patchPrefs({ claudeCodeOff: e.target.checked })}
                  />
                  Don't use Claude Code. Every run goes to the Claude API with the key saved under AI models.
                </label>
              </>
            )}

            {settingsSection === "models" && (
              <>
                <ProvidersSettings onChanged={() => void window.desk.listModels().then(setModels)} />
                <div className="settings-label">Second opinion</div>
                <label className="settings-row">
                  <span>
                    After a run changes files, a local model checks the change against your request. Its notes appear in the chat after the
                    run is done; it never restarts the agent. With no model picked, it uses the local model chosen under Summaries below; with
                    neither, no review happens.
                  </span>
                  <select value={prefs.reviewer} onChange={(e) => patchPrefs({ reviewer: e.target.value })}>
                    <option value="">Local model</option>
                    <DirectOptions models={models} />
                  </select>
                </label>
                {!models.some((m) => m.value.startsWith("direct:") && !m.needsSetup) && (
                  <p className="settings-hint">Add a provider key above (OpenAI, Gemini, Claude API…) to pick a reviewer.</p>
                )}
                <div className="settings-label">Editor autocomplete</div>
                <label className="settings-row">
                  <span>Suggest the next lines as grey text while you type (Tab accepts). Each pause in typing is one call to this model.</span>
                  <select value={prefs.autocomplete} onChange={(e) => patchPrefs({ autocomplete: e.target.value })}>
                    <option value="">Off</option>
                    <DirectOptions models={models} />
                  </select>
                </label>
                {!models.some((m) => m.value.startsWith("direct:") && !m.needsSetup) && (
                  <p className="settings-hint">Needs a Direct provider: a Claude API key (Haiku is fast and cheap) or a local Ollama model.</p>
                )}
                <div className="settings-label">Summaries</div>
                <label className="settings-row">
                  <span>
                    After each run, a local model updates a short summary of the chat. A follow-up that starts fresh sends that summary, not the
                    earlier transcript. Pick a model here only if you want a different one. The local model costs nothing.
                  </span>
                  <select value={prefs.summarizer} onChange={(e) => patchPrefs({ summarizer: e.target.value })}>
                    <option value="">Local model</option>
                    <DirectOptions models={models} />
                  </select>
                </label>
                <label className="settings-row">
                  <span>Local model for the short notes on this computer. None keeps a brief, and the agent can re-read details when it needs them.</span>
                  <select
                    value={prefs.localModelId}
                    onChange={(e) => {
                      const localModelId = e.target.value;
                      setPrefs((p) => ({ ...p, localModelId }));
                      void window.desk.saveSettings({ localModelId }).then(() => window.desk.setupLocalModel());
                    }}
                  >
                    {LOCAL_MODEL_CHOICES.map((choice) => (
                      <option key={choice.id || "none"} value={choice.id}>
                        {choice.label} — {choice.detail}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="settings-row">
                  <span>
                    Downloads the model selected above and starts it in the background. Brief notes is about 1 GB. The others are about 2 GB.
                    {localModel.text && (
                      <span className="settings-hint" role="status">
                        {" "}
                        {localModel.text}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="ghost"
                    disabled={localModel.running}
                    onClick={() => void window.desk.setupLocalModel()}
                  >
                    {localModel.running ? "Setting up…" : localModel.ok ? "Set up again" : "Set up local model"}
                  </button>
                </div>
                <div className="settings-label">Spending cap</div>
                <label className="settings-row">
                  <span>Stop a run once it has spent this much. Covers the default engine and Claude API keys; other providers don't report a price and stop after 80 steps. With a Claude sign-in the cost is an estimate.</span>
                  <select value={String(prefs.runBudgetUsd)} onChange={(e) => patchPrefs({ runBudgetUsd: Number(e.target.value) })}>
                    <option value="0">Off</option>
                    {[1, 2, 5, 10, 25, 50].map((n) => (
                      <option key={n} value={String(n)}>
                        ${n} per run
                      </option>
                    ))}
                  </select>
                </label>
                <AutoSettings models={models} chosen={prefs.autoModels} onChange={(autoModels) => patchPrefs({ autoModels })} />
              </>
            )}

            {settingsSection === "memory" && (
              <>
                <div className="settings-label">Memory reader</div>
                <label className="settings-row">
                  <span>Before each message, look up the closest memory notes and past exchanges on this computer and add them to the prompt, so the agent need not search. Skips quietly when the search index or local model isn't ready.</span>
                  <input type="checkbox" checked={prefs.memoryReader} onChange={(e) => patchPrefs({ memoryReader: e.target.checked })} />
                </label>
                <div className="settings-row">
                  <span>
                    The reader and the chat notes need the local model on this computer. It is the one picked under AI models › Summaries.
                    {localModel.text && (
                      <span className="settings-hint" role="status">
                        {" "}
                        {localModel.text}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="ghost"
                    disabled={localModel.running}
                    onClick={() => void window.desk.setupLocalModel()}
                  >
                    {localModel.running ? "Setting up…" : localModel.ok ? "Set up again" : "Set up local model"}
                  </button>
                </div>
                <div className="settings-label">Memory writer</div>
                <label className="settings-row">
                  <span>Every half hour, an open model reads chats that have gone quiet and suggests memory notes to add, change or delete. Nothing is saved until you keep it below.</span>
                  <input type="checkbox" checked={prefs.memoryWriter} onChange={(e) => patchPrefs({ memoryWriter: e.target.checked })} />
                </label>
                <MemorySuggestions />
                <div className="settings-label">Memory learner</div>
                <label className="settings-row">
                  <span>Daily retraining of the memory reader and writer models on your decisions and new chats. Needs a GPU and internet to reach a training server. Not built yet; your keep/skip decisions are already logged for it.</span>
                  <input type="checkbox" checked={prefs.memoryLearner} onChange={(e) => patchPrefs({ memoryLearner: e.target.checked })} />
                </label>
              </>
            )}

            {settingsSection === "manager" && (
              <>
                <div className="settings-label">Manager chats</div>
                <label className="settings-row">
                  <span>How many of a manager's worker chats may run at once. More finish sooner but use more of your allowance at the same time. Applies to the next worker a manager starts; a manager chat that is already open still tells the agent the old number until you start a new one.</span>
                  <select value={String(prefs.maxWorkers)} onChange={(e) => patchPrefs({ maxWorkers: Number(e.target.value) })}>
                    {[1, 2, 3, 4, 5, 6, 8, 10, 15, 20].map((n) => (
                      <option key={n} value={String(n)}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="settings-row">
                  <span>Stop starting workers at this % of the 5-hour limit. A manager's new workers are refused once the window is this full; "Resume anyway" under the sidebar meter lifts it until the window resets. Workers on API-key models are not stopped.</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={prefs.stopWorkersAt}
                    onChange={(e) => Number(e.target.value) >= 1 && Number(e.target.value) <= 100 && patchPrefs({ stopWorkersAt: Math.round(Number(e.target.value)) })}
                  />
                </label>
                <label className="settings-row">
                  <span>Max GPU per worker (MB). The most GPU memory one chat, manager or worker may reserve on a GPU (local or a GPU machine) through gpu_reserve. A GPU's total is shared by everyone holding a reservation, the desk's own training included.</span>
                  <input
                    type="number"
                    min={256}
                    step={256}
                    value={prefs.gpuPerWorkerMb}
                    onChange={(e) => Number(e.target.value) >= 256 && patchPrefs({ gpuPerWorkerMb: Math.round(Number(e.target.value)) })}
                  />
                </label>
                <p className="settings-hint">
                  <strong>Vibe mode — read the risks.</strong> A manager keeps working through every step of its plan and makes
                  the open decisions itself instead of stopping to ask you. It can run for hours and spend a lot: it only
                  stops when the plan is done, you press Stop, you hit the spending cap (Settings › AI models), or your allowance runs out. It
                  may pick options you would not have, build the wrong thing, and use up your usage limit or API credit.
                  Combined with "Allow everything without asking" it also edits files and runs commands unattended. Use it
                  on a branch or a copy, set a spending cap, and check the work afterwards.
                </p>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={prefs.vibeMode === true}
                    onChange={(e) => {
                      if (e.target.checked && !window.confirm("Vibe mode lets a manager keep working and decide for itself until its plan is finished or your tokens run out. It can spend a lot and make choices you would not. Turn it on?")) return;
                      patchPrefs({ vibeMode: e.target.checked });
                    }}
                  />
                  Vibe mode: keep the manager working through the whole plan
                </label>
              </>
            )}

            {settingsSection === "usage" && <UsageSettings />}

            {settingsSection === "fleet" && <FleetSettings />}

            {settingsSection === "train" && <TrainSettings />}

            {settingsSection === "logs" && (
              <>
                <div className="settings-label">Activity log</div>
                <p className="settings-hint">
                  A timeline of what AgenticOps Desk has done: agent runs and their outcomes, git operations, approvals and errors.
                  It stores labels and outcomes only — never prompts, replies, or secrets.
                </p>
                <ActivityLog />
              </>
            )}

            {settingsSection === "agentGuidance" && (
              <>
                <div className="settings-label">Instructions & rules</div>
                <p className="settings-hint">
                  Both shape how an agent works in a project, but they work very differently. Open them from the dock under the chat:
                  <strong>Instructions</strong> (CLAUDE.md, AGENTS.md, MCP servers) are advisory text the agent reads for context, and{" "}
                  <strong>Rules</strong> (protected paths, must-pass checks) are hard constraints the Desk enforces on every run.
                </p>
                <div className="provider-line">
                  {(["notes", "rules"] as const).map((tab) => (
                    <button
                      key={tab}
                      className="btn"
                      disabled={!workspace}
                      // The dock sits under the Settings window, so close Settings to show it.
                      onClick={() => { setDock(tab); setShowSettings(false); setSettingsSection(""); }}
                    >
                      {tab === "notes" ? "Open Instructions" : "Open Rules"}
                    </button>
                  ))}
                </div>
                {!workspace && <p className="settings-hint">Open a project folder first; both belong to a project.</p>}
                <div className="settings-row">
                  <span><strong>Instructions</strong> — <code>AGENTS.md</code> and <code>CLAUDE.md</code> are project guidance the agent reads (conventions, build/test commands, gotchas). <code>AGENTS.md</code> is the cross-tool standard, so it reaches Claude Code, Cursor, Codex and more. <code>.mcp.json</code> declares MCP servers the agent can call. These are advisory — the model may follow them, but nothing enforces them.</span>
                </div>
                <div className="settings-row">
                  <span><strong>Rules</strong> — "Standing orders" in the dock. Protected paths are refused outright (gitignore-style globs), and must-pass checks run after any file change, with failures fed back to the agent until fixed. These are enforced by the Desk, so they hold regardless of which model runs.</span>
                </div>
                <p className="settings-hint">
                  Rule of thumb: put conventions and intent in <code>AGENTS.md</code>; put things that must never happen (do-not-edit paths, required tests) in Rules.
                </p>
              </>
            )}

            {settingsSection === "plugins" && (
              <PluginsSettings onChanged={() => void window.desk.pluginCommands().then(setPluginCmds)} />
            )}

            {settingsSection === "updates" && (
              <>
                <div className="settings-label">Updates</div>
                <p className="settings-hint">Current version: {updateVersion || "checking…"}</p>
                <div className="signin-row">
                  <button className="btn" disabled={updateBusy} onClick={checkUpdates}>
                    Check for updates
                  </button>
                  {updateReady && (
                    <button
                      className="btn"
                      onClick={() =>
                        void window.desk.restartForUpdate().then(
                          (problem) => problem && setUpdateNote(problem),
                          () => setUpdateNote("Could not restart. Close and reopen the app."),
                        )
                      }
                    >
                      Restart to update
                    </button>
                  )}
                  {updateInstallable && (
                    <button
                      className="btn"
                      disabled={updateBusy}
                      onClick={() => {
                        setUpdateBusy(true);
                        setUpdateNote("Starting the download…");
                        const off = window.desk.onUpdateStep(setUpdateNote);
                        void window.desk
                          .installUpdate()
                          .then((problem) => {
                            if (problem) setUpdateNote(problem);
                          })
                          .catch(() => setUpdateNote("The update could not be installed. Try again."))
                          .finally(() => {
                            off();
                            setUpdateBusy(false);
                          });
                      }}
                    >
                      Download and install
                    </button>
                  )}
                </div>
                {updateNote && <p className="settings-hint">{updateNote}</p>}
                <div className="settings-label">Crash log</div>
                <p className="settings-hint">If the app closes or a window goes blank, the reason is written to the crash log (crash-log.jsonl). Send that file with a bug report.</p>
                <div className="signin-row">
                  <button
                    className="btn"
                    onClick={() =>
                      void window.desk.revealCrashLog().then(
                        (file) => setUpdateNote(file ? `Crash log: ${file}` : "Nothing has been recorded yet."),
                        () => setUpdateNote("Could not open the crash log folder."),
                      )
                    }
                  >
                    Show crash log
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {!settingsSection && (
          <div className="settings-index">
            <button className="settings-entry" onClick={() => setSettingsSection("appearance")}>
              <strong>Appearance</strong>
              <span>Theme, font sizes, pop-out windows, permissions, editor and preview</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("privacy")}>
              <strong>Privacy & logins</strong>
              <span>Privacy Mode and saved passwords</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("sync")}>
              <strong>Sync</strong>
              <span>Share chats, memory and settings across computers</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("projects")}>
              <strong>Chats & projects</strong>
              <span>Hidden items, cleanup, and where chats live</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("engine")}>
              <strong>Engine & sign-in</strong>
              <span>Claude Code status and sign-in</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("models")}>
              <strong>AI models</strong>
              <span>Providers, second opinion, autocomplete, summaries, spending cap, Auto</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("manager")}>
              <strong>Manager chats</strong>
              <span>How many workers run at once, and Vibe mode</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("memory")}>
              <strong>Memory</strong>
              <span>Memory reader, writer and its suggestions</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("agentGuidance")}>
              <strong>Instructions & rules</strong>
              <span>What the agent reads, and what the app enforces</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("usage")}>
              <strong>Usage</strong>
              <span>Plan limits, and tokens per engine, provider and model</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("train")}>
              <strong>Your own model</strong>
              <span>Train a model on your chats, on your GPU machine</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("fleet")}>
              <strong>Cloud agents</strong>
              <span>Pair remote agents, make user codes, set limits, reports</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("logs")}>
              <strong>Activity log</strong>
              <span>Recent runs, git operations, approvals and errors</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("plugins")}>
              <strong>Plugins</strong>
              <span>Browse, install and manage plugins</span>
            </button>
            <button className="settings-entry" onClick={() => setSettingsSection("updates")}>
              <strong>Updates</strong>
              <span>Check for a newer release</span>
            </button>
            <p className="settings-hint">
              Saved on disk and kept after restart. Right-click a project or chat to hide it.
            </p>
          </div>
        )}
      </div>
    </PopOut>
  );
}
