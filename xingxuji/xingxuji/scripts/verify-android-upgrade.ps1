param(
  [Parameter(Mandatory)][string]$Apk,
  [Parameter(Mandatory)][string]$BuildTools,
  [Parameter(Mandatory)][string]$ExpectedVersion,
  [string]$PreviousApk
)
$ErrorActionPreference = 'Stop'
$signer = Join-Path $BuildTools 'apksigner.bat'
$aapt = Join-Path $BuildTools 'aapt.exe'
# Fingerprint of the distributed 1.2.0 APK. The keystore stays outside source and ZIP.
$publishedSigner = '174966b52dc62f04f78e21b8c21a035c6464f881d6d09e48a6a3ba6654846ca6'
function Read-Package([string]$file) {
  $certificate = & $signer verify --verbose --print-certs $file
  if ($LASTEXITCODE -ne 0) { throw "Invalid APK signature: $file" }
  $digest = $certificate | Select-String '^Signer #1 certificate SHA-256 digest: ([0-9a-fA-F]{64})$'
  if (!$digest -or $digest.Matches[0].Groups[1].Value -ne $publishedSigner) { throw "APK certificate differs from published 1.2.0." }
  $manifest = & $aapt dump badging $file
  if ($LASTEXITCODE -ne 0) { throw "Unreadable Android manifest: $file" }
  $package = $manifest | Select-String "^package: name='com\.xingxuji\.app' versionCode='(\d+)' versionName='([^']+)'"
  if (!$package) { throw 'Unexpected Android application ID.' }
  return @{ Code=[long]$package.Matches[0].Groups[1].Value; Version=$package.Matches[0].Groups[2].Value }
}
$current = Read-Package $Apk
$parts = $ExpectedVersion.Split('.')
$code = [int]$parts[0] * 1000000 + [int]$parts[1] * 1000 + [int]$parts[2]
if ($current.Version -ne $ExpectedVersion -or $current.Code -ne $code) { throw 'APK version and release version differ.' }
if ($PreviousApk) {
  $previous = Read-Package $PreviousApk
  if ($previous.Code -ge $current.Code) { throw 'Upgrade must increase the Android versionCode.' }
}
Write-Output "APK upgrade metadata verified: com.xingxuji.app $ExpectedVersion ($code), SHA-256 $publishedSigner"
