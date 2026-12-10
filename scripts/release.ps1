# Usage: pwsh scripts/release.ps1 [-Upload]
# Checks, builds Windows, verifies all 10 installers exist, optionally uploads them. Linux builds
# must already be in release/ (build them in WSL first: both x64 and arm64).
param([switch]$Upload)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
function Step($name, $block) { Write-Host "== $name"; & $block; if ($LASTEXITCODE) { throw "$name failed" } }

$v = (Get-Content package.json -Raw | ConvertFrom-Json).version
if (git status --porcelain) { throw 'Working tree is not clean' }

Step 'typecheck' { npx tsc --noEmit }
Step 'tests' { npm test }
Step 'build windows' { npm run build }

# Windows ships only the combined (x64 + ARM64) installer and portable; in-app updates download the combined setup.
$expected = 'win-setup.exe','win-portable.exe',
  'linux-x86_64.AppImage','linux-amd64.deb','linux-arm64.AppImage','linux-arm64.deb' |
  ForEach-Object { "AgenticOps-Desk-$v-$_" }
$missing = $expected | Where-Object { -not (Test-Path "release/$_") }
if ($missing) { throw "Missing installers:`n$($missing -join "`n")" }
Write-Host "All 6 installers for $v present."

if ($Upload) {
  # In-app updates read these; without them installed apps never see the release.
  if (-not $env:PATCH_SIGNING_KEY) { $k = Join-Path ~ .agenticops-patch-key; if (-not (Test-Path $k)) { throw "Set PATCH_SIGNING_KEY or put the key in ~/.agenticops-patch-key" }; $env:PATCH_SIGNING_KEY = (Get-Content $k -Raw).Trim() }
  Step 'update patch' { node scripts/make-patch.mjs }
  $paths = @($expected | ForEach-Object { "release/$_" }) + 'release/patch.tar.gz','release/patch-manifest.json','release/patch-manifest.sig'
  gh release upload "v$v" @paths --clobber
  if ($LASTEXITCODE) { throw 'upload failed' }
}
