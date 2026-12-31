// Which stable-diffusion.cpp release files run on this computer. Only GPU builds: a CPU fallback is never offered.
export function sdAssets(platform: string, arch: string, names: string[]): string[] {
  const want: RegExp[] =
    platform === "win32" && arch === "x64"
      ? [/^sd-master-.+-bin-win-cuda12-x64\.zip$/, /^cudart-sd-bin-win-cu12-x64\.zip$/]
      : platform === "linux" && arch === "x64"
        ? [/^sd-master-.+-bin-Linux-Ubuntu-.+-x86_64-cuda12\.zip$/]
        : platform === "darwin" && arch === "arm64"
          ? [/^sd-master-.+-bin-Darwin-macOS-.+-arm64\.zip$/]
          : [];
  const found = want.map((re) => names.find((n) => re.test(n)));
  return found.every(Boolean) ? (found as string[]) : [];
}
