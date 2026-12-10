# Register the scheduled data jobs of Auto Scheduling (Windows Task Scheduler, on the machine that runs this script):
#   - "PLH AutoScheduling - sync actuals"     daily 08:30   sync-actuals: actual TC per hour + sales per day from Databricks up to D-1
#                                                           (a run without D-1 exits 2; the next run re-reads the last 3 days anyway)
#   - "PLH AutoScheduling - weather"          Monday 08:00  weather: Open-Meteo, 6 weeks back .. today + 15 days (this week + next week)
#   - "PLH AutoScheduling - sync cup per TC"  Monday 09:00  sync-cup-per-tc: cup per TC + special-day uplift (CPCH), after sync-actuals
# Logs: auto_scheduling\reports\sync\<job>.log (not committed). Needs SCHED_SQL_CONN in .env and, for the Databricks jobs, the
# Databricks profile / token of the machine (SCHED_DATABRICKS_PROFILE or DATABRICKS_HOST + DATABRICKS_TOKEN).
# Tasks run as the current user, only while logged on; a run missed while the machine was off starts when it is back (StartWhenAvailable).
#
#   powershell -ExecutionPolicy Bypass -File scripts\register-actuals-sync.ps1            # register / update
#   powershell -ExecutionPolicy Bypass -File scripts\register-actuals-sync.ps1 -Remove    # remove
#   powershell -ExecutionPolicy Bypass -File scripts\register-actuals-sync.ps1 -Python D:\py\python.exe   # other interpreter (server)
param([switch]$Remove, [string]$Python = "")

$repo = Split-Path -Parent $PSScriptRoot
$workDir = Join-Path $repo "auto_scheduling"
$logDir = Join-Path $workDir "reports\sync"
if (-not $Python) { $Python = Join-Path $repo ".venv\Scripts\python.exe" }

$jobs = @(
    @{ Name = "PLH AutoScheduling - sync actuals"; Log = "sync-actuals.log"; Args = "sync-actuals --user scheduler"
       Trigger = { New-ScheduledTaskTrigger -Daily -At 8:30am }; When = "daily 08:30"; Limit = 30
       Description = "Actual TC + sales from Databricks to sched.actual_tc_hourly / sched.actual_sales_daily (D-1)" },
    @{ Name = "PLH AutoScheduling - weather"; Log = "weather.log"; Args = "weather --user scheduler"
       Trigger = { New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At 8:00am }; When = "Monday 08:00"; Limit = 30
       Description = "Open-Meteo daily weather (this week + next week) to sched.weather_daily" },
    # exit 4 = unknown sale_type (see the log), 3 = Databricks error
    @{ Name = "PLH AutoScheduling - sync cup per TC"; Log = "sync-cup-per-tc.log"; Args = "sync-cup-per-tc --user scheduler"
       Trigger = { New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At 9:00am }; When = "Monday 09:00"; Limit = 60
       Description = "Cup per TC + special-day uplift from Databricks to sched.cup_per_tc / sched.cup_uplift (weekly)" }
)

if ($Remove) {
    foreach ($j in $jobs) {
        Unregister-ScheduledTask -TaskName $j.Name -Confirm:$false -ErrorAction SilentlyContinue
        Write-Host "Removed '$($j.Name)'"
    }
    return
}

if (-not (Test-Path $Python)) { throw "Python not found: $Python (pass -Python)" }
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

foreach ($j in $jobs) {
    $log = Join-Path $logDir $j.Log
    # cmd /c so the output (and the date of each run) lands in the log
    $cmd = "/c echo ==== %DATE% %TIME% >> `"$log`" && `"$Python`" -m auto_scheduling $($j.Args) >> `"$log`" 2>&1"
    $action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $cmd -WorkingDirectory $workDir
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes $j.Limit)
    Register-ScheduledTask -TaskName $j.Name -Action $action -Trigger (& $j.Trigger) -Settings $settings `
        -Description $j.Description -Force | Out-Null
    Write-Host "Registered '$($j.Name)' ($($j.When)). Log: $log"
}
