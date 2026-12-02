-- 0014 COL theo đơn giá giờ chung [DECISION 02-Dec-2026, Thanh]:
--   đơn giá giờ = tổng COL (toàn bộ SAP 641170*, bình quân tháng) ÷ tổng giờ công hưởng lương (FT + PT) của kỳ chấm công;
--   COL kế hoạch = đơn giá giờ x giờ công đã xếp (gồm phép có lương); COL thực tế = đơn giá giờ x giờ công hưởng lương chấm công.
-- Store chưa có chấm công: HourlyCost NULL -> vẫn dùng cách cũ (FT theo ngày, PT theo giờ).

ALTER TABLE sched.labor_cost_rate ADD
    HourlyCost DECIMAL(10,0) NULL,                   -- VND / giờ công (FT + PT chung)
    PaidHours DECIMAL(9,2) NULL;                     -- tổng giờ công hưởng lương (FT + PT) của kỳ chấm công dùng để chia
GO

EXEC sp_refreshview N'sched.vw_labor_cost_rate';
GO

CREATE OR ALTER VIEW sched.vw_engine_labor_cost_rate AS
SELECT StoreCode AS store_id, EffectiveFrom AS effective_from, FtDailyCost AS ft_daily_cost, PtHourlyRate AS pt_hourly_rate,
       AvgTicket AS avg_ticket, MealDailyCost AS meal_daily_cost, HourlyCost AS hourly_cost
FROM sched.labor_cost_rate;
GO

-- COL thực tế theo store-ngày: có đơn giá giờ chung thì = giờ công hưởng lương x đơn giá; không thì cách cũ (0013)
CREATE OR ALTER VIEW sched.vw_actual_labor_cost_daily AS
WITH d AS (
    SELECT StoreCode, WorkDate,
           SUM(CASE WHEN IsPt = 0 THEN PaidDays ELSE 0 END) AS FtPaidDays,
           SUM(CASE WHEN IsPt = 1 THEN PaidHours ELSE 0 END) AS PtPaidHours,
           SUM(CASE WHEN IsPt = 0 THEN PaidHours ELSE 0 END) AS FtPaidHours,
           SUM(CASE WHEN IsPt = 0 THEN MealDays ELSE 0 END) AS FtMealDays,
           SUM(CASE WHEN IsPt = 1 THEN MealDays ELSE 0 END) AS PtMealDays,
           SUM(ActualHours) AS ActualHours,
           SUM(PaidHours) AS PaidHours,
           SUM(CASE WHEN ActualHours > 0 THEN 1 ELSE 0 END) AS Workers
    FROM sched.actual_attendance
    GROUP BY StoreCode, WorkDate
), c AS (
    SELECT d.*, r.EffectiveFrom AS RateEffectiveFrom, r.HourlyCost, r.AvgTicket,
           CASE WHEN r.HourlyCost IS NOT NULL THEN d.FtPaidHours * r.HourlyCost
                ELSE d.FtPaidDays * r.FtDailyCost + d.FtMealDays * ISNULL(r.MealDailyCost, 0) END AS FtCostRaw,
           CASE WHEN r.HourlyCost IS NOT NULL THEN d.PtPaidHours * r.HourlyCost
                ELSE d.PtPaidHours * r.PtHourlyRate + d.PtMealDays * ISNULL(r.MealDailyCost, 0) END AS PtCostRaw
    FROM d
    OUTER APPLY (
        SELECT TOP 1 x.* FROM sched.labor_cost_rate x
        WHERE x.StoreCode = d.StoreCode
        ORDER BY CASE WHEN x.EffectiveFrom <= d.WorkDate THEN 0 ELSE 1 END,
                 CASE WHEN x.EffectiveFrom <= d.WorkDate THEN x.EffectiveFrom END DESC, x.EffectiveFrom
    ) r
)
SELECT c.StoreCode, c.WorkDate, c.FtPaidDays, c.PtPaidHours, c.FtMealDays, c.PtMealDays, c.ActualHours, c.PaidHours, c.Workers,
       c.RateEffectiveFrom, c.FtPaidHours, c.HourlyCost,
       CAST(ROUND(c.FtCostRaw, 0) AS DECIMAL(14,0)) AS FtCost,
       CAST(ROUND(c.PtCostRaw, 0) AS DECIMAL(14,0)) AS PtCost,
       CAST(ROUND(c.FtCostRaw + c.PtCostRaw, 0) AS DECIMAL(14,0)) AS LaborCost,
       t.Tc AS ActualTc,
       CAST(ROUND(t.Tc * c.AvgTicket, 0) AS DECIMAL(14,0)) AS Revenue
FROM c
OUTER APPLY (
    SELECT SUM(a.Tc) AS Tc FROM sched.actual_tc_hourly a WHERE a.StoreCode = c.StoreCode AND a.BusinessDate = c.WorkDate
) t;
GO
