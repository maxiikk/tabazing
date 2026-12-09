# Takes Windowful tabs' update helper away again (what native-host\install.ps1 set up for the current user).
#   powershell -NoProfile -ExecutionPolicy Bypass -File native-host\uninstall.ps1
$ErrorActionPreference = 'Stop'
$Name = 'com.maxiikk.windowful_tabs'
foreach ($key in "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$Name", "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$Name", "HKCU:\Software\Chromium\NativeMessagingHosts\$Name", "HKCU:\Software\Mozilla\NativeMessagingHosts\$Name") {
  if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Force }
}
$Target = Join-Path $env:LOCALAPPDATA 'WindowfulTabs'
if (Test-Path -LiteralPath $Target) { Remove-Item -LiteralPath $Target -Recurse -Force }
Write-Output 'The update helper is uninstalled. The extension can still update from Settings -> Version by the other ways.'
