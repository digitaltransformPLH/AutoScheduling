-- Actual cups (drinks) and food (bakery, yogurt, pasta, flan ... category "Bánh (bánh kẹo, BTT, bánh tươi, sữa chua)" + bánh mì que)
-- next to TC and sales, filled by `sync-actuals` from plh_bill_detail_vw. NULL = day loaded before this column existed.
ALTER TABLE sched.actual_tc_hourly ADD Cups DECIMAL(10,1) NULL, Food DECIMAL(10,1) NULL;
GO
ALTER TABLE sched.actual_sales_daily ADD Cups DECIMAL(10,1) NULL, Food DECIMAL(10,1) NULL;
GO
