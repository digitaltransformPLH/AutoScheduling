-- Back-test "so sánh 3 cách xếp" (Palexy / theo target / đủ người) of one store-week, scored on the ACTUAL cups of that week.
-- Written by `python -m auto_scheduling compare3` (Palexy roster file uploaded by the admin by hand); read by the .NET Backtest tab
-- (Administrator only). One row per store-week: running it again replaces the row. Nothing here feeds the engine.
CREATE TABLE sched.backtest_compare (
    StoreCode   NVARCHAR(10)  NOT NULL,
    WeekStart   DATE          NOT NULL,
    CpchTarget  FLOAT         NOT NULL,
    SourceFile  NVARCHAR(260) NULL,                      -- Palexy file name
    Payload     NVARCHAR(MAX) NOT NULL,                  -- JSON {week, days[{name, tc, cup, hours[], tot}], notes[]}
    CreatedAt   DATETIME2(0)  NOT NULL,
    CreatedBy   NVARCHAR(256) NULL,
    CONSTRAINT PK_backtest_compare PRIMARY KEY (StoreCode, WeekStart)
);
GO
