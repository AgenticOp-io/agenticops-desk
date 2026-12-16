# Builds the phone app from this checkout and installs it over the one on the connected phone (wireless or USB debugging).
# Usage: pwsh scripts/install-android.ps1 [-Version 0.1.97-5]   (default: the version in package.json)
param([string]$Version)
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true

foreach ($name in "ANDROID_HOME", "JAVA_HOME") {
  if (-not [Environment]::GetEnvironmentVariable($name)) { Set-Item "env:$name" ([Environment]::GetEnvironmentVariable($name, "User")) }
}
$adb = "$env:ANDROID_HOME/platform-tools/adb.exe"
$phones = @(& $adb devices | Select-String "^(\S+)\s+device$" | ForEach-Object { $_.Matches[0].Groups[1].Value })
if ($phones.Count -ne 1) { throw "Expected one connected phone, found $($phones.Count). Turn on wireless debugging, or pair it: adb pair <ip:port>" }

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  if (-not $Version) { $Version = (Get-Content package.json -Raw | ConvertFrom-Json).version }
  npx vite build --config mobile/vite.config.ts
  npx cap sync android
  # --no-daemon: a Gradle daemon keeps the pipe open after the build and the script never returns.
  Push-Location android; try { ./gradlew.bat assembleDebug --no-daemon -q "-PdeskVersion=$Version" } finally { Pop-Location }
  & $adb -s $phones[0] install -r "android/app/build/outputs/apk/debug/AgenticOps-Remote-$Version-debug.apk"
  & $adb -s $phones[0] shell am start -n io.agenticop.desk/.MainActivity
} finally { Pop-Location }
