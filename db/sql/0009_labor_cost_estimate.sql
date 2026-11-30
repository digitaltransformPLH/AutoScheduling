-- Chi phí nhân sự ước tính của lịch [DECISION 30-Nov-2026, Thanh]: đơn giá bình quân từ SAP (ACDOCA, TK 641170*),
-- nạp bằng `python -m auto_scheduling labor-rates`. FT / quản lý = chi phí cố định phân bổ theo ngày đi làm
-- (+ ngày phép), PT = giờ x đơn giá giờ. Chỉ để hiển thị / theo dõi, engine không tối ưu theo chi phí.

-- đơn giá theo store, áp dụng từ EffectiveFrom (engine lấy dòng mới nhất <= tuần xếp lịch)
CREATE TABLE sched.labor_cost_rate (
    StoreCode NVARCHAR(10) NOT NULL,
    EffectiveFrom DATE NOT NULL,
    FtDailyCost DECIMAL(12,0) NOT NULL,              -- VND / người FT-quản lý / ngày công (26 ngày/tháng)
    PtHourlyRate DECIMAL(10,0) NOT NULL,             -- VND / giờ PT
    AvgTicket DECIMAL(10,0) NULL,                    -- doanh thu / bill (ước tính doanh thu = TC x AvgTicket)
    FtMonthlyCost DECIMAL(14,0) NULL,                -- bình quân tháng: chi phí nhân viên nội bộ (641170* trừ thời vụ)
    PtMonthlyCost DECIMAL(14,0) NULL,                -- bình quân tháng: thời vụ 3P (6411701170)
    FtHeadcount INT NULL,
    PtHeadcount INT NULL,
    Basis NVARCHAR(500) NULL,                        -- nguồn + giả định
    LoadedAt DATETIME2(0) NOT NULL,                  -- giờ Việt Nam
    LoadedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_labor_cost_rate PRIMARY KEY (StoreCode, EffectiveFrom),
    CONSTRAINT CK_labor_cost_rate CHECK (FtDailyCost >= 0 AND PtHourlyRate >= 0)
);
GO

-- hệ số lương theo vị trí (FT / quản lý): chia lại chi phí FT của store theo hệ số, tổng không đổi. Mặc định 1 = bình quân.
CREATE TABLE sched.labor_cost_position_weight (
    Position NVARCHAR(50) NOT NULL CONSTRAINT PK_labor_cost_position_weight PRIMARY KEY,
    Weight DECIMAL(4,2) NOT NULL CONSTRAINT CK_labor_cost_position_weight CHECK (Weight > 0),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_labor_cost_position_weight_UpdatedAt DEFAULT (SYSDATETIME()),
    UpdatedBy NVARCHAR(256) NULL
);
GO
INSERT INTO sched.labor_cost_position_weight (Position, Weight, UpdatedBy) VALUES
    (N'Store Manager', 1.00, N'migration 0009'), (N'Assistant Store Manager', 1.00, N'migration 0009'),
    (N'Shift Supervisor', 1.00, N'migration 0009'), (N'Barista Trainer', 1.00, N'migration 0009'),
    (N'Crew Member', 1.00, N'migration 0009');
GO

CREATE VIEW sched.vw_engine_labor_cost_rate AS
SELECT StoreCode AS store_id, EffectiveFrom AS effective_from, FtDailyCost AS ft_daily_cost, PtHourlyRate AS pt_hourly_rate,
       AvgTicket AS avg_ticket
FROM sched.labor_cost_rate;
GO
CREATE VIEW sched.vw_engine_labor_cost_weight AS SELECT Position AS position, Weight AS weight FROM sched.labor_cost_position_weight;
GO
CREATE VIEW sched.vw_labor_cost_rate AS SELECT * FROM sched.labor_cost_rate;
GO

ALTER TABLE sched.ScheduleWeeks ADD EstLaborCost DECIMAL(14,0) NULL, EstFtCost DECIMAL(14,0) NULL, EstPtCost DECIMAL(14,0) NULL,
    EstRevenue DECIMAL(14,0) NULL, EstLaborCostPct DECIMAL(5,1) NULL;
GO
ALTER TABLE sched.ScheduleDailySummary ADD EstLaborCost DECIMAL(14,0) NULL, EstFtCost DECIMAL(14,0) NULL, EstPtCost DECIMAL(14,0) NULL,
    EstRevenue DECIMAL(14,0) NULL, EstLaborCostPct DECIMAL(5,1) NULL;
GO
EXEC sp_refreshview N'sched.vw_schedule_week';
GO
EXEC sp_refreshview N'sched.vw_schedule_daily';
GO
