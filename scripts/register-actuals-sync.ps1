# Register the daily "sync-actuals" job (actual TC per hour + sales per day from Databricks up to D-1).
# Runs at 07:00 and again at 12:00 (bills of D-1 can arrive late; a run without D-1 exits 2 and the noon run retries).
# Log: auto_scheduling\reports\sync\sync-actuals.log (not committed). Needs the Databricks profile / token of the
# machine (SCHED_DATABRICKS_PROFILE or DATABRICKS_HOST + DATABRICKS_TOKEN) and SCHED_SQL_CONN in .env.
#
#   powershell -ExecutionPolicy Bypass -File scripts\register-actuals-sync.ps1            # register / update
#   powershell -ExecutionPolicy Bypass -File scripts\register-actuals-sync.ps1 -Remove    # remove
param([switch]$Remove, [string]$TaskName = "PLH AutoScheduling - sync actuals")

$repo = Split-Path -Parent $PSScriptRoot
if ($Remove) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed task '$TaskName'"
    return
}

$python = Join-Path $repo ".venv\Scripts\python.exe"
$workDir = Join-Path $repo "auto_scheduling"
$logDir = Join-Path $workDir "reports\sync"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir "sync-actuals.log"

# cmd /c so the output (and the date of each run) lands in the log
$cmd = "/c echo ==== %DATE% %TIME% >> `"$log`" && `"$python`" -m auto_scheduling sync-actuals --user scheduler >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $cmd -WorkingDirectory $workDir
$triggers = @((New-ScheduledTaskTrigger -Daily -At 7:00am), (New-ScheduledTaskTrigger -Daily -At 12:00pm))
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
    -Description "Actual TC + sales from Databricks to sched.actual_* (D-1)" -Force | Out-Null
Write-Host "Registered '$TaskName' (07:00 and 12:00 daily). Log: $log"
