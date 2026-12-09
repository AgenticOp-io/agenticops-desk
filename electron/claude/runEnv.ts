import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const PERMISSION_MODES = new Set(["default", "acceptEdits", "plan", "auto", "dontAsk"]);

export function chosenPermissionMode(raw?: string) {
  if (raw && PERMISSION_MODES.has(raw)) return raw as "default" | "acceptEdits" | "plan" | "auto" | "dontAsk";
  return "default" as const;
}

export function gitBashPath(): string | undefined {
  if (process.platform !== "win32") return undefined;
  const candidates = [
    process.env.CLAUDE_CODE_GIT_BASH_PATH ?? "",
    path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe"),
    path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

// The Microsoft Store execution alias is a 0-byte stub. Claude's PowerShell parser launches
// it with a long EncodedCommand and Windows answers "The command line is too long."
// The real pwsh.exe inside WindowsApps accepts that command line.
// Cached: it ran a blocking fsutil on every terminal open and every run.
let storePwsh: { value: string | undefined } | null = null;
export function realStorePwsh(): string | undefined {
  storePwsh ??= { value: readStorePwsh() };
  return storePwsh.value;
}

export function readStorePwsh(): string | undefined {
  const alias = path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "pwsh.exe");
  if (!existsSync(alias)) return undefined;
  let out = "";
  try {
    out = execFileSync("fsutil", ["reparsepoint", "query", alias], { encoding: "utf8", windowsHide: true, timeout: 3_000 });
  } catch {
    return undefined;
  }
  const bytes: number[] = [];
  for (const line of out.split(/\r?\n/)) {
    const hexes = line.match(/^[0-9a-f]{4}:\s+((?:[0-9a-f]{2}\s+){1,16})/i)?.[1];
    if (!hexes) continue;
    for (const hex of hexes.trim().split(/\s+/)) bytes.push(Number.parseInt(hex, 16));
  }
  const text = Buffer.from(bytes).toString("utf16le");
  const found = text.match(/[A-Z]:\\Program Files\\WindowsApps\\Microsoft\.PowerShell_[^\u0000]+?\\pwsh\.exe/i);
  return found && existsSync(found[0]) ? found[0] : undefined;
}

export function storePwshAliasOnly(): boolean {
  if (process.platform !== "win32") return false;
  const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
  const real = [
    path.join(programFiles, "PowerShell", "7", "pwsh.exe"),
    path.join(programFiles, "PowerShell", "7-preview", "pwsh.exe"),
    path.join(os.homedir(), ".dotnet", "tools", "pwsh.exe"),
  ];
  if (real.some((p) => existsSync(p))) return false;
  return existsSync(path.join(process.env.LOCALAPPDATA ?? "", "Microsoft", "WindowsApps", "pwsh.exe"));
}
