$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
$dataPath = Join-Path $projectRoot 'data'
New-Item -ItemType Directory -Force $dataPath | Out-Null
$pythonPath = Join-Path $projectRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $pythonPath)) { $pythonPath = (Get-Command python).Source }
$nodePath = (Get-Command node).Source
$nextPath = Join-Path $projectRoot 'frontend\node_modules\next\dist\bin\next'
if (-not (Test-Path -LiteralPath $nextPath)) { throw 'Install the frontend first: cd frontend; npm ci' }
try {
    $health = Invoke-RestMethod 'http://127.0.0.1:8000/api/health' -TimeoutSec 2
    if ($health.status -eq 'ok') { Write-Host 'Backend is already running on port 8000.' }
} catch {
    $backendArguments = '-m uvicorn backend.app:app --app-dir "' + $projectRoot + '" --host 127.0.0.1 --port 8000'
    $backendProcess = Start-Process -FilePath $pythonPath -ArgumentList $backendArguments -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dataPath 'backend.log') -RedirectStandardError (Join-Path $dataPath 'backend-error.log')
    $backendProcess.Id | Set-Content -LiteralPath (Join-Path $dataPath 'backend.pid')
}
try {
    $null = Invoke-WebRequest 'http://127.0.0.1:3000' -UseBasicParsing -TimeoutSec 2
    Write-Host 'Frontend is already running on port 3000.'
} catch {
    $frontendProcess = Start-Process -FilePath $nodePath -ArgumentList @(('"' + $nextPath + '"'), 'dev', '--hostname', '127.0.0.1') -WorkingDirectory (Join-Path $projectRoot 'frontend') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dataPath 'frontend.log') -RedirectStandardError (Join-Path $dataPath 'frontend-error.log')
    $frontendProcess.Id | Set-Content -LiteralPath (Join-Path $dataPath 'frontend.pid')
}
$ready = $false
for ($attempt = 0; $attempt -lt 30; $attempt++) {
    try {
        $null = Invoke-RestMethod 'http://127.0.0.1:8000/api/health' -TimeoutSec 2
        $null = Invoke-WebRequest 'http://127.0.0.1:3000' -UseBasicParsing -TimeoutSec 2
        $ready = $true
        break
    } catch { Start-Sleep -Seconds 1 }
}
if (-not $ready) { throw 'Studio did not become ready. Check data/*-error.log.' }
Write-Host "Let's Play Editor is ready: http://127.0.0.1:3000"
