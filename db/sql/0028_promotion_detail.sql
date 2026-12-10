-- Promotion detail text (what the offer gives: buy / get, combo contents, price), built from the SAGE article rows by `sync-promotions`.
ALTER TABLE sched.promotion ADD Detail NVARCHAR(600) NULL;
GO
ALTER VIEW sched.vw_promotion_day AS
SELECT DATEADD(DAY, n.n, p.OnSaleFrom) AS WorkDate, p.PromotionId, p.OrderType, p.ChannelName, p.ChannelGroup, p.SiteGroup,
       p.Description, p.Kind, p.Status, p.Detail
FROM sched.promotion p
JOIN (SELECT TOP 366 ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS n FROM sys.all_objects a CROSS JOIN sys.all_objects b) n
  ON n.n <= DATEDIFF(DAY, p.OnSaleFrom, p.OnSaleTo)
WHERE p.Status IN (N'ACTIVATED', N'DEACTIVATED');
GO
