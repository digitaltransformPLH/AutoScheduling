-- The "other" version of a store-week schedule (both planned on CPCH: by target / by coverage). The active version lives in the
-- Schedule* tables as always (one schedule per store-week); the parked one is kept here as a snapshot so the user can switch.
-- Switching swaps the two (the former active becomes the parked one, manual edits included).
CREATE TABLE sched.ScheduleVariant (
    StoreCode     NVARCHAR(10)  NOT NULL,
    WeekStart     DATE          NOT NULL,
    Priority      VARCHAR(10)   NOT NULL,                -- target / coverage: how the PARKED version was planned
    Payload       NVARCHAR(MAX) NOT NULL,                -- JSON {table: [rows]} of the 6 Schedule* tables
    Summary       NVARCHAR(MAX) NOT NULL,                -- JSON KPI + gap + per day (same shape as the compare dialog)
    PlanCreatedAt DATETIME2(0)  NOT NULL,                -- CreatedAt of the parked schedule (stale check keeps working after a switch)
    ParkedAt      DATETIME2(0)  NOT NULL,
    ParkedBy      NVARCHAR(256) NULL,
    CONSTRAINT PK_ScheduleVariant PRIMARY KEY (StoreCode, WeekStart),
    CONSTRAINT CK_ScheduleVariant_Priority CHECK (Priority IN ('target', 'coverage'))
);
GO
