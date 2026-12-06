# Run from PowerShell. Both entry points use the same per-user installer.
$launcher = Join-Path $PSScriptRoot 'Install.cmd'
& $launcher --no-pause
exit $LASTEXITCODE
