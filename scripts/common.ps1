# Shared helpers for build-windows.ps1 and sync-upstream.ps1 (dot-source this file).

$ErrorActionPreference = "Stop"

# Folder that contains node.exe (standalone Node.js zip). The scripts accept -NodeDir to override it.
$DefaultNodeDir = "E:\Projects\node-22.24"
$PnpmVersion = "12.8.1"
$RepoRoot = Split-Path -Parent $PSScriptRoot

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

# Adds Node.js to the PATH of this process only, and installs pnpm next to node.exe if needed
$script:NodeReady = $false
function Use-Node([string]$NodeDir) {
  if ($script:NodeReady) { return }
  Step "Node.js"
  if (-not (Test-Path (Join-Path $NodeDir "node.exe"))) {
    Fail "node.exe not found in '$NodeDir'. Edit `$DefaultNodeDir in scripts\common.ps1 or pass -NodeDir `"<folder>`"."
  }
  $env:PATH = $NodeDir + [IO.Path]::PathSeparator + $env:PATH
  $nodeVersion = (node -v)
  Write-Host "node $nodeVersion ($NodeDir)"
  if ([int]($nodeVersion.TrimStart("v").Split(".")[0]) -lt 22) { Fail "Node.js 22 or newer is required." }

  Step "pnpm"
  $pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
  if (-not $pnpm -or (pnpm -v) -ne $PnpmVersion) {
    Write-Host "Installing pnpm $PnpmVersion..."
    Run "npm" @("install", "-g", "pnpm@$PnpmVersion")
  }
  Write-Host "pnpm $(pnpm -v)"
  $script:NodeReady = $true
}

# Asks a yes/no question. -Yes on the calling script answers yes to everything.
function Confirm-Step([string]$Question, [bool]$AssumeYes) {
  if ($AssumeYes) { return $true }
  $answer = Read-Host "$Question (y/n)"
  return $answer -match "^(y|yes|o|oui)$"
}
