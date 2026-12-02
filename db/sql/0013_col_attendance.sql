-- 0013 COL đầy đủ [DECISION 01-Dec-2026, Thanh]: toàn bộ SAP 641170* (lương, OT, thời vụ 3P, ăn ca, bảo hiểm, KPI, T13, thưởng,
-- phúc lợi). Đơn giá theo store từ bảng chấm công kỳ 26 -> 25:
--   PT (3P)  = 1170 thời vụ ÷ giờ công hưởng lương của PT (Phòng ban *_3P)
--   ăn ca    = 1210 ÷ ngày công ăn ca (FT + PT)
--   FT / QL  = phần còn lại ÷ công hưởng lương FT
-- * sched.actual_attendance: bảng chấm công (1 dòng / NV / ngày), nạp bằng `python -m auto_scheduling load-attendance`.
-- * sched.labor_cost_rate: + MealDailyCost (đơn giá ăn ca / ngày công) + số công / giờ dùng để chia.
-- * sched.vw_actual_labor_cost_daily: COL thực tế theo store-ngày = chấm công x đơn giá đang áp dụng.

CREATE TABLE sched.actual_attendance (
    StoreCode NVARCHAR(10) NOT NULL,
    WorkDate DATE NOT NULL,
    EmployeeId NVARCHAR(20) NOT NULL,
    EmployeeName NVARCHAR(200) NULL,
    Position NVARCHAR(100) NULL,
    Department NVARCHAR(200) NULL,
    IsPt BIT NOT NULL,                               -- Phòng ban *_3P = PT thuê ngoài (hóa đơn 1170)
    ShiftCode NVARCHAR(10) NULL,                     -- mã ca / OFF
    ShiftHours DECIMAL(5,2) NULL,                    -- số giờ trong ca
    ActualStart TIME(0) NULL,
    ActualEnd TIME(0) NULL,
    ActualHours DECIMAL(5,2) NOT NULL,               -- giờ công thực tế
    PaidDays DECIMAL(6,3) NOT NULL,                  -- công hưởng lương (gồm phép có lương)
    PaidHours DECIMAL(6,2) NOT NULL,                 -- giờ công hưởng lương (gồm phép có lương)
    PaidLeaveHours DECIMAL(5,2) NOT NULL,
    NightHours DECIMAL(5,2) NOT NULL,
    OtHours DECIMAL(5,2) NOT NULL,                   -- OT1..OT6
    MealDays DECIMAL(4,2) NOT NULL,                  -- ngày công ăn ca
    IsHoliday BIT NOT NULL,
    SourceFile NVARCHAR(260) NULL,
    LoadedAt DATETIME2(0) NOT NULL,                  -- giờ Việt Nam
    LoadedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_actual_attendance PRIMARY KEY (StoreCode, WorkDate, EmployeeId)
);
GO

ALTER TABLE sched.labor_cost_rate ADD
    MealDailyCost DECIMAL(10,0) NULL,                -- VND / ngày công ăn ca (NULL = ăn ca nằm trong FtDailyCost, cách cũ)
    MealMonthlyCost DECIMAL(14,0) NULL,              -- bình quân tháng 6411701210
    FtPaidDays DECIMAL(8,2) NULL,                    -- công hưởng lương FT của kỳ chấm công dùng để chia
    PtPaidHours DECIMAL(9,2) NULL,                   -- giờ công hưởng lương PT của kỳ chấm công
    MealDays DECIMAL(8,2) NULL;
GO

EXEC sp_refreshview N'sched.vw_labor_cost_rate';
GO

CREATE OR ALTER VIEW sched.vw_engine_labor_cost_rate AS
SELECT StoreCode AS store_id, EffectiveFrom AS effective_from, FtDailyCost AS ft_daily_cost, PtHourlyRate AS pt_hourly_rate,
       AvgTicket AS avg_ticket, MealDailyCost AS meal_daily_cost
FROM sched.labor_cost_rate;
GO

CREATE OR ALTER VIEW sched.vw_actual_attendance AS SELECT * FROM sched.actual_attendance;
GO

-- COL thực tế theo store-ngày: đơn giá mới nhất có EffectiveFrom <= ngày (không có thì đơn giá sớm nhất)
CREATE OR ALTER VIEW sched.vw_actual_labor_cost_daily AS
WITH d AS (
    SELECT StoreCode, WorkDate,
           SUM(CASE WHEN IsPt = 0 THEN PaidDays ELSE 0 END) AS FtPaidDays,
           SUM(CASE WHEN IsPt = 1 THEN PaidHours ELSE 0 END) AS PtPaidHours,
           SUM(CASE WHEN IsPt = 0 THEN MealDays ELSE 0 END) AS FtMealDays,
           SUM(CASE WHEN IsPt = 1 THEN MealDays ELSE 0 END) AS PtMealDays,
           SUM(ActualHours) AS ActualHours,
           SUM(PaidHours) AS PaidHours,
           SUM(CASE WHEN ActualHours > 0 THEN 1 ELSE 0 END) AS Workers
    FROM sched.actual_attendance
    GROUP BY StoreCode, WorkDate
)
SELECT d.StoreCode, d.WorkDate, d.FtPaidDays, d.PtPaidHours, d.FtMealDays, d.PtMealDays, d.ActualHours, d.PaidHours, d.Workers,
       r.EffectiveFrom AS RateEffectiveFrom,
       CAST(ROUND(d.FtPaidDays * r.FtDailyCost + d.FtMealDays * ISNULL(r.MealDailyCost, 0), 0) AS DECIMAL(14,0)) AS FtCost,
       CAST(ROUND(d.PtPaidHours * r.PtHourlyRate + d.PtMealDays * ISNULL(r.MealDailyCost, 0), 0) AS DECIMAL(14,0)) AS PtCost,
       CAST(ROUND(d.FtPaidDays * r.FtDailyCost + d.PtPaidHours * r.PtHourlyRate
                  + (d.FtMealDays + d.PtMealDays) * ISNULL(r.MealDailyCost, 0), 0) AS DECIMAL(14,0)) AS LaborCost,
       t.Tc AS ActualTc,
       CAST(ROUND(t.Tc * r.AvgTicket, 0) AS DECIMAL(14,0)) AS Revenue
FROM d
OUTER APPLY (
    SELECT TOP 1 x.* FROM sched.labor_cost_rate x
    WHERE x.StoreCode = d.StoreCode
    ORDER BY CASE WHEN x.EffectiveFrom <= d.WorkDate THEN 0 ELSE 1 END,
             CASE WHEN x.EffectiveFrom <= d.WorkDate THEN x.EffectiveFrom END DESC, x.EffectiveFrom
) r
OUTER APPLY (
    SELECT SUM(a.Tc) AS Tc FROM sched.actual_tc_hourly a WHERE a.StoreCode = d.StoreCode AND a.BusinessDate = d.WorkDate
) t;
GO
