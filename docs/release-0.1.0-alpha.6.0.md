# Rirei 0.1.0-alpha.6.0

You can now pick up a saved Claude Code task in Codex. Stop Claude and run these
commands in the Git checkout where it was working.

```sh
relay switch codex --from claude --preview
relay switch codex --from claude
```

Review the saved instructions and changed files before approving the switch.
If several sessions match, pick one during the switch or pass `--session <id>`.
Rirei checks the session and checkout again before starting Codex.

## Install or update

The CLI needs Node.js 22.12 or newer and Git. Download the tarball and
`SHA256SUMS.txt` from this release and verify the download. Stop active Relay
terminals before updating.

On macOS or Linux, run this from the download directory.

```sh
npm install --global ./taichizzz-rirei-0.1.0-alpha.6.0.tgz
```

On Windows, download `install-windows.ps1` and run it with the tarball.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install-windows.ps1 -Version 0.1.0-alpha.6.0 -PackageFile .\taichizzz-rirei-0.1.0-alpha.6.0.tgz
```

Check the installation with `relay --version` and `relay doctor --installation`.
Sign in to Codex before switching.

[CLI reference](https://github.com/taichizzz/rirei/blob/v0.1.0-alpha.6.0/docs/cli-reference.md) ·
[Windows installation](https://github.com/taichizzz/rirei/blob/v0.1.0-alpha.6.0/docs/windows-install.md)
