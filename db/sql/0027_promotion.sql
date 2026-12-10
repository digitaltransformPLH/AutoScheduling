-- Promotions read from SAGE (dbo.zlo_raw_promotion) by `sync-promotions`: one row per promotion x channel.
-- OrderType is the POS order type: 10 Dine in, 20 Grab, 21 BeFood, 22 Zalo Mini App, 23 Xanh Ngon, 30 ShopeeFood (Now),
-- 60 Delivery PL (own app), 70 Call center, 80 Website, 81 PL Rewards. ChannelGroup: 1P = dine in + own channels, 3P = delivery partners.
-- Kind: 'standing' = always-on loyalty (VIP / Diamond / Member / birthday gift / ZB03) , 'campaign' = everything else.
-- SiteGroup: 'ALL', a store code, or a SAP site group (membership of the groups is not in SAGE: those rows are shown as chain level
-- only when the group is not a store code; the backtest ignores them).
CREATE TABLE sched.promotion (
    PromotionId  VARCHAR(20)    NOT NULL,
    OrderType    VARCHAR(4)     NOT NULL,
    ChannelName  NVARCHAR(40)   NOT NULL,
    ChannelGroup VARCHAR(2)     NOT NULL,
    SiteGroup    NVARCHAR(40)   NOT NULL,
    Description  NVARCHAR(300)  NULL,
    Kind         VARCHAR(10)    NOT NULL,
    Status       NVARCHAR(20)   NULL,
    OnSaleFrom   DATE           NOT NULL,
    OnSaleTo     DATE           NOT NULL,
    LoadedAt     DATETIME2(0)   NOT NULL CONSTRAINT DF_promotion_LoadedAt DEFAULT SYSDATETIME(),
    CONSTRAINT PK_promotion PRIMARY KEY (PromotionId, OrderType, SiteGroup)
);
GO
CREATE INDEX IX_promotion_dates ON sched.promotion (OnSaleFrom, OnSaleTo);
GO
-- One row per promotion x day (up to 120 days per promotion, enough for the weekly roster; longer promotions are cut to that window).
CREATE VIEW sched.vw_promotion_day AS
SELECT DATEADD(DAY, n.n, p.OnSaleFrom) AS WorkDate, p.PromotionId, p.OrderType, p.ChannelName, p.ChannelGroup, p.SiteGroup,
       p.Description, p.Kind, p.Status
FROM sched.promotion p
JOIN (SELECT TOP 366 ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS n FROM sys.all_objects a CROSS JOIN sys.all_objects b) n
  ON n.n <= DATEDIFF(DAY, p.OnSaleFrom, p.OnSaleTo)
WHERE p.Status IN (N'ACTIVATED', N'DEACTIVATED');
GO
