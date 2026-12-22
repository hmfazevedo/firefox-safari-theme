<#
.SYNOPSIS
  Removes the Safari-style Firefox theme completely. install.ps1 puts it back whenever you want.

.DESCRIPTION
  1. Deletes the theme files from <profile>\chrome\ and, if it is still this repository's one, <profile>\user.js.
  2. Resets the Firefox settings the theme set (the ones listed in user.js, plus its own extensions.uc.* options) by removing
     them from prefs.js: without this, the dark theme and the other forced settings would stay after the files are gone.
     prefs.js is saved first in <profile>\theme-backup\<date>\.
  3. Deletes the loader (config.js and defaults\pref\config-prefs.js) from Firefox's installation folder. This needs
     administrator rights only if the folder is protected: the script then restarts itself elevated (a permission prompt appears).
  Then QUIT Firefox COMPLETELY (no firefox.exe process left) and start it again.

  Not touched: your bookmarks, passwords, extensions and history, and the theme-backup folder (see -RemoveBackups).

  Windows PowerShell 5.1 or later. If scripts are blocked: powershell -ExecutionPolicy Bypass -File .\uninstall.ps1

.PARAMETER ProfilePath
  Profile folder. Default: the profile Firefox uses by default (installs.ini / profiles.ini).

.PARAMETER FirefoxPath
  Firefox installation folder. Default: found from the registry, otherwise C:\Program Files\Mozilla Firefox.

.PARAMETER SkipLoader
  Does not touch the installation folder (no elevation).

.PARAMETER KeepSettings
  Does not touch prefs.js: Firefox keeps the settings the theme had set (dark theme forced, etc.).

.PARAMETER ResetToolbar
  Also resets the toolbar layout to Firefox's default (removes browser.uiCustomization.state from prefs.js). Without it your
  layout is kept, including the New Tab button the theme moved to the end of the bar.

.PARAMETER RemoveBackups
  Also deletes <profile>\theme-backup (the previous versions of the files that install.ps1 replaced).

.PARAMETER DryRun
  Shows what would be done, without changing anything.

.PARAMETER Force
  Continues even if Firefox is running (not recommended: Firefox rewrites prefs.js when it quits and would undo step 2).

.EXAMPLE
  .\uninstall.ps1 -DryRun
  .\uninstall.ps1
  .\uninstall.ps1 -ResetToolbar -RemoveBackups
#>
param(
  [string]$ProfilePath,
  [string]$FirefoxPath,
  [switch]$SkipLoader,
  [switch]$KeepSettings,
  [switch]$ResetToolbar,
  [switch]$RemoveBackups,
  [switch]$DryRun,
  [switch]$Force,
  [switch]$Elevated   # internal: elevated restart, only handles the installation folder
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$LoaderFiles = @('config.js', 'defaults\pref\config-prefs.js')

# Find-Firefox and Find-Profile are the same as in install.ps1 (kept in both so each script works on its own).
function Find-Firefox {
  foreach ($key in 'HKLM:\SOFTWARE\Mozilla\Mozilla Firefox', 'HKLM:\SOFTWARE\WOW6432Node\Mozilla\Mozilla Firefox') {
    if (Test-Path $key) {
      $current = (Get-ItemProperty $key).CurrentVersion
      if ($current) {
        $dir = (Get-ItemProperty "$key\$current\Main" -ErrorAction SilentlyContinue).'Install Directory'
        if ($dir -and (Test-Path (Join-Path $dir 'firefox.exe'))) { return $dir }
      }
    }
  }
  return 'C:\Program Files\Mozilla Firefox'
}
if (-not $FirefoxPath) { $FirefoxPath = Find-Firefox }

function Remove-Loader {
  foreach ($rel in $LoaderFiles) {
    $dst = Join-Path $FirefoxPath $rel
    if (Test-Path $dst) { Remove-Item $dst -Force; Write-Host "  removed: $dst" }
  }
}

if ($Elevated) {
  Remove-Loader
  Start-Sleep -Seconds 2
  exit 0
}

function Find-Profile {
  $base = Join-Path $env:APPDATA 'Mozilla\Firefox'
  $ini = Join-Path $base 'profiles.ini'
  if (-not (Test-Path $ini)) { throw "profiles.ini not found ($ini): give the profile with -ProfilePath." }
  $text = Get-Content $ini -Raw
  $resolve = {
    param($path, $relative)
    $p = $path.Trim().Replace('/', '\')
    if ($relative) { Join-Path $base $p } else { $p }
  }
  $installs = Join-Path $base 'installs.ini'
  if (Test-Path $installs) {
    $m = [regex]::Match((Get-Content $installs -Raw), '(?m)^Default=(.+)$')
    if ($m.Success) {
      $p = & $resolve $m.Groups[1].Value ($m.Groups[1].Value -notmatch '^[A-Za-z]:')
      if (Test-Path $p) { return $p }
    }
  }
  foreach ($section in [regex]::Split($text, '(?m)^(?=\[)')) {
    if ($section -match '(?m)^Default=1' -and $section -match '(?m)^Path=(.+)$') {
      $relative = $section -notmatch '(?m)^IsRelative=0'
      $p = & $resolve $Matches[1] $relative
      if (Test-Path $p) { return $p }
    }
  }
  $found = [regex]::Matches($text, '(?m)^Path=(.+)$') | ForEach-Object { & $resolve $_.Groups[1].Value $true } |
    Where-Object { (Test-Path $_) -and ($_ -match 'default-release') } | Select-Object -Unique
  if (@($found).Count -eq 1) { return @($found)[0] }
  throw "Could not tell which profile to use ($(@($found).Count) candidates): give it with -ProfilePath (see about:profiles in Firefox)."
}

if (-not $ProfilePath) { $ProfilePath = Find-Profile }
if (-not (Test-Path $ProfilePath)) { throw "Profile not found: $ProfilePath" }
Write-Host "Profile        : $ProfilePath"
Write-Host "Firefox folder : $FirefoxPath"

if ((Get-Process firefox -ErrorAction SilentlyContinue) -and -not $DryRun -and -not $Force) {
  throw "Firefox is running: quit it COMPLETELY (no firefox.exe left in Task Manager), then run this script again."
}

$stamp = Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'
$backup = Join-Path $ProfilePath "theme-backup\$stamp"
$repoUserJs = Join-Path $root 'profile\user.js'
$userJsRemoved = $false

# ---- 1/3 Theme files in the profile ----
Write-Host "`n1/3  Theme files in the profile"
foreach ($name in (Get-ChildItem (Join-Path $root 'profile\chrome') -File).Name) {
  $f = Join-Path $ProfilePath "chrome\$name"
  if (Test-Path $f) {
    if ($DryRun) { Write-Host "  [dry run] would remove $f" } else { Remove-Item $f -Force; Write-Host "  removed: $f" }
  }
}
$chromeDir = Join-Path $ProfilePath 'chrome'
if ((Test-Path $chromeDir) -and -not (Get-ChildItem $chromeDir -Force) -and -not $DryRun) {
  Remove-Item $chromeDir -Force
  Write-Host "  removed: $chromeDir (empty)"
}
$uj = Join-Path $ProfilePath 'user.js'
if (Test-Path $uj) {
  if ((Get-FileHash $uj).Hash -eq (Get-FileHash $repoUserJs).Hash) {
    $userJsRemoved = $true
    if ($DryRun) { Write-Host "  [dry run] would remove $uj" } else { Remove-Item $uj -Force; Write-Host "  removed: $uj" }
  } else {
    Write-Host "  user.js left alone (it is not this repository's one): its settings stay in force"
  }
}

# ---- 2/3 Firefox settings the theme set ----
Write-Host "`n2/3  Settings in prefs.js"
$prefsFile = Join-Path $ProfilePath 'prefs.js'
if ($KeepSettings) {
  Write-Host "  skipped (-KeepSettings)"
} elseif (-not (Test-Path $prefsFile)) {
  Write-Host "  no prefs.js: nothing to reset"
} else {
  $exact = New-Object System.Collections.Generic.List[string]
  if ($userJsRemoved -or -not (Test-Path $uj)) {
    # the settings listed in this repository's user.js (read from the file, so the list never goes stale)
    foreach ($m in [regex]::Matches((Get-Content $repoUserJs -Raw), '(?m)^\s*user_pref\("([^"]+)"')) { $exact.Add($m.Groups[1].Value) }
  } else {
    Write-Host "  the settings of user.js are kept (your user.js still applies them)"
  }
  if ($ResetToolbar) { $exact.Add('browser.uiCustomization.state') }
  $prefix = 'extensions.uc.'   # the theme's own options (compact mode, macOS buttons...)

  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $kept = New-Object System.Collections.Generic.List[string]
  $gone = New-Object System.Collections.Generic.List[string]
  foreach ($line in [IO.File]::ReadAllLines($prefsFile, $utf8)) {
    $m = [regex]::Match($line, '^user_pref\("([^"]+)"')
    if ($m.Success -and ($exact.Contains($m.Groups[1].Value) -or $m.Groups[1].Value.StartsWith($prefix))) {
      $gone.Add($m.Groups[1].Value)
    } else {
      $kept.Add($line)
    }
  }
  if ($gone.Count -eq 0) {
    Write-Host "  nothing to reset"
  } elseif ($DryRun) {
    foreach ($n in $gone) { Write-Host "  [dry run] would reset $n" }
  } else {
    New-Item -ItemType Directory -Force $backup | Out-Null
    Copy-Item $prefsFile (Join-Path $backup 'prefs.js') -Force
    [IO.File]::WriteAllText($prefsFile, (($kept -join "`n") + "`n"), $utf8)
    foreach ($n in $gone) { Write-Host "  reset: $n" }
  }
}

# ---- 3/3 Loader in Firefox's installation folder ----
Write-Host "`n3/3  Loader in Firefox's installation folder"
if ($SkipLoader) {
  Write-Host "  skipped (-SkipLoader)"
} elseif ($DryRun) {
  foreach ($rel in $LoaderFiles) {
    if (Test-Path (Join-Path $FirefoxPath $rel)) { Write-Host "  [dry run] would remove $(Join-Path $FirefoxPath $rel)" }
  }
} else {
  try {
    Remove-Loader
  } catch {
    # protected folder (C:\Program Files): same script again, elevated
    Write-Host "  administrator rights needed: accept the permission prompt..."
    $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Elevated', '-FirefoxPath', "`"$FirefoxPath`"")
    try {
      Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList $argList
    } catch {
      Write-Warning "elevation refused or failed: $($_.Exception.Message)"
    }
  }
  foreach ($rel in $LoaderFiles) {
    $dst = Join-Path $FirefoxPath $rel
    Write-Host ("  {0}: {1}" -f $rel, $(if (Test-Path $dst) { 'STILL THERE (permission refused?)' } else { 'removed' }))
  }
}

# ---- Backups ----
$backups = Join-Path $ProfilePath 'theme-backup'
if ($RemoveBackups -and (Test-Path $backups)) {
  if ($DryRun) { Write-Host "`n[dry run] would remove $backups" } else { Remove-Item $backups -Recurse -Force; Write-Host "`nremoved: $backups" }
}

Write-Host "`nDone. Quit Firefox COMPLETELY (every firefox.exe) and start it again."
if (-not $DryRun -and -not $RemoveBackups -and (Test-Path $backup)) { Write-Host "prefs.js saved in: $backup" }
if (-not $ResetToolbar -and -not $DryRun) {
  Write-Host "Toolbar layout kept. To get Firefox's default layout back: menu > More tools > Customize toolbar > Restore defaults."
}
