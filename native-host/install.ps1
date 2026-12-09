# Installs Windowful tabs' update helper for this folder (Windows: Chrome, Edge, Firefox), for the current user only.
#   powershell -NoProfile -ExecutionPolicy Bypass -File native-host\install.ps1 -ExtensionId <id>
# The id is the one Settings -> Version shows (chrome://extensions lists it too); without it only Firefox is set up.
# Run it again with another id (Edge's, say) to allow that one as well. native-host\uninstall.ps1 takes it all away.
param([string] $ExtensionId = '')

$ErrorActionPreference = 'Stop'
$Name = 'com.maxiikk.windowful_tabs'
$GeckoId = 'tabazing@maxiikk.github.io'
$Repository = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Target = Join-Path $env:LOCALAPPDATA 'WindowfulTabs'
$Utf8 = New-Object System.Text.UTF8Encoding $false

if (-not (Test-Path -LiteralPath (Join-Path $Repository 'manifest.json'))) { throw "No manifest.json in ${Repository}: run this from the extension's folder." }
if ($ExtensionId -eq $GeckoId) { $ExtensionId = '' } # (Firefox's id: Firefox is always set up)
if ($ExtensionId -and $ExtensionId -notmatch '^[a-p]{32}$') { throw "Not an extension id: $ExtensionId (32 letters a to p, as Settings -> Version shows it)." }
if (-not (Get-Command git -CommandType Application -ErrorAction SilentlyContinue)) { Write-Warning 'git was not found on PATH: the helper needs it to update (https://git-scm.com/download/win).' }
elseif (-not (Test-Path -LiteralPath (Join-Path $Repository '.git'))) { Write-Warning "$Repository is not a git checkout: the helper updates only a folder cloned with git." }

New-Item -ItemType Directory -Force -Path $Target | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'host.ps1') -Destination (Join-Path $Target 'host.ps1') -Force
$launcher = Join-Path $Target 'host.bat'
[IO.File]::WriteAllText($launcher, "@echo off`r`npowershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"%~dp0host.ps1`" %*`r`n", [Text.Encoding]::ASCII)

# Who may ask: this id (and the ones allowed before, for the same folder) and the Firefox add-on.
$allowed = @($GeckoId)
$configPath = Join-Path $Target 'config.json'
if (Test-Path -LiteralPath $configPath) {
  try {
    $previous = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($previous.repository -eq $Repository) { $allowed += @($previous.allowed) }
  } catch { }
}
if ($ExtensionId) { $allowed += "chrome-extension://$ExtensionId/" }
$allowed = [string[]] @($allowed | Where-Object { $_ } | Select-Object -Unique)
$origins = [string[]] @($allowed | Where-Object { $_ -like 'chrome-extension://*' })
[IO.File]::WriteAllText($configPath, (ConvertTo-Json -InputObject @{ repository = $Repository; allowed = $allowed } -Depth 3), $Utf8)

$description = 'Updates Windowful tabs from its git checkout'
$firefoxManifest = Join-Path $Target "$Name.firefox.json"
[IO.File]::WriteAllText($firefoxManifest, (ConvertTo-Json -InputObject ([ordered] @{ name = $Name; description = $description; path = $launcher; type = 'stdio'; allowed_extensions = [string[]] @($GeckoId) }) -Depth 3), $Utf8)
New-Item -Force -Path "HKCU:\Software\Mozilla\NativeMessagingHosts\$Name" -Value $firefoxManifest | Out-Null
Write-Output "Firefox: set up ($firefoxManifest)"

if ($origins.Count) {
  $chromeManifest = Join-Path $Target "$Name.json"
  [IO.File]::WriteAllText($chromeManifest, (ConvertTo-Json -InputObject ([ordered] @{ name = $Name; description = $description; path = $launcher; type = 'stdio'; allowed_origins = $origins }) -Depth 3), $Utf8)
  foreach ($key in "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$Name", "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$Name", "HKCU:\Software\Chromium\NativeMessagingHosts\$Name") {
    New-Item -Force -Path $key -Value $chromeManifest | Out-Null
  }
  Write-Output "Chrome, Edge, Chromium: set up for $($origins -join ', ')"
} else {
  Write-Output 'Chrome, Edge: not set up (no -ExtensionId given).'
}
Write-Output "The helper updates $Repository. In the extension: Settings -> Version -> Test the helper."
