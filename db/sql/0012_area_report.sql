-- 0012 Báo cáo khu vực (OM / AM):
-- * sched.vw_store_org: store đang hoạt động (sched.vw_store_list: input sẵn sàng / số tuần đã xếp) + cơ cấu quản lý từ
--   dbo.dim_store_detail (OperationManager / AreaManager / Region / SM; trống = chưa phân công).

CREATE OR ALTER VIEW sched.vw_store_org AS
SELECT
    l.StoreCode, l.StoreName, l.OpeningTime, l.ClosingTime, l.TcphTarget, l.EmployeeCount, l.HasForecast,
    l.ReadyToSchedule, l.ScheduledWeeks,
    NULLIF(LTRIM(RTRIM(d.OperationManager)), N'') AS OperationManager,
    NULLIF(LTRIM(RTRIM(d.AreaManager)), N'')      AS AreaManager,
    NULLIF(LTRIM(RTRIM(d.Region)), N'')           AS Region,
    NULLIF(LTRIM(RTRIM(d.SM)), N'')               AS StoreManager,
    d.City
FROM sched.vw_store_list l
LEFT JOIN dbo.dim_store_detail d ON d.StoreCode = l.StoreCode;
GO
