# Usage: pwsh scripts/release.ps1 [-Upload]
# Checks, builds Windows, verifies all 8 installers exist, optionally uploads them. Linux builds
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

$expected = 'win-x64-setup.exe','win-x64-portable.exe','win-arm64-setup.exe','win-arm64-portable.exe',
  'linux-x86_64.AppImage','linux-amd64.deb','linux-arm64.AppImage','linux-arm64.deb' |
  ForEach-Object { "AgenticOps-Desk-$v-$_" }
$missing = $expected | Where-Object { -not (Test-Path "release/$_") }
if ($missing) { throw "Missing installers:`n$($missing -join "`n")" }
Write-Host "All 8 installers for $v present."

if ($Upload) {
  $paths = $expected | ForEach-Object { "release/$_" }
  gh release upload "v$v" @paths --clobber
  if ($LASTEXITCODE) { throw 'upload failed' }
}
