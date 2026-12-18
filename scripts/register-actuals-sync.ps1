# Register the scheduled data jobs of Auto Scheduling (Windows Task Scheduler, on the machine that runs this script):
#   - "PLH AutoScheduling - sync actuals"     daily 08:30   sync-actuals: actual TC per hour + sales per day from Databricks up to D-1
#                                                           (a run without D-1 exits 2; the next run re-reads the last 3 days anyway)
#   - "PLH AutoScheduling - weather"          Monday 08:00  weather: Open-Meteo, 6 weeks back .. today + 15 days (this week + next week)
#   - "PLH AutoScheduling - sync cup per TC"  Monday 09:00  sync-cup-per-tc: cup per TC + special-day uplift (CPCH), after sync-actuals
#   - "PLH AutoScheduling - sync attendance" day 10, 09:00 sync-attendance --load: bảng chấm công HR (file mới / đổi của năm nay)
#   - "PLH AutoScheduling - sync SAP cost"    day 10, 09:30 sync-sap-cost: SAP labor cost 641170* + revenue 511 per store x month
#                                                           (page Báo cáo COL %), re-reads this + last year: months closed late / reversed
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
       Description = "Cup per TC + special-day uplift from Databricks to sched.cup_per_tc / sched.cup_uplift (weekly)" },
    # monthly: New-ScheduledTaskTrigger has no -Monthly, the trigger is set through the COM API (MonthDay)
    # attendance (HR): new / changed files of the current year from the OneDrive-synced Finance folder; needs OneDrive running + logged on
    @{ Name = "PLH AutoScheduling - sync attendance"; Log = "sync-attendance.log"; Args = "sync-attendance --load --user scheduler"
       MonthDay = 10; At = "09:00"; When = "day 10 of each month 09:00"; Limit = 60
       Description = "Bang cham cong (HR) of the current year from the synced SharePoint folder to sched.actual_attendance" },
    @{ Name = "PLH AutoScheduling - sync SAP cost"; Log = "sync-sap-cost.log"; Args = "sync-sap-cost --user scheduler"
       MonthDay = 10; At = "09:30"; When = "day 10 of each month 09:30"; Limit = 30
       Description = "SAP labor cost (641170*) + revenue (511) per store-month from Databricks to sched.sap_labor_cost_monthly" }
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
    if ($j.MonthDay) {
        # register with any trigger, then swap in a monthly one via the Task Scheduler COM API (no -Monthly cmdlet trigger)
        Register-ScheduledTask -TaskName $j.Name -Action $action -Trigger (New-ScheduledTaskTrigger -Once -At $j.At) `
            -Settings $settings -Description $j.Description -Force | Out-Null
        $svc = New-Object -ComObject Schedule.Service
        $svc.Connect()
        $folder = $svc.GetFolder("\")
        $def = $folder.GetTask($j.Name).Definition
        $def.Triggers.Clear()
        $tr = $def.Triggers.Create(4)                    # TASK_TRIGGER_MONTHLY
        $tr.DaysOfMonth = [int][math]::Pow(2, $j.MonthDay - 1)
        $tr.MonthsOfYear = 4095                          # every month
        $tr.StartBoundary = (Get-Date -Format "yyyy-MM-dd") + "T" + $j.At + ":00"
        $folder.RegisterTaskDefinition($j.Name, $def, 6, $null, $null, 3) | Out-Null   # update, logged-on user
    } else {
        Register-ScheduledTask -TaskName $j.Name -Action $action -Trigger (& $j.Trigger) -Settings $settings `
            -Description $j.Description -Force | Out-Null
    }
    Write-Host "Registered '$($j.Name)' ($($j.When)). Log: $log"
}
