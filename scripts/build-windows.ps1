# Builds a Windows installer of this fork without changing the system PATH.
#
# Usage (from PowerShell, in the repository folder):
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1 -NodeDir "D:\tools\node-22"
# Or double-click build-windows.cmd at the root of the repository.

param(
  # Folder that contains node.exe (standalone Node.js zip). Change it here or pass -NodeDir.
  [string]$NodeDir = "E:\Projects\node-22.24",
  # Skip the tests
  [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$PnpmVersion = "12.8.1"

function Step([string]$Message) {
  Write-Host ""
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Fail([string]$Message) {
  Write-Host ""
  Write-Host "ERROR: $Message" -ForegroundColor Red
  exit 1
}

# Runs a command and stops the script if it fails (native commands do not stop on their own)
function Run([string]$Command, [string[]]$Arguments) {
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) { Fail "'$Command $($Arguments -join ' ')' failed (exit code $LASTEXITCODE)" }
}

# 1. Node.js: add it to the PATH of this process only
Step "Node.js"
if (-not (Test-Path (Join-Path $NodeDir "node.exe"))) {
  Fail "node.exe not found in '$NodeDir'. Edit `$NodeDir at the top of this script or pass -NodeDir `"<folder>`"."
}
$env:Path = "$NodeDir;" + $env:Path
$nodeVersion = (node -v)
Write-Host "node $nodeVersion ($NodeDir)"
if ([int]($nodeVersion.TrimStart("v").Split(".")[0]) -lt 22) { Fail "Node.js 22 or newer is required." }

# 2. pnpm: install it next to node.exe if needed
Step "pnpm"
$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpm -or (pnpm -v) -ne $PnpmVersion) {
  Write-Host "Installing pnpm $PnpmVersion..."
  Run "npm" @("install", "-g", "pnpm@$PnpmVersion")
}
Write-Host "pnpm $(pnpm -v)"

# 3. Go to the repository root (the folder above this script)
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot
Write-Host "Repository: $RepoRoot"

# 4. Dependencies
Step "Installing dependencies"
Run "pnpm" @("install", "--frozen-lockfile")

# 5. Tests
if (-not $SkipTests) {
  Step "Running tests"
  Run "pnpm" @("test")
}

# 6. Build the installer
Step "Building the installer (this takes a few minutes)"
Run "pnpm" @("make", "--targets", "@electron-forge/maker-squirrel")

# 7. Result
$OutDir = Join-Path $RepoRoot "out\make\squirrel.windows\x64"
$Setup = Get-ChildItem -Path $OutDir -Filter "*Setup.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $Setup) { Fail "Build finished but no Setup.exe was found in '$OutDir'." }

Write-Host ""
Write-Host "Done. Installer:" -ForegroundColor Green
Write-Host "  $($Setup.FullName)"
Start-Process explorer.exe -ArgumentList "/select,`"$($Setup.FullName)`""
