$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
foreach ($service in @('backend', 'frontend')) {
    $pidFile = Join-Path $projectRoot "data\$service.pid"
    if (-not (Test-Path -LiteralPath $pidFile)) { continue }
    $recordedId = [int](Get-Content -LiteralPath $pidFile -Raw).Trim()
    $managedProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$recordedId" -ErrorAction SilentlyContinue
    if ($managedProcess) {
        $command = [string]$managedProcess.CommandLine
        $sameProject = $command.IndexOf($projectRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0
        $expectedService = ($service -eq 'backend' -and $command -like '*uvicorn backend.app:app*') -or ($service -eq 'frontend' -and $command -like '*next*dev*')
        if (-not $sameProject -or -not $expectedService) {
            Write-Warning "Process $recordedId does not match this studio's $service. It was left running."
            continue
        }
        & taskkill.exe /PID $recordedId /T /F
        if ($LASTEXITCODE -ne 0) { throw "Could not stop $service process $recordedId" }
    }
    Remove-Item -LiteralPath $pidFile
}
Write-Host 'Stopped launcher-managed studio processes.'
