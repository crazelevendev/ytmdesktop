# Builds a Windows installer of this fork without changing the system PATH.
#
# Usage (from PowerShell, in the repository folder):
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1
#   powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1 -NodeDir "D:\tools\node-22"
# Or double-click build-windows.cmd at the root of the repository.

param(
  # Folder that contains node.exe (standalone Node.js zip)
  [string]$NodeDir = "",
  # Skip the tests
  [switch]$SkipTests
)

. (Join-Path $PSScriptRoot "common.ps1")
if (-not $NodeDir) { $NodeDir = $DefaultNodeDir }

# 1. Node.js and pnpm (PATH of this process only)
Use-Node $NodeDir

# 2. Go to the repository root
Set-Location $RepoRoot
Write-Host "Repository: $RepoRoot"

# 3. Dependencies
Step "Installing dependencies"
Run "pnpm" @("install", "--frozen-lockfile")

# 4. Tests
if (-not $SkipTests) {
  Step "Running tests"
  Run "pnpm" @("test")
}

# 5. Build the installer
Step "Building the installer (this takes a few minutes)"
Run "pnpm" @("make", "--targets", "@electron-forge/maker-squirrel")

# 6. Result
$OutDir = Join-Path $RepoRoot "out\make\squirrel.windows\x64"
$Setup = Get-ChildItem -Path $OutDir -Filter "*Setup.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $Setup) { Fail "Build finished but no Setup.exe was found in '$OutDir'." }

Write-Host ""
Write-Host "Done. Installer:" -ForegroundColor Green
Write-Host "  $($Setup.FullName)"
Start-Process explorer.exe -ArgumentList "/select,`"$($Setup.FullName)`""
