# Run the platform on localhost for development (Windows PowerShell 5.1+), from anywhere:
#   powershell -ExecutionPolicy Bypass -File scripts\run-local.ps1            # API :5224 + web dev :5173
#   powershell -ExecutionPolicy Bypass -File scripts\run-local.ps1 -Build     # also tsc + npm build (apps/api/wwwroot) first
#   powershell -ExecutionPolicy Bypass -File scripts\run-local.ps1 -ApiOnly   # only the API
#
# - Stops whatever already listens on 5224 / 5173 (an older API / Vite), then starts both in their own windows.
# - API: dotnet run (profile http) with ConnectionStrings:DefaultConnection = SCHED_SQL_CONN from .env and the engine
#   Python = .venv (the system Python has no sqlalchemy). Startup runs EF MigrateAsync + seeds users on that DB.
# - Web: Vite dev server (apps/web, proxies /api to :5224). Open http://localhost:5173
param(
    [switch]$Build,
    [switch]$ApiOnly
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$dotnet = Join-Path $env:USERPROFILE '.dotnet\dotnet.exe'
$python = Join-Path $root '.venv\Scripts\python.exe'
if (-not (Test-Path $dotnet)) { throw "dotnet SDK not found: $dotnet" }
if (-not (Test-Path $python)) { throw "Python venv not found: $python (create .venv and pip install -e auto_scheduling)" }

# connection string of the shared DB, same one the engine uses
$line = Get-Content (Join-Path $root '.env') | Where-Object { $_ -match '^SCHED_SQL_CONN=' } | Select-Object -First 1
if (-not $line) { throw '.env has no SCHED_SQL_CONN' }
$conn = ($line -replace '^SCHED_SQL_CONN=', '').Trim().Trim('"')

# stop old servers on the dev ports
foreach ($port in 5224, 5173) {
    $pids = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($p in $pids) {
        $name = (Get-Process -Id $p -ErrorAction SilentlyContinue).ProcessName
        Write-Host "Stopping $name (pid $p) on port $port"
        Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
    }
}

if ($Build) {
    Write-Host 'Building web (tsc + vite build -> apps/api/wwwroot)...'
    Push-Location (Join-Path $root 'apps\web')
    try {
        & npx tsc -b
        if ($LASTEXITCODE -ne 0) { throw 'tsc failed' }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
    } finally { Pop-Location }
}

# API in its own window (env vars are set only for that process)
$apiCmd = @"
`$env:ConnectionStrings__DefaultConnection = '$($conn -replace "'", "''")'
`$env:Scheduling__PythonExecutable = '$python'
`$env:ASPNETCORE_ENVIRONMENT = 'Development'
Set-Location '$root'
& '$dotnet' run --project apps/api/WorkforcePlanning.Api.csproj --launch-profile http
"@
Start-Process powershell -ArgumentList '-NoExit', '-NoProfile', '-Command', $apiCmd -WindowStyle Normal
Write-Host 'API starting on http://localhost:5224 (own window)'

if (-not $ApiOnly) {
    $webCmd = "Set-Location '$root\apps\web'; npm run dev"
    Start-Process powershell -ArgumentList '-NoExit', '-NoProfile', '-Command', $webCmd -WindowStyle Normal
    Write-Host 'Web dev starting on http://localhost:5173 (own window)'
}

# wait until the API answers (401 = up, login needed)
for ($i = 0; $i -lt 60; $i++) {
    try {
        Invoke-WebRequest -UseBasicParsing 'http://localhost:5224/api/v1/sched/working-time?month=2026-11' -TimeoutSec 3 | Out-Null
        break
    } catch {
        if ($_.Exception.Response) { break }
        Start-Sleep -Seconds 2
    }
}
Write-Host 'Ready: http://localhost:5173'
