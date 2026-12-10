# Keyboard context and version checks

The Windows recorder captures Ctrl/Alt + A-Z shortcuts and Delete, Escape, Tab, Enter, and F1-F12. Modifier keys are retained. Ordinary typing is recorded as a redacted `type` event; typed text is never retained. Input identity comes from Windows UI Automation, and may be blank or ambiguous. It is not necessarily the HTML ID, a source-code variable, or the ID of an object created inside an editor.

Settings shows the running application version. **Periksa update** queries the latest published GitHub release and only offers a numerically newer stable version. Network failures are shown separately from an up-to-date result. **Buka unduhan resmi** opens the project's release page; finish any active recording first. Installation remains manual: download and run the Windows installer. This does not synchronize versions automatically across a classroom and does not install updates silently.

## Verify a Windows download

Download the installer and `SHA256SUMS.txt` from the same official release. Compare the entry for the installer with the output of `Get-FileHash -Algorithm SHA256 -LiteralPath <installer>`. Check the Windows digital-signature details or run `Get-AuthenticodeSignature -LiteralPath <installer>` and verify that the signature is valid and the publisher is the expected organization.

The GitHub Actions tag build requires `WINDOWS_CSC_LINK` and `WINDOWS_CSC_KEY_PASSWORD` in repository secrets. Configure `WINDOWS_PUBLISHER_CERT_SHA256` as a repository variable from the approved signing certificate. Both the installer and unpacked application must have a valid timestamped signature from that publisher before the release job can publish. Branch CI builds remain suitable for automated testing.
