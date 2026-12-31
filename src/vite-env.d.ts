/// <reference types="vite/client" />
import type { LayoutRequest } from "../electron/pure/layout";

export type TermRunView = { id: string; command: string; background: boolean; status: "running" | "done" | "failed"; output: string; startedAt: number };
export type RunPhase = "starting" | "thinking" | "tool" | "writing" | "waiting" | "pushing" | "approval";

export type ApprovalQuestion = {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: Array<{ label: string; description?: string }>;
};

export type ApprovalRequest = {
  requestId: string;
  toolName: string;
  summary: string;
  detail: string;
  reason?: string;
  questions?: ApprovalQuestion[];
  canAlways?: boolean;
  remember?: boolean;
};

export type UsageInfo = {
  costUsd: number;
  contextTokens: number;
  contextWindow: number;
  model?: string;
};
export type UsageTally = { input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number; calls: number };
export type WorkerGate = { window: { percent: number; resetsAt: number | null } | null; lifted: boolean; note: string | null };
export type UsageRow ={ source: string; model: string; today: UsageTally; week: UsageTally; month: UsageTally; daily: number[] };
export type PlanWindow = { id: string; label: string; percent: number | null; resetsAt: number | null };
export type PlanLimits = { updatedAt: number; subscription: string | null; windows: PlanWindow[]; note?: string };
export type UsageReport = { rows: UsageRow[]; plan: PlanLimits | null };
export type ActivityEvent = {
  at: number;
  kind: "run" | "tool" | "git" | "approval" | "error" | "system";
  chatId?: string;
  title?: string;
  model?: string;
  action?: string;
  outcome: "started" | "ok" | "failed" | "denied" | "info";
  note?: string;
};
export type ModelOption = {
  value: string;
  displayName: string;
  description?: string;
  group?: string;
  family?: string;
  needsSetup?: "key" | "models";
  pinned?: boolean;
};
export type ProviderStatus = {
  id: string;
  label: string;
  hasKey: boolean;
  keyRejected: boolean;
  needsKey: boolean;
  keyHint: string;
  baseUrl: string;
  editableModels: boolean;
  models: string[];
  ready: boolean;
  removable?: boolean;
};
export type ImageAttachment = { mediaType: string; data: string; name?: string };
export type InstalledPlugin = { id: string; version?: string; scope?: string; enabled: boolean; installPath?: string; mcp?: boolean };
export type AvailablePlugin = { pluginId: string; name: string; description?: string; marketplaceName: string; installCount?: number };
export type Marketplace = { name: string; source?: string; repo?: string; url?: string };
export type PluginCommand = {
  command: string;
  plugin: string;
  pluginId: string;
  kind: "command" | "skill";
  description: string;
  enabled: boolean;
};
export type AutoStatus = {
  order: Array<{ value: string; label: string; restingUntil?: number; reason?: string }>;
  chats: Record<string, string>;
};
export type PluginResult = { ok: boolean; output: string; confirm?: { command: string; sha256: string } };
export type PrivacyStatus = {
  mode: "standard" | "protect" | "local";
  stored: number;
  encrypted: boolean;
  pinned: Array<{ index: number; masked: string }>;
};

export type Orders = {
  rules: string[];
  protect: string[];
  checks: string[];
  maxFixes: number;
  // Read-only, from the repo's .agenticops/orders.json; only on what orders:get returns.
  team?: { rules: string[]; protect: string[] };
};
export type WatchInfo = { chatId: string; file: string; pattern: string };
// Manager chats, and each worker chat's manager (electron/team.ts).
export type Team = { managers: string[]; workers: Record<string, string>; plans: Record<string, { text: string; done: boolean }[]>; repos: Record<string, string[]>; partners: Record<string, string[]> };
export type CanvasDoc = { chatId: string; title: string; kind: "html" | "svg" | "markdown"; content: string };
export type TeamOrder = {
  id: string;
  managerId?: string;
  title?: string;
  prompt?: string;
  model?: string;
  text?: string;
  // Set when the worker runs in another of the manager's repos.
  folder?: string;
  projectId?: string;
  projectName?: string;
  slug?: string;
};

export type BriefingItem = {
  chatId: string;
  title: string;
  project: string;
  lastUsedAt: number;
  state: "running" | "waiting" | "error" | "done";
  asked: string;
  answer: string;
  changes: number;
};

export type ClaudeEvent = {
  kind: "status" | "line" | "thinking" | "tool" | "error" | "done" | "approval" | "approval_done" | "changes" | "usage" | "models" | "todos" | "plan" | "note" | "route" | "subagent";
  model?: string;
  learned?: boolean;
  todos?: Array<{ content: string; status: string }>;
  // "changes": files Claude edited in this chat that the user has not kept or undone yet.
  files?: string[];
  usage?: UsageInfo;
  models?: ModelOption[];
  text?: string;
  detail?: string;
  sessionId?: string;
  running?: boolean;
  phase?: RunPhase;
  chatId?: string;
  id?: string;
  approval?: ApprovalRequest;
};

export type CursorProject = {
  id?: string;
  name: string;
  path: string;
  slug: string;
  exists: boolean;
  chatCount: number;
  lastChatAt: number | null;
  lastUsedAt?: number;
  remote?: string;
};

export type CursorChat = {
  id: string;
  slug: string;
  projectPath: string | null;
  projectName: string;
  projectId?: string;
  projectMovedAt?: number;
  title: string;
  updatedAt: number;
  lastUsedAt?: number;
  size: number;
  pinned?: boolean;
  mode?: string;
  model?: string;
  parentId?: string;
};

export type CleanupRow = { id: string; name: string; path: string; exists: boolean; chats: number };
export type CleanupProposal = { from: CleanupRow; to: CleanupRow; bothExist: boolean };

export type CursorChatDetail = CursorChat & {
  messages: Array<{ role: "user" | "assistant" | "system"; text: string }>;
  files: string[];
};

declare global {
  interface Window {
    desk: {
      getWorkspace: () => Promise<string>;
      openFolder: () => Promise<string>;
      setWorkspace: (dir: string) => Promise<string>;
      listDir: (dir: string) => Promise<Array<{ name: string; path: string; isDir: boolean }>>;
      openWork: (workspace: string) => Promise<string[]>;
      readFile: (filePath: string) => Promise<string>;
      writeFile: (filePath: string, contents: string) => Promise<boolean>;
      searchFiles: (query: string) => Promise<Array<{ name: string; path: string; rel: string }>>;
      // Declarations named like the query (git repos only): "@handleLogin" → src/auth.ts line 12.
      searchSymbols: (query: string) => Promise<Array<{ name: string; kind: string; line: number; path: string; rel: string }>>;
      pickFile: () => Promise<string | null>;
      revealInFolder: (filePath: string) => Promise<boolean>;
      listCursorProjects: () => Promise<CursorProject[]>;
      addProject: (dir?: string) => Promise<CursorProject[]>;
      onLayoutDo: (cb: (id: string, req: LayoutRequest | { action: "view" }) => void) => () => void;
      layoutDone: (id: string, reply: { ok: boolean; text: string }) => void;
      removeProject: (dir: string) => Promise<CursorProject[]>;
      listCursorChats: (projectPath?: string) => Promise<CursorChat[]>;
      readCursorChat: (slug: string, id: string) => Promise<CursorChatDetail | null>;
      catchClaudeUp: (chat?: { slug?: string; id?: string; workspace?: string } | null) => Promise<{
        title: string;
        chatId: string;
      }>;
      touchChat: (chatId: string, projectPath?: string | null) => Promise<void>;
      upsertChat: (chat: CursorChat) => Promise<void>;
      saveThread: (chatId: string, messages: unknown[], entered?: boolean) => Promise<void>;
      probeClaude: () => Promise<{ found: boolean; path: string; bundled: boolean }>;
      onFirstRun: (cb: (s: { text: string; failed: boolean; github?: boolean; noCli?: boolean }) => void) => () => void;
      retryFirstRun: () => Promise<void>;
      firstRunUseLocal: () => Promise<{ ok: boolean; note: string }>;
      onSetup: (cb: (text: string) => void) => () => void;
      signIn: (account?: string) => Promise<boolean>;
      completeAt: (req: { model: string; file: string; language: string; before: string; after: string }) => Promise<string>;
      quickEdit: (req: {
        file: string;
        language: string;
        before: string;
        selection: string;
        after: string;
        instruction: string;
      }) => Promise<{ text: string; model: string }>;
      listPlugins: (refresh?: boolean) => Promise<{ installed: InstalledPlugin[]; available: AvailablePlugin[] }>;
      listMarketplaces: () => Promise<Marketplace[]>;
      addMarketplace: (source: string) => Promise<PluginResult>;
      removeMarketplace: (name: string) => Promise<PluginResult>;
      installPlugin: (id: string, acceptSha?: string) => Promise<PluginResult>;
      uninstallPlugin: (id: string) => Promise<PluginResult>;
      enablePlugin: (id: string, on: boolean) => Promise<PluginResult>;
      signInPlugin: (id: string) => Promise<PluginResult>;
      updatePlugin: (id: string, acceptSha?: string) => Promise<PluginResult>;
      pluginDetails: (id: string) => Promise<string>;
      pluginCommands: (all?: boolean) => Promise<PluginCommand[]>;
      updateMarketplace: (name?: string) => Promise<PluginResult>;
      autoStatus: () => Promise<AutoStatus>;
      wakeAuto: (model?: string) => Promise<AutoStatus>;
      usageReport: () => Promise<UsageReport>;
      workerGate: () => Promise<WorkerGate>;
      liftWorkerGate: () => Promise<WorkerGate>;
      stopSubagent: (chatId: string, taskId: string) => Promise<void>;
      activityReport: () => Promise<ActivityEvent[]>;
      opsTriage: (command: string) => Promise<{ ok: boolean; command: string; summary: string | null; raw: string }>;
      describeImage: (img: { mediaType: string; data: string; name?: string }) => Promise<string | null>;
      refreshPlanLimits: () => Promise<PlanLimits | null>;
      listProviders: () => Promise<ProviderStatus[]>;
      setProvider: (id: string, patch: { key?: string | null; models?: string[]; baseUrl?: string }) => Promise<ProviderStatus[]>;
      loadProviderModels: (id: string) => Promise<ProviderStatus[]>;
      addProvider: (input: { label: string; baseUrl: string }) => Promise<ProviderStatus[]>;
      removeProvider: (id: string) => Promise<ProviderStatus[]>;
      imageLocalInfo: () => Promise<{ supported: boolean; on: boolean; text: string }>;
      imageTrainInfo: () => Promise<{ count: number; server: boolean; state: string; message: string }>;
      startImageTraining: () => Promise<{ count: number; server: boolean; state: string; message: string }>;
      setImageLocal: (on: boolean) => Promise<{ supported: boolean; on: boolean; text: string }>;
      localModelStatus: () => Promise<{ running: boolean; text: string; ok?: boolean }>;
      setupLocalModel: () => Promise<{ running: boolean; text: string; ok?: boolean }>;
      onLocalModel: (cb: (s: { running: boolean; text: string; ok?: boolean }) => void) => () => void;
      authStatus: (account?: string) => Promise<{ ok: boolean; email: string; org: string }>;
      removeClaudeAccount: (name: string) => Promise<import("./prefs").UiPrefs>;
      runClaude: (payload: {
        prompt: string;
        resume?: boolean;
        permissionMode?: string;
        history?: Array<{ role: string; text: string }>;
        chatId: string;
        workspace?: string;
        model?: string;
        pinModel?: boolean;
        images?: ImageAttachment[];
      }) => Promise<boolean>;
      listModels: () => Promise<ModelOption[]>;
      changedFiles: (chatId: string) => Promise<string[]>;
      // Contents before Claude's first edit in this chat; null when Claude created the file.
      changeBase: (chatId: string, filePath: string) => Promise<string | null>;
      revertChanges: (chatId: string, paths?: string[]) => Promise<string[]>;
      keepChanges: (chatId: string, paths?: string[]) => Promise<string[]>;
      createPath: (target: string, isDir: boolean) => Promise<boolean>;
      renamePath: (from: string, to: string) => Promise<boolean>;
      deletePath: (target: string) => Promise<boolean>;
      runningChats: () => Promise<string[]>;
      stopClaude: (chatId?: string) => Promise<boolean>;
      answerApproval: (payload: {
        chatId: string;
        requestId: string;
        allow: boolean;
        always?: boolean;
        answers?: Record<string, string>;
        message?: string;
      }) => Promise<boolean>;
      getSettings: () => Promise<import("./prefs").UiPrefs>;
      saveSettings: (prefs: Partial<import("./prefs").UiPrefs>) => Promise<import("./prefs").UiPrefs>;
      privacyStatus: () => Promise<PrivacyStatus>;
      pinSecret: (value: string) => Promise<PrivacyStatus>;
      unpinSecret: (index: number) => Promise<PrivacyStatus>;
      forgetPlaceholders: () => Promise<PrivacyStatus>;
      onClaudeEvent: (cb: (event: ClaudeEvent) => void) => () => void;
      onWorkspaceChanged: (cb: () => void) => () => void;
      onFlushThreads: (cb: () => void) => () => void;
      threadsFlushed: () => void;
      forgetSession: (chatId: string) => Promise<boolean>;
      patchChat: (id: string, patch: Partial<CursorChat>) => Promise<CursorChat | null>;
      deleteChat: (id: string) => Promise<void>;
      searchMessages: (query: string) => Promise<string[]>;
      gitStatus: (cwd: string) => Promise<{ ok: boolean; branch: string; lines: string; diff: string }>;
      gitCommit: (cwd: string, message: string) => Promise<{ ok: boolean; output: string }>;
      gitFetch: (cwd: string) => Promise<{ ok: boolean; output: string }>;
      gitPull: (cwd: string) => Promise<{ ok: boolean; output: string }>;
      gitPush: (cwd: string) => Promise<{ ok: boolean; output: string }>;
      gitHistory: (cwd: string) => Promise<{ ok: boolean; output: string }>;
      gitCheckout: (cwd: string, branch: string) => Promise<{ ok: boolean; output: string }>;
      gitPullRequest: (cwd: string, title: string, body: string) => Promise<{ ok: boolean; output: string }>;
      gitChanges: (cwd: string) => Promise<{
        ok: boolean;
        output: string;
        repo: boolean;
        branch?: string;
        upstream?: string;
        ahead?: number;
        behind?: number;
        head?: string;
        root?: string;
        files?: import("../electron/pureFeatures").GitFile[];
        remote?: import("../electron/pureFeatures").RemoteHost | null;
      }>;
      gitStage: (cwd: string, paths: string[]) => Promise<{ ok: boolean; output: string }>;
      gitUnstage: (cwd: string, paths: string[]) => Promise<{ ok: boolean; output: string }>;
      gitResolve: (cwd: string, paths: string[], side: "ours" | "theirs") => Promise<{ ok: boolean; output: string }>;
      gitDiscard: (cwd: string, paths: string[], untracked: boolean) => Promise<{ ok: boolean; output: string }>;
      gitShowHead: (cwd: string, file: string) => Promise<string>;
      gitBranches: (cwd: string) => Promise<{ name: string; remote: boolean; upstream: string; current: boolean }[]>;
      gitLog: (cwd: string) => Promise<{ sha: string; short: string; author: string; when: string; refs: string; subject: string }[]>;
      gitCommitWith: (cwd: string, message: string, opts: { all?: boolean; amend?: boolean }) => Promise<{ ok: boolean; output: string }>;
      gitPublish: (cwd: string) => Promise<{ ok: boolean; output: string }>;
      gitNewBranch: (cwd: string, name: string) => Promise<{ ok: boolean; output: string }>;
      gitHunks: (cwd: string, file: string, staged: boolean) => Promise<{ ok: boolean; output: string; hunks: { header: string; lines: string[] }[] }>;
      gitApplyHunk: (cwd: string, file: string, staged: boolean, hunk: number, lines?: number[]) => Promise<{ ok: boolean; output: string }>;
      gitPrs: (cwd: string, kind: string) => Promise<{ ok: boolean; output: string; prs: { number: number; title: string; branch: string; author: string; url: string }[] }>;
      gitPrCheckout: (cwd: string, kind: string, num: number) => Promise<{ ok: boolean; output: string }>;
      gitRepos: () => Promise<{ nameWithOwner: string; url: string; description: string }[]>;
      gitClone: (remote: string) => Promise<{ ok: boolean; output: string; path?: string }>;
      syncStatus: () => Promise<{
        url: string;
        ok: boolean;
        note: string;
        cursor: "off" | "partial" | "full";
        projects: Array<{ id: string; remote: string; name: string; local: string | null }>;
      }>;
      setSyncUrl: (url: string, account?: { host: string; user: string } | null) => Promise<{
        url: string;
        ok: boolean;
        note: string;
        cursor: "off" | "partial" | "full";
        projects: Array<{ id: string; remote: string; name: string; local: string | null }>;
      }>;
      gitLogins: () => Promise<{ logins: Array<{ id: string; kind: "github" | "gitlab" | "bitbucket" | "azure"; host: string; user: string; source: "gh" | "glab" | "token" }>; pins: Record<string, string>; owners: Record<string, string> }>;
      loginRepos: (id: string) => Promise<{ ok: boolean; note: string; repos: Array<{ name: string; url: string }> }>;
      addLogin: (kind: string, host: string, token: string) => Promise<{ ok: boolean; note: string }>;
      removeLogin: (id: string) => Promise<{ ok: boolean; note: string }>;
      pinLogin: (remote: string, id: string) => Promise<void>;
      createSyncRepo: (account?: { host: string; user: string } | null) => Promise<{
        url: string;
        ok: boolean;
        note: string;
        cursor: "off" | "partial" | "full";
        projects: Array<{ id: string; remote: string; name: string; local: string | null }>;
      }>;
      setCursorIntegration: (mode: "off" | "partial" | "full") => Promise<{
        url: string;
        ok: boolean;
        note: string;
        cursor: "off" | "partial" | "full";
        projects: Array<{ id: string; remote: string; name: string; local: string | null }>;
      }>;
      syncNow: () => Promise<{
        url: string;
        ok: boolean;
        note: string;
        cursor: "off" | "partial" | "full";
        projects: Array<{ id: string; remote: string; name: string; local: string | null }>;
      }>;
      chatFolder: (chatId: string) => Promise<{ folder: string; changed: boolean } | null>;
      moveChat: (chatId: string, projectId: string | null) => Promise<CursorChat | null>;
      locateProject: (projectId: string) => Promise<boolean>;
      trashProject: (dir: string) => Promise<{ ok: boolean; note: string } | null>;
      listCredentials: () => Promise<{
        encrypted: boolean;
        logins: Array<{ name: string; kind: "password" | "token" | "ssh-key"; username: string; host: string; use: string; passphrase?: boolean }>;
      }>;
      saveCredential: (input: { name: string; kind: string; username: string; host: string; secret: string; passphrase?: string }) => Promise<{ ok: boolean; note: string }>;
      removeCredential: (name: string) => Promise<{ ok: boolean; note: string }>;
      listResources: () => Promise<{ name: string; details: string; login?: string; checked: string }[]>;
      removeResource: (name: string) => Promise<{ ok: boolean; note: string }>;
      cloneMissingRepos: () => Promise<{ ok: boolean; output: string }>;
      phoneRepos: () => Promise<Array<{ repo: string; on: boolean; added: boolean }>>;
      setPhoneRepo: (repo: string, action: "on" | "off" | "add" | "remove") => Promise<Array<{ repo: string; on: boolean; added: boolean }>>;
      phonePairQr: (totp?: string) => Promise<{ ok: boolean; image?: string; login?: string; code?: string; error?: string; enroll?: { image: string; text: string }; needTotp?: boolean }>;
      findLocalRepos: () => Promise<{ ok: boolean; output: string }>;
      trainState: () => Promise<import("../electron/trainModel").TrainState>;
      trainSetup: (patch: { host?: string; leaveOut?: string[] }) => Promise<import("../electron/trainModel").TrainState>;
      trainPreview: () => Promise<import("../electron/trainModel").TrainState>;
      trainStart: () => Promise<import("../electron/trainModel").TrainState>;
      trainCheck: () => Promise<import("../electron/trainModel").TrainState>;
      brainState: () => Promise<import("../electron/memoryBrain").BrainState>;
      brainRun: () => Promise<import("../electron/memoryBrain").BrainState>;
      brainDecide: (id: string, keep: boolean, body?: string) => Promise<import("../electron/memoryBrain").BrainState>;
      fleetState: () => ReturnType<typeof import("../electron/fleet").fleetState>;
      fleetSetup: (patch: { on?: boolean; port?: number; maxAgents?: number; channel?: string }) => ReturnType<typeof import("../electron/fleet").fleetState>;
      fleetAddAgent: (name: string, apiKey: string) => ReturnType<typeof import("../electron/fleet").fleetAddAgent>;
      fleetRemoveAgent: (id: string) => Promise<void>;
      fleetAddUser: (name: string, maxAgents: number, agentIds: string[]) => Promise<string>;
      fleetUpdateUser: (id: string, patch: { maxAgents?: number; agentIds?: string[]; revoke?: boolean; newCode?: boolean; revokeDevice?: string; signOutAll?: boolean; paused?: boolean }) => Promise<void>;
      poolState: () => ReturnType<typeof import("../electron/pool").poolState>;
      poolJoin: (key: string) => Promise<string | null>;
      poolLeave: () => Promise<void>;
      fleetSubmit: (input: { prompt: string; repo?: string; agentId?: string; model?: string }) => Promise<string | null>;
      fleetCancel: (id: string) => Promise<void>;
      fleetReport: (month: string) => Promise<import("../electron/fleetCore").ReportRow[]>;
      fleetExport: (month: string) => Promise<string | null>;
      storageStatus: () => Promise<{ mode: string; cursorChats: number }>;
      setChatStorage: (mode: string) => Promise<{ ok: boolean; note: string }>;
      reviewCursorRemoval: () => Promise<{
        folders: Array<{ path: string; bytes: number }>;
        keep: string | null;
        report: { chats: number; converted: number; recovered: number; already: number; empty: number; errors: string[] } | null;
        archive: string;
      }>;
      removeCursorFolders: () => Promise<{ ok: boolean; note: string; failed: string[] } | null>;
      projectCleanupPlan: () => Promise<CleanupProposal[]>;
      applyProjectCleanup: (merges: Array<{ from: string; to: string }>) => Promise<{ moved: number; backup: string }>;
      restartForUpdate: () => Promise<string | null>;
      crashLogs: () => Promise<Array<{ at: number; version: string; platform: string; device: string; process: string; reason: string; stack?: string }>>;
      revealCrashLog: () => Promise<string | null>;
      cloneSyncedProject: (remote: string, projectId: string) => Promise<{ ok: boolean; output: string; path?: string }>;
      readProjectDoc: (cwd: string, name: string) => Promise<string>;
      writeProjectDoc: (cwd: string, name: string, contents: string) => Promise<boolean>;
      termRuns: (chatId: string) => Promise<TermRunView[]>;
      termStop: (chatId: string, id: string) => Promise<boolean>;
      openShell: (cwd: string) => Promise<{ id: string; backlog: string }>;
      restartShell: (cwd: string) => Promise<{ id: string; backlog: string }>;
      writeShell: (id: string, text: string) => Promise<boolean>;
      closeShell: (id: string) => Promise<boolean>;
      focusPopout: (name: string) => Promise<boolean>;
      expectPopout: (frameName: string) => void;
      spellGuess: (word: string) => string | null;
      onShellData: (cb: (payload: { cwd: string; chunk: string }) => void) => () => void;
      checkForUpdate: () => Promise<{
        current: string;
        latest: string | null;
        url: string | null;
        note: string;
        patch: { ready: boolean; note: string };
        canInstall: boolean;
      }>;
      onUpdateStep: (cb: (step: string) => void) => () => void;
      installUpdate: () => Promise<string | null>;
      previewCommand: (cwd: string) => Promise<string | null>;
      openExternal: (url: string) => Promise<boolean>;
      importOtherTools: () => Promise<{ claudeCode: number; vscode: number }>;
      worktreeGet: (chatId: string, folder: string) => Promise<{ path: string; branch: string } | null>;
      worktreeCreate: (chatId: string, folder: string) => Promise<{ path: string; branch: string } | string>;
      worktreeMerge: (chatId: string) => Promise<{ ok: boolean; note: string }>;
      worktreeRemove: (chatId: string) => Promise<{ ok: boolean; note: string }>;
      getOrders: (cwd: string) => Promise<Orders>;
      setOrders: (cwd: string, next: Partial<Orders>) => Promise<Orders>;
      originsOf: (file: string) => Promise<Array<{ chatId: string; prompt: string; at: number }>>;
      briefing: (sinceMs: number) => Promise<BriefingItem[]>;
      getTeam: () => Promise<Team>;
      setPlan: (chatId: string, text: string) => Promise<Team>;
      setManager: (chatId: string, on: boolean, repos?: string[]) => Promise<Team | string>;
      setPartner: (a: string, b: string, on: boolean) => Promise<Team | string>;
      onTeamChanged: (cb: (team: Team) => void) => () => void;
      onWorkerRetired: (cb: (id: string) => void) => () => void;
      onCanvas: (cb: (doc: CanvasDoc | null) => void) => () => void;
      canvasOpen: (chatId: string) => Promise<void>;
      codeOpen: (file?: string) => Promise<void>;
      codePush: (s: unknown) => void;
      codeState: () => Promise<unknown>;
      onCodeState: (cb: (s: unknown) => void) => () => void;
      codeAct: (a: unknown) => void;
      onCodeAct: (cb: (a: unknown) => void) => () => void;
      codeTake: () => Promise<string>;
      onCodeFile: (cb: (p: string) => void) => () => void;
      canvasGet: (chatId: string) => Promise<CanvasDoc | null>;
      canvasList: (chatId: string) => Promise<CanvasDoc[]>;
      canvasExport: (format: "pdf" | "png", html: string, name: string) => Promise<boolean>;
      onTeam: (cb: (kind: "start" | "send", order: TeamOrder) => void) => () => void;
      listWatches: (chatId?: string) => Promise<WatchInfo[]>;
      addWatch: (chatId: string) => Promise<WatchInfo[]>;
      removeWatch: (chatId: string, file: string) => Promise<WatchInfo[]>;
    };
  }
}
