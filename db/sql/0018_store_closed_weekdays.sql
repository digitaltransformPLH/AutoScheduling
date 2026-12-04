-- Ngày đóng cửa hằng tuần theo store [DECISION 04-Dec-2026, Thanh] (ví dụ 2171 Saigon Center Office Tower đóng Chủ nhật),
-- set on the .NET "Cấu hình cửa hàng" page. ClosedWeekdays = ISO weekdays "1,…,7" (1 = Thứ 2, 7 = Chủ nhật), NULL / '' = open
-- every day. vw_engine_store: closed_sat / closed_sun now come from it and closed_weekdays is passed to the engine (any day).

ALTER TABLE sched.store_open_buffer ADD ClosedWeekdays NVARCHAR(20) NULL;
GO

ALTER VIEW sched.vw_engine_store AS
SELECT
    s.Code                    AS store_id,
    s.Id                      AS store_db_id,
    s.Name                    AS short_name,
    s.IsActive                AS is_active,
    d.OpenTime                AS opening_time,
    d.CloseTime               AS closing_time,
    CAST(CASE WHEN d.OpenTime = N'00:00' AND d.CloseTime IN (N'24:00', N'23:59', N'00:00') THEN 1 ELSE 0 END AS BIT) AS is_24h,
    CAST(CASE WHEN N',' + ISNULL(b.ClosedWeekdays, N'') + N',' LIKE N'%,6,%' THEN 1 ELSE 0 END AS BIT) AS closed_sat,
    CAST(CASE WHEN N',' + ISNULL(b.ClosedWeekdays, N'') + N',' LIKE N'%,7,%' THEN 1 ELSE 0 END AS BIT) AS closed_sun,
    o.tcph_target,
    o.tcph_ceiling_mult,
    o.open_staff,
    o.close_staff,
    o.min_staff_per_slot,
    ISNULL(b.BeforeOpenMin, 30) AS before_open_min,
    ISNULL(b.AfterCloseMin, 30) AS after_close_min,
    NULLIF(b.ClosedWeekdays, N'') AS closed_weekdays
FROM dbo.dim_store s
LEFT JOIN dbo.dim_store_detail d ON d.StoreCode = s.Code
LEFT JOIN dbo.ops_store_config o ON o.store_id = s.Id
LEFT JOIN sched.store_open_buffer b ON b.StoreCode = s.Code
WHERE s.Code <> N'0001';
GO

EXEC sp_refreshview N'sched.vw_input_store_config';
GO
EXEC sp_refreshview N'sched.vw_store_list';
GO
