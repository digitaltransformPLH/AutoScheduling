-- Doanh thu thực tế theo ngày [DECISION 03-Dec-2026, Thanh]: from Databricks
-- udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw (query: auto_scheduling/backtest/sales.py), loaded by
-- `python -m auto_scheduling load-sales --file ...`. Read by the store weekly trend (sales chart of "Xu hướng chung").
-- NetSales = SUM(net_sale_amount) of sales + return bills (after discount, VAT included); Bills = sales bills only.

CREATE TABLE sched.actual_sales_daily (
    StoreCode NVARCHAR(10) NOT NULL,
    BusinessDate DATE NOT NULL,
    Bills INT NOT NULL,
    NetSales DECIMAL(18,0) NOT NULL,                  -- VND, sau giảm giá, gồm VAT
    NetSalesExclVat DECIMAL(18,0) NULL,               -- VND, sau giảm giá, chưa VAT
    FileName NVARCHAR(260) NULL,
    LoadedAt DATETIME2(0) NOT NULL,                   -- giờ Việt Nam
    LoadedBy NVARCHAR(256) NOT NULL,
    CONSTRAINT PK_actual_sales_daily PRIMARY KEY (StoreCode, BusinessDate),
    CONSTRAINT CK_actual_sales_daily CHECK (Bills >= 0)
);
GO

CREATE VIEW sched.vw_actual_sales_daily AS
SELECT StoreCode, BusinessDate, Bills, NetSales, NetSalesExclVat FROM sched.actual_sales_daily;
GO
