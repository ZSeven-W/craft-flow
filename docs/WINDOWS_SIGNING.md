# Windows helper signing and verification

The two native helpers in the Windows 0.5.10 preview are unsigned. The following process is for maintainers. It signs only the two executable helpers. The ZIP and its scripts still require an independently verified release digest.

1. Run `npm run build:windows`, `npm run package:windows -- OUT` and `npm run package:windows -- --verify ZIP` on the build host. Record the unsigned ZIP SHA-256, transfer it to a controlled Windows signing host and compare it with the original build digest. Use a fresh output directory.
2. Install the trusted code signing identity in CurrentUser/My and put the Windows SDK SignTool on PATH. Use your CA's HTTPS RFC 3161 endpoint. The script selects the certificate by thumbprint and uses SHA-256 for both file and timestamp digests. See [Microsoft SignTool documentation](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool).
3. In a normal PowerShell session, with the paths, digest, certificate thumbprint and URL supplied by the release owner, run

   ```powershell
   .\scripts\sign-windows.ps1 -Archive $zip -Sha256 $hash -Thumbprint $thumbprint -Timestamp $timestampUrl -Destination $newFolder
   ```

4. Both helpers must pass SignTool verification and Windows trust, timestamp and signer checks, including after re-extraction. Failure leaves the original package untouched. Extract the output to a clean staging folder. Run `.\verify-windows.ps1 -RequireSigned -SignerThumbprint $thumbprint` inside craft-flow. Never disable SmartScreen, execution policy or signature checks.
5. Before publication compare the signed ZIP against the **exact** unsigned input using `node scripts/compare-windows-package.mjs INPUT SIGNED`. Check the generated SHA256.txt against the final ZIP. Test install and update on Windows. The current preview UI and guides describe unsigned packages. Update those descriptions before building a release intended for public signing. Do not publish the test ZIP or claim that signing removes all warnings.
