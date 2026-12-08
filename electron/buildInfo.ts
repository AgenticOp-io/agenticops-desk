import { app } from "electron";

declare const __BUILD_COMMIT__: string;

// The commit this build was made from ("dev" when git was not available at build time).
export const buildCommit = typeof __BUILD_COMMIT__ === "string" ? __BUILD_COMMIT__ : "dev";
export const buildLabel = () => `v${app.getVersion()} (${buildCommit})`;
// Window title: the running build is visible, so it can be told apart from what is in the repo.
export const windowTitle = (note = "") => `AgenticOps Desk ${buildLabel()}${note ? ` ${note}` : ""}`;
