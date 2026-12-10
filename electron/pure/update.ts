function versionParts(v: string): number[] {
  return v
    .replace(/^v/, "")
    .split(".")
    .slice(0, 3)
    .map((n) => Number(/^(\d+)/.exec(n)?.[1] ?? 0));
}

export function isNewerVersion(a: string, b: string): boolean {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let i = 0; i < 3; i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return buildNumber(a) > buildNumber(b);
}

// Local patch builds are 0.1.88-6; a plain release tag counts as build 0, so a tag never looks newer than a build of itself.
function buildNumber(v: string): number {
  return Number(/^v?\d+\.\d+\.\d+-(\d+)$/.exec(v)?.[1] ?? 0);
}

// The version the app is running now. A patch staged for the next start has not run yet, so the one before it is still running.
// shortcut: with no earlier patch this falls back to the base app version, which has no -N build number.
export function runningVersion(state: { version?: string | null; previous?: string | null; trial?: boolean; tried?: boolean }, base: string): string {
  if (state.trial && !state.tried) return state.previous ?? base;
  return state.version ?? base;
}

// Plain v1.2.3 only: patch manifests carry a plain version. Beta is the prerelease flag on the GitHub release.
export function isReleaseTag(tag: string): boolean {
  return /^v\d+\.\d+\.\d+$/.test(tag);
}

// The newest vX.Y.Z tag after current. Annotated tags arrive twice; the peeled name is the same tag.
export function newestTag(refs: string[], current: string): string | null {
  const here = current.startsWith("v") ? current : `v${current}`;
  let best = "";
  const seen = new Set<string>();
  for (const ref of refs) {
    const tag = ref.trim().replace(/^refs\/tags\//, "").replace(/\^\{\}$/, "");
    if (!isReleaseTag(tag) || seen.has(tag)) continue;
    seen.add(tag);
    if (!isNewerVersion(tag, here)) continue;
    if (!best || isNewerVersion(tag, best)) best = tag;
  }
  return best || null;
}

export type PatchManifest = {
  version: string;
  shell: string;
  tar: string;
  files: Array<{ path: string; sha256: string }>;
  // Setup file name -> SHA-256. The setups aren't code-signed, so this signed list is what vouches for them.
  installers?: Record<string, string>;
};

// The setup for this chip in a signed manifest for tag, or a reason it can't be used.
export function installerFor(manifest: PatchManifest, tag: string, arch: string): { name: string; sha256: string } | string {
  if (`v${manifest.version}` !== tag || !isReleaseTag(tag)) return "The update's manifest is for another version.";
  // Combined setup first; releases before the combined-only change list per-arch setups only.
  const name = [`win-setup.exe`, `win-${arch}-setup.exe`].map((s) => `AgenticOps-Desk-${manifest.version}-${s}`).find((n) => manifest.installers?.[n]) ?? "";
  const sha256 = manifest.installers?.[name];
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return `${tag} has no installer for this computer. Download it from the release page.`;
  return { name, sha256 };
}

// A patch only replaces code, so Electron and the installed packages have to be what it was built against.
export function patchShell(electron: string, dependencies: Record<string, string>): string {
  return `${electron}|${JSON.stringify(dependencies)}`;
}

// Why this signed manifest can't be applied, or null. Signed or not, nothing may write outside the patch's own folder.
export function patchRefusal(manifest: PatchManifest, here: { current: string; shell: string; bad: string[] }): string | null {
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version) || !isNewerVersion(manifest.version, here.current)) return "This copy is already up to date.";
  if (here.bad.includes(manifest.version)) return `Update ${manifest.version} failed to start here earlier.`;
  if (manifest.shell !== here.shell) return "The update changes more than the app's own code.";
  const entry = /^dist-electron\/main\.js$/;
  const safe = (p: string) => /^(dist|dist-electron)\/[\w.@~+/-]+$/.test(p) && !p.split("/").includes("..");
  const bad = manifest.files.find((f) => !safe(f.path) || !/^[a-f0-9]{64}$/.test(f.sha256));
  if (bad) return `The update lists an unsafe file: ${bad.path}.`;
  if (!manifest.files.some((f) => entry.test(f.path))) return "The update is missing the app's entry file.";
  return null;
}
