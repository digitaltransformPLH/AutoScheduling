-- Actual labor cost (SAP ACDOCA TK 641170*, full COL as FIN) and revenue (TK 511, negated, excl. VAT) per store x calendar
-- month, VND. Written by `python -m auto_scheduling sync-sap-cost` (Databricks udp_plh_pro.udp_staging_silver.saps4plh_acdoca,
-- ledger 0L, company 1100, profit center 00000<store>, distinct snapshot rows, amount = hsl x 100). Read by the .NET page
-- "Báo cáo": COL % of past months uses this cost (spread over the days by labor hours) instead of rate x hours [18-Dec-2026].
-- A month is booked until the next one closes (accruals / reversals): sync again; a run replaces the store-months it reads.
CREATE TABLE sched.sap_labor_cost_monthly (
    StoreCode   NVARCHAR(10)  NOT NULL,
    MonthStart  DATE          NOT NULL,                  -- first day of the calendar month
    LaborCost   DECIMAL(16,0) NOT NULL,
    Revenue     DECIMAL(16,0) NULL,
    LoadedAt    DATETIME2(0)  NOT NULL,
    LoadedBy    NVARCHAR(256) NULL,
    CONSTRAINT PK_sap_labor_cost_monthly PRIMARY KEY (StoreCode, MonthStart)
);
GO

CREATE VIEW sched.vw_sap_labor_cost_monthly AS
SELECT StoreCode, MonthStart, LaborCost, Revenue, LoadedAt FROM sched.sap_labor_cost_monthly;
GO
