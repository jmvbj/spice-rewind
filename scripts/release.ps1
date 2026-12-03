#Requires -Version 5.1
<#
.SYNOPSIS
  Publish the portable Windows exe as a GitHub Release (manual run).
.EXAMPLE
  powershell -File scripts\release.ps1 [-Version 0.1.0]
#>
param([string]$Version)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Fail([string]$msg) { Write-Error $msg; exit 1 }

# Resolve gh
$gh = (Get-Command gh -ErrorAction SilentlyContinue).Source
if (-not $gh) {
  $fallback = 'C:\Program Files\GitHub CLI\gh.exe'
  if (Test-Path $fallback) { $gh = $fallback } else { Fail 'gh CLI not found on PATH or at C:\Program Files\GitHub CLI\gh.exe.' }
}

# Version
if (-not $Version) {
  $Version = (Get-Content -Raw -Encoding UTF8 (Join-Path $root 'package.json') | ConvertFrom-Json).version
}
if (-not $Version) { Fail 'Could not determine version; pass -Version.' }
$tag = "v$Version"

# Auth
& $gh auth status
if ($LASTEXITCODE -ne 0) { Fail 'gh is not authenticated. Run: gh auth login' }

# Artifact
$exe = Join-Path $root "release\SPICE-Rewind-$Version-portable.exe"
if (-not (Test-Path $exe)) {
  Fail "Missing $exe. Build it first with: npm.cmd run build:desktop (set ELECTRON_MIRROR / ELECTRON_BUILDER_BINARIES_MIRROR if downloads are blocked)."
}

# Tag (non-destructive: only create if missing)
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
git rev-parse -q --verify "refs/tags/$tag" 2>&1 | Out-Null
$tagExitCode = $LASTEXITCODE
$ErrorActionPreference = $prevEap
if ($tagExitCode -ne 0) {
  git tag $tag
  if ($LASTEXITCODE -ne 0) { Fail "Failed to create tag $tag." }
  git push origin $tag
  if ($LASTEXITCODE -ne 0) { Fail "Failed to push tag $tag to origin." }
}

# Notes
$notes = Join-Path ([System.IO.Path]::GetTempPath()) "spice-rewind-notes-$Version.md"
$body = @"
# SPICE Rewind $tag

Portable Windows build (unsigned). Download ``SPICE-Rewind-$Version-portable.exe`` and run it; no installation needed.

If Windows SmartScreen warns, click **More info**, then **Run anyway**.

Web demo: https://jmvbj.github.io/spice-rewind/
"@
Set-Content -Path $notes -Value $body -Encoding UTF8

# Create or update release
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& $gh release view $tag 2>&1 | Out-Null
$relExitCode = $LASTEXITCODE
$ErrorActionPreference = $prevEap
if ($relExitCode -eq 0) {
  Write-Host "Release $tag exists; uploading asset with --clobber."
  & $gh release upload $tag $exe --clobber
} else {
  & $gh release create $tag $exe --title "SPICE Rewind $tag" --notes-file $notes
}
if ($LASTEXITCODE -ne 0) { Fail 'gh release command failed.' }
Write-Host "Done: $tag"
