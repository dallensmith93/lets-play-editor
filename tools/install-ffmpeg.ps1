$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$destination = Join-Path $PSScriptRoot 'ffmpeg'
New-Item -ItemType Directory -Force $destination | Out-Null
$archive = Join-Path $destination 'ffmpeg.zip'
Invoke-WebRequest -Uri 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -OutFile $archive
Expand-Archive -LiteralPath $archive -DestinationPath $destination -Force
Remove-Item -LiteralPath $archive
Write-Host "FFmpeg and ffprobe installed in $destination"
