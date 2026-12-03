$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $projectRoot 'data\processes.json'
if (-not (Test-Path -LiteralPath $pidFile)) { Write-Host 'No launcher-managed processes.'; exit 0 }
$records = @(Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json | Where-Object { $_.id -and $_.started })
foreach ($record in $records) {
    $managedProcess = Get-Process -Id $record.id -ErrorAction SilentlyContinue
    if ($managedProcess -and $managedProcess.StartTime.ToUniversalTime().ToString('o') -eq $record.started) {
        Stop-Process -Id $managedProcess.Id
    }
}
Remove-Item -LiteralPath $pidFile
Write-Host 'Stopped launcher-managed studio processes.'
