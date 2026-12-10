param([string]$ReleaseDirectory = 'release')

$ErrorActionPreference = 'Stop'
$expected = ([string]$env:PUBLISHER_CERT_SHA256 -replace '\s', '').ToLowerInvariant()
if ($expected -notmatch '^[a-f0-9]{64}$') {
  throw 'WINDOWS_PUBLISHER_CERT_SHA256 must contain the SHA-256 fingerprint of the approved publisher certificate.'
}

$installers = @(Get-ChildItem -LiteralPath $ReleaseDirectory -File -Filter '*.exe')
if ($installers.Count -ne 1) { throw 'Expected exactly one Windows release installer.' }
$app = Get-Item -LiteralPath (Join-Path $ReleaseDirectory 'win-unpacked/Lighthouse.exe')
foreach ($file in @($installers[0], $app)) {
  $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
  if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate -or !$signature.TimeStamperCertificate) {
    throw "A valid timestamped Authenticode signature is required for $($file.Name)."
  }
  $actual = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($signature.SignerCertificate.RawData)).ToLowerInvariant()
  if ($actual -cne $expected) { throw "Unexpected publisher certificate for $($file.Name)." }
  Write-Output "Verified publisher and timestamp for $($file.Name)."
}
