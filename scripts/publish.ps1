#Requires -Version 5.1
<#
.SYNOPSIS
  Create the public GitHub repo, push main, and enable Pages (workflow build). Manual run only.
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$repo = 'jmvbj/spice-rewind'

function Fail([string]$msg) { Write-Error $msg; exit 1 }

$gh = (Get-Command gh -ErrorAction SilentlyContinue).Source
if (-not $gh) {
  $fallback = 'C:\Program Files\GitHub CLI\gh.exe'
  if (Test-Path $fallback) { $gh = $fallback } else { Fail 'gh CLI not found on PATH or at C:\Program Files\GitHub CLI\gh.exe.' }
}

& $gh auth status
if ($LASTEXITCODE -ne 0) { Fail 'gh is not authenticated. Run: gh auth login' }

# Repo + push
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& $gh repo view $repo 2>&1 | Out-Null
$repoExists = ($LASTEXITCODE -eq 0)
$origin = git remote get-url origin 2>&1
$originExit = $LASTEXITCODE
$ErrorActionPreference = $prevEap
$hasOrigin = ($originExit -eq 0 -and $origin)

if (-not $repoExists -and -not $hasOrigin) {
  & $gh repo create $repo --public --source . --remote origin --push
  if ($LASTEXITCODE -ne 0) { Fail 'gh repo create failed.' }
} else {
  if (-not $hasOrigin) {
    git remote add origin "https://github.com/$repo.git"
    if ($LASTEXITCODE -ne 0) { Fail 'Failed to add origin remote.' }
  }
  git push -u origin main
  if ($LASTEXITCODE -ne 0) { Fail 'git push failed.' }
}

# Pages (build_type=workflow)
$out = & $gh api -X POST "repos/$repo/pages" -f build_type=workflow 2>&1
if ($LASTEXITCODE -eq 0) {
  Write-Host 'Pages enabled (build_type=workflow).'
} elseif ("$out" -match '409|already') {
  Write-Host "Pages already enabled (409): $out"
  $put = & $gh api -X PUT "repos/$repo/pages" -f build_type=workflow 2>&1
  if ($LASTEXITCODE -eq 0) { Write-Host 'Pages build_type set to workflow.' }
  else { Write-Host "PUT to set build_type failed (non-fatal): $put" }
} else {
  Fail "Enabling Pages failed: $out"
}

Write-Host "Done. Site: https://jmvbj.github.io/spice-rewind/"
