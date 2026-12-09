# Windowful tabs' update helper for Windows: a native messaging host (Chrome, Edge, Firefox) that updates the folder
# the extension is loaded from with `git pull --ff-only`. install.ps1 copies it to %LOCALAPPDATA%\WindowfulTabs with
# config.json beside it: the folder (fixed at install, never one a message names) and the extensions allowed to ask.
#
# The browser starts it and talks over stdin/stdout: each message is a 4-byte little-endian length, then that many bytes
# of UTF-8 JSON. It knows three commands and nothing else:
#   { "command": "version" }                 -> the helper's and the folder's version
#   { "command": "status" }                  -> the folder: is it a git checkout, its branch, its version
#   { "command": "pull", "build": false }    -> git pull --ff-only (and, with build, node scripts/firefox.js)
# Every answer is { ok, error?, detail, ... }; error is one of: not-git-repo, local-changes, diverged, offline,
# git-missing, auth, build-failed, unknown-command, forbidden, failed.
param([Parameter(ValueFromRemainingArguments = $true)] [string[]] $Arguments = @())

$ErrorActionPreference = 'Stop'
$HelperVersion = '1'
$MaximumMessageBytes = 64 * 1024

function Read-Exactly([System.IO.Stream] $stream, [int] $count) {
  $buffer = New-Object byte[] $count
  $offset = 0
  while ($offset -lt $count) {
    $read = $stream.Read($buffer, $offset, $count - $offset)
    if ($read -le 0) { return $null }
    $offset += $read
  }
  return , $buffer
}

function Write-Message([System.IO.Stream] $stream, $answer) {
  $json = ConvertTo-Json -InputObject $answer -Compress -Depth 5
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $stream.Write([System.BitConverter]::GetBytes([int32] $bytes.Length), 0, 4)
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
}

function Find-Git {
  $command = Get-Command git -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { return $command.Source }
  return $null
}

# Runs a program with fixed arguments in the folder (no shell, no prompts): { code, output, errors }.
function Invoke-Program([string] $program, [string] $arguments, [string] $folder) {
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $program
  $start.Arguments = $arguments
  $start.WorkingDirectory = $folder
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardInput = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $start.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
  $start.EnvironmentVariables['GCM_INTERACTIVE'] = 'never'
  $process = [System.Diagnostics.Process]::Start($start)
  $process.StandardInput.Close()
  $output = $process.StandardOutput.ReadToEndAsync()
  $errors = $process.StandardError.ReadToEndAsync()
  $process.WaitForExit()
  return @{ code = $process.ExitCode; output = $output.Result.Trim(); errors = $errors.Result.Trim() }
}

function Get-ErrorCode([string] $text) {
  if ($text -match 'Authentication failed|Permission denied \(publickey|could not read Username|could not read Password|terminal prompts disabled|returned error: 403|returned error: 401') { return 'auth' }
  if ($text -match 'Could not resolve host|unable to access|Failed to connect|Connection timed out|Network is unreachable|Could not read from remote repository|Connection refused|Operation timed out') { return 'offline' }
  return 'failed'
}

function Get-FolderVersion([string] $folder) {
  try {
    $manifest = Get-Content -LiteralPath (Join-Path $folder 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    return [string] $manifest.version
  } catch { return '' }
}

function Fail([string] $code, [string] $detail) { return @{ ok = $false; error = $code; detail = $detail; helper = $HelperVersion } }

function Open-Repository([string] $folder) {
  $git = Find-Git
  if (-not $git) { return @{ answer = (Fail 'git-missing' 'git was not found on PATH') } }
  if (-not $folder -or -not (Test-Path -LiteralPath $folder -PathType Container)) { return @{ answer = (Fail 'not-git-repo' "folder not found: $folder") } }
  $inside = Invoke-Program $git 'rev-parse --is-inside-work-tree' $folder
  if ($inside.code -ne 0 -or $inside.output -ne 'true') { return @{ answer = (Fail 'not-git-repo' $inside.errors) } }
  return @{ git = $git }
}

function Get-Status([string] $folder) {
  $opened = Open-Repository $folder
  if ($opened.answer) { return $opened.answer }
  $git = $opened.git
  $branch = Invoke-Program $git 'rev-parse --abbrev-ref HEAD' $folder
  $head = Invoke-Program $git 'rev-parse HEAD' $folder
  return @{ ok = $true; helper = $HelperVersion; repository = $folder; branch = $branch.output; before = $head.output; version = (Get-FolderVersion $folder); detail = '' }
}

function Invoke-Pull([string] $folder, [bool] $build) {
  $opened = Open-Repository $folder
  if ($opened.answer) { return $opened.answer }
  $git = $opened.git
  $changes = Invoke-Program $git 'status --porcelain --untracked-files=no' $folder
  if ($changes.output) { return Fail 'local-changes' $changes.output }
  $upstream = Invoke-Program $git 'rev-parse --abbrev-ref --symbolic-full-name @{u}' $folder
  if ($upstream.code -ne 0) { return Fail 'diverged' ("no upstream branch: " + $upstream.errors) }
  $fetch = Invoke-Program $git 'fetch --quiet' $folder
  if ($fetch.code -ne 0) { return Fail (Get-ErrorCode $fetch.errors) $fetch.errors }
  $ahead = Invoke-Program $git 'rev-list --count @{u}..HEAD' $folder
  if ($ahead.code -ne 0 -or [int] $ahead.output -gt 0) { return Fail 'diverged' ("local commits not on " + $upstream.output) }
  $before = (Invoke-Program $git 'rev-parse HEAD' $folder).output
  $pull = Invoke-Program $git 'pull --ff-only --quiet' $folder
  if ($pull.code -ne 0) {
    $code = Get-ErrorCode $pull.errors
    if ($code -eq 'failed' -and $pull.errors -match 'Not possible to fast-forward|diverg') { $code = 'diverged' }
    if ($code -eq 'failed' -and $pull.errors -match 'would be overwritten') { $code = 'local-changes' }
    return Fail $code $pull.errors
  }
  $after = (Invoke-Program $git 'rev-parse HEAD' $folder).output
  $changed = @()
  if ($before -ne $after) { $changed = @((Invoke-Program $git "diff --name-only $before $after" $folder).output -split "`n" | Where-Object { $_ } | ForEach-Object { $_.Trim() }) }
  $branch = (Invoke-Program $git 'rev-parse --abbrev-ref HEAD' $folder).output
  if ($build -and $before -ne $after) {
    $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) { return Fail 'build-failed' 'node was not found on PATH' }
    $built = Invoke-Program $node.Source 'scripts/firefox.js' $folder
    if ($built.code -ne 0) { return Fail 'build-failed' $built.errors }
  }
  return @{ ok = $true; helper = $HelperVersion; repository = $folder; branch = $branch; before = $before; after = $after; changed = [string[]] $changed; version = (Get-FolderVersion $folder); detail = '' }
}

# One message's answer. Only the three commands; the folder is always the configured one.
function Get-Answer($message, $config) {
  if (-not $message -or -not ($message -is [System.Management.Automation.PSCustomObject])) { return Fail 'unknown-command' 'not a JSON object' }
  $command = [string] $message.command
  $folder = [string] $config.repository
  switch -CaseSensitive ($command) {
    'version' { return @{ ok = $true; helper = $HelperVersion; version = (Get-FolderVersion $folder); repository = $folder; detail = '' } }
    'status' { return Get-Status $folder }
    'pull' { return Invoke-Pull $folder ($message.build -eq $true) }
    default { return Fail 'unknown-command' 'unknown command' }
  }
}

$standardInput = [Console]::OpenStandardInput()
$standardOutput = [Console]::OpenStandardOutput()
$config = $null
try { $config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $config = $null }
# The browser names the caller: Chrome its origin (chrome-extension://<id>/), Firefox the manifest's path and the add-on's id.
$allowed = $false
if ($config -and $config.allowed) { foreach ($argument in $Arguments) { if (@($config.allowed) -contains $argument) { $allowed = $true } } }

while ($true) {
  $header = Read-Exactly $standardInput 4
  if ($null -eq $header) { break }
  $length = [System.BitConverter]::ToInt32($header, 0)
  if ($length -lt 0 -or $length -gt $MaximumMessageBytes) { Write-Message $standardOutput (Fail 'failed' 'message too long'); break }
  $body = Read-Exactly $standardInput $length
  if ($null -eq $body) { break }
  try {
    if (-not $config) { $answer = Fail 'not-git-repo' 'config.json missing: run install.ps1 again' }
    elseif (-not $allowed) { $answer = Fail 'forbidden' 'caller not allowed' }
    else {
      $message = $null
      try { $message = [System.Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json } catch { $message = $null }
      $answer = Get-Answer $message $config
    }
  } catch { $answer = Fail 'failed' ([string] $_.Exception.Message) }
  Write-Message $standardOutput $answer
}
