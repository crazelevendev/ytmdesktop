# Gets the latest official version (upstream) and merges it into the ListenBrainz branch.
#
# What it does:
#   1. Checks that there are no uncommitted changes
#   2. Adds the "upstream" remote if it is missing, then fetches upstream and origin
#   3. Updates "development" to upstream/development (fast-forward only)
#   4. Merges "development" into the feature branch
#      - A conflict in pnpm-lock.yaml only is solved automatically (the lockfile is regenerated)
#      - Any other conflict stops the script with instructions
#   5. Runs the tests
#   6. Asks before pushing both branches to your fork (origin)
#   7. Asks before building the installer
#
# Usage (from PowerShell, in the repository folder):
#   powershell -ExecutionPolicy Bypass -File .\scripts\sync-upstream.ps1
#   powershell -ExecutionPolicy Bypass -File .\scripts\sync-upstream.ps1 -Yes      (answer yes to every question)
# Or double-click sync-upstream.cmd at the root of the repository.

param(
  # Folder that contains node.exe (standalone Node.js zip)
  [string]$NodeDir = "",
  [string]$UpstreamUrl = "https://github.com/ytmdesktop/ytmdesktop.git",
  [string]$BaseBranch = "development",
  [string]$FeatureBranch = "feat/listenbrainz-scrobbler",
  # Answer yes to the questions (push, build)
  [switch]$Yes,
  [switch]$SkipTests
)

. (Join-Path $PSScriptRoot "common.ps1")
if (-not $NodeDir) { $NodeDir = $DefaultNodeDir }

Set-Location $RepoRoot
Write-Host "Repository: $RepoRoot"

# 1. Clean working tree
Step "Checking for uncommitted changes"
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail "git is not installed or not in the PATH." }
if (Test-Path (Join-Path $RepoRoot ".git\MERGE_HEAD")) {
  Fail "A merge is already in progress. Finish it (git commit) or cancel it (git merge --abort), then run this script again."
}
$changes = git status --porcelain
if ($changes) {
  Write-Host ($changes -join "`n")
  Fail "You have uncommitted changes. Commit them (git commit) or put them aside (git stash), then run this script again."
}

# 2. Remotes
Step "Fetching upstream and origin"
$remotes = git remote
if ($remotes -notcontains "upstream") {
  Write-Host "Adding remote 'upstream' -> $UpstreamUrl"
  Run "git" @("remote", "add", "upstream", $UpstreamUrl)
}
Run "git" @("fetch", "upstream")
Run "git" @("fetch", "origin")

# 3. Base branch = exact copy of upstream
Step "Updating '$BaseBranch' from upstream/$BaseBranch"
& git show-ref --verify --quiet "refs/heads/$BaseBranch"
if ($LASTEXITCODE -ne 0) {
  Run "git" @("branch", $BaseBranch, "upstream/$BaseBranch")
}
Run "git" @("checkout", $BaseBranch)
& git merge --ff-only "upstream/$BaseBranch"
if ($LASTEXITCODE -ne 0) {
  Fail "'$BaseBranch' has commits that are not in upstream. Keep your own work on '$FeatureBranch' only. To reset '$BaseBranch' to upstream (this deletes those commits): git checkout $BaseBranch; git reset --hard upstream/$BaseBranch"
}
$newCommits = git log --oneline "$FeatureBranch..$BaseBranch"
if ($newCommits) {
  Write-Host "New upstream commits:"
  Write-Host ($newCommits -join "`n")
} else {
  Write-Host "No new upstream commits."
}

# 4. Merge into the feature branch
Step "Merging '$BaseBranch' into '$FeatureBranch'"
Run "git" @("checkout", $FeatureBranch)
& git merge --no-edit $BaseBranch
if ($LASTEXITCODE -ne 0) {
  $conflicts = @(git diff --name-only --diff-filter=U)
  if ($conflicts.Count -eq 0) { Fail "git merge failed without conflicts. Read the message above." }

  if ($conflicts.Count -eq 1 -and $conflicts[0] -eq "pnpm-lock.yaml") {
    # The lockfile is generated: take upstream's and let pnpm add this branch's packages (vitest) again
    Write-Host "Only pnpm-lock.yaml is in conflict: regenerating it."
    Use-Node $NodeDir
    Run "git" @("checkout", "--theirs", "pnpm-lock.yaml")
    Run "pnpm" @("install", "--no-frozen-lockfile")
    Run "git" @("add", "pnpm-lock.yaml")
    Run "git" @("commit", "--no-edit")
  } else {
    Write-Host ""
    Write-Host "Files in conflict:" -ForegroundColor Yellow
    Write-Host ($conflicts -join "`n")
    Write-Host ""
    Write-Host "This cannot be solved automatically. Choose one:"
    Write-Host "  a) Solve it: open each file, keep both versions between <<<<<<< and >>>>>>>, then:"
    Write-Host "       git add <file>   (for each file)"
    Write-Host "       git commit --no-edit"
    Write-Host "     and run this script again (it continues from here)."
    Write-Host "  b) Cancel the merge:  git merge --abort"
    Fail "Merge conflict."
  }
}

# 5. Dependencies and tests
Use-Node $NodeDir
Step "Installing dependencies"
Run "pnpm" @("install", "--frozen-lockfile")
if (-not $SkipTests) {
  Step "Running tests"
  Run "pnpm" @("test")
}

# 6. Push
Step "Push"
$ahead = git log --oneline "origin/$FeatureBranch..$FeatureBranch" 2>$null
if (-not $ahead) {
  Write-Host "Nothing to push: your fork is already up to date."
} elseif (Confirm-Step "Push '$BaseBranch' and '$FeatureBranch' to your fork (origin)?" $Yes) {
  Run "git" @("push", "origin", $BaseBranch)
  Run "git" @("push", "origin", $FeatureBranch)
} else {
  Write-Host "Not pushed. To push later: git push origin $BaseBranch; git push origin $FeatureBranch"
}

# 7. Build
Write-Host ""
if (Confirm-Step "Build the Windows installer now?" $Yes) {
  & (Join-Path $PSScriptRoot "build-windows.ps1") -NodeDir $NodeDir -SkipTests
  exit $LASTEXITCODE
}

Write-Host ""
Write-Host "Done. '$FeatureBranch' contains the latest upstream version and ListenBrainz." -ForegroundColor Green
