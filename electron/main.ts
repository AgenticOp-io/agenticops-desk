import { app } from "electron";
import path from "node:path";
import { watchCrashes } from "./crashLog";
import { registerLifecycle } from "./main/lifecycle";
import { registerWindowIpc } from "./main/windows";
import { registerUpdatesIpc } from "./main/updates";
import { registerSettingsIpc } from "./main/ipcSettings";
import { registerProjectsIpc } from "./main/ipcProjects";
import { registerFilesIpc } from "./main/ipcFiles";
import { registerGitIpc } from "./main/ipcGit";
import { registerClaudeIpc } from "./main/ipcClaude";
import { registerLayoutIpc } from "./main/layout";

app.setPath("userData", dataFolder());
// A stray error in one chat or tool must not take the whole app down; each one, and every crash, goes to the crash log.
watchCrashes();

function dataFolder() {
  // Tests run the app against a throwaway folder, never the user's real chats and settings.
  if (process.env.AGENTICOPS_DESK_DATA) return path.resolve(process.env.AGENTICOPS_DESK_DATA);
  return path.join(app.getPath("appData"), "AgenticOps Desk");
}

// Start-up order matters: userData is set above before anything below reads app.getPath("userData").
registerLifecycle();
registerWindowIpc();
registerUpdatesIpc();
registerSettingsIpc();
registerProjectsIpc();
registerFilesIpc();
registerGitIpc();
registerClaudeIpc();
registerLayoutIpc();
