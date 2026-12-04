-- Thời gian trước giờ mở cửa / sau giờ đóng cửa theo store [DECISION 04-Dec-2026, Thanh]: set on the .NET
-- "Cấu hình cửa hàng" page (default 30 minutes each, was the chain-wide Config.setup_minutes / clean_minutes).
-- dbo.ops_store_config is owned by EF (no EF migration allowed), so the two values live in this sched table.
-- vw_engine_store also hides the EF seed store 0001 ("Sample Store 0001") from every sched view.

CREATE TABLE sched.store_open_buffer (
    StoreCode NVARCHAR(10) NOT NULL,
    BeforeOpenMin INT NOT NULL CONSTRAINT DF_store_open_buffer_before DEFAULT (30),
    AfterCloseMin INT NOT NULL CONSTRAINT DF_store_open_buffer_after DEFAULT (30),
    UpdatedAt DATETIME2(0) NOT NULL,                  -- giờ Việt Nam
    UpdatedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_store_open_buffer PRIMARY KEY (StoreCode),
    CONSTRAINT CK_store_open_buffer CHECK (BeforeOpenMin BETWEEN 0 AND 180 AND AfterCloseMin BETWEEN 0 AND 180)
);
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
    CAST(0 AS BIT)            AS closed_sat,
    CAST(0 AS BIT)            AS closed_sun,
    o.tcph_target,
    o.tcph_ceiling_mult,
    o.open_staff,
    o.close_staff,
    o.min_staff_per_slot,
    ISNULL(b.BeforeOpenMin, 30) AS before_open_min,
    ISNULL(b.AfterCloseMin, 30) AS after_close_min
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
