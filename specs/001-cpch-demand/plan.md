# 001 CPCH demand + lưới 30 phút - Plan

> Spec: ./spec.md · Status: Draft (chờ Edward / Thanh duyệt) · Last updated: 09-Dec-2026 (rev 2: 1 lưới 30 phút, toggle UI)

## Approach
5 phase, mỗi phase ship độc lập:
P1 data (cup per TC + view forecast 30 phút) → P2 chuyển engine sang lưới 30 phút (TCPH đọc forecast 30 phút) → P3 demand + band CPCH →
P4 .NET / UI (toggle, tag, KPI, bảng slot) → P5 back-test so sánh. Deploy P2 lên production đổi lịch của mọi store (kể cả TCPH) → chờ Q-06, Q-07.

**Một lưới duy nhất (quyết định 09/12, đóng Q-08).**
- Khóa slot = phút bắt đầu slot tính từ 00:00 của ngày (420 = 07:00, 450 = 07:30); hằng số `SLOT_MINUTES = 30`, `SLOT_H = 0.5` trong `config.py`
  (không tham số hóa theo cách tính; test dùng cùng hằng số).
- `StoreCalendar.operating_slots` = slot 30 phút trong [opening, closing); `covered_slots(start, end)` = slot có `start ≤ slot` và `slot + 30 ≤ end`
  (ca :00 / :30 → phủ chính xác; hết hand-over tính dư của mapping giờ 11-Nov và tie-break `presence` 13-Nov không còn cần).
- Demand frame (cả 2 cách tính): `slot`, `forecast_tc` (cột quantile của slot), `labor_hours` (TCPH: `tc / tcph_target`; CPCH: `cups / cpch_target`),
  `labor_people = labor_hours / SLOT_H`, `required_staff = max(min_staff, round_half_up(labor_people))`; CPCH thêm `tc_instore`, `tc_delivery`, `cpt_*`, `cups`.
- Mọi tổng theo slot nhân `SLOT_H` → đơn vị người-giờ: staff gap, overstaff (`(scheduled − labor_people) × SLOT_H`), manager gap, skill station-gap,
  required / scheduled hours. Term bình phương trong `objective.day_score` dùng tổng người-giờ nên trọng số giữ nguyên ý nghĩa (thiếu 1 người × 1 giờ = 1).
- Band tổng quát: `volume` (TC cho TCPH, cups cho CPCH) ÷ giờ Regular; `StoreParams` thêm `demand_method`, `prod_target`, `prod_floor`, `prod_ceiling`
  (TCPH = tcph_*; CPCH = cpch_target × [1 ± cpch_band_pct]); `DayDemand` có `volume` + `adtc` (TC, để hiển thị TCPH tham khảo).
- Đường giờ cũ bị xóa (không giữ code path song song). `inputs/forecast.py` loader giờ thay bằng loader 30 phút; `sched.vw_engine_forecast` không bị xóa.

**Tất định khi đổi cách tính (R-03):** engine không có trạng thái giữa các run ngoài input DB; mọi sort có khóa phụ (employee_id, slot); không dùng
`random` / `set` iteration làm thứ tự quyết định. Test AC-05 chạy CPCH → TCPH → CPCH trong 1 process và so sánh.

## Data flow
```
Databricks plh_bill_detail_vw ──sync-cup-per-tc──► sched.actual_cups_30min ──compute (8 ngày cùng thứ, L0→L1→L2→L3) + uplift ngày đặc biệt──► sched.cup_per_tc (+ cup_per_tc_run)
dbo.v_forecast_tc_30min_current ──► sched.vw_engine_forecast_30min ──┬─► TCPH: tc_q ÷ tcph_target ÷ 0.5
sched.vw_engine_cup_per_tc (WindowEnd < week_start) ─────────────────┼─► CPCH: (tc_in × cpt_in + tc_del × cpt_del) ÷ cpch_target ÷ 0.5
vw_engine_proficiency + vw_engine_employee ──► ISB → CPCH target ────┘
                                   │
            greedy / skill / validation / KPI trên lưới 30 phút, band theo cách tính
                                   ▼
 ScheduleWeeks (+DemandMethod, CpchTarget, StoreIsb, WeeklyCpch…) · ScheduleDailySummary (+Cpch…) · ScheduleSlotCoverage (30 phút)
 ScheduleHourlyCoverage (gộp từ slot, cho báo cáo khu vực) · engine_run.DemandMethod
                                   ▼
 .NET SchedulingReadService ─► web: tag cách tính, card CPCH, bảng slot · ScheduleApprovalService (band theo cách tính của lịch)
```

**Công tắc (toggle):**
1. Administrator đổi trên trang "Cài đặt hệ thống" (`/settings`, menu quản trị, chỉ hiện khi có `Action.DemandMethod.Manage`) → `PUT api/v1/settings/demand-method`
   → `DemandMethodSettingService` INSERT 1 dòng `sched.demand_method_setting` (ChangedBy = email, ChangedAt giờ VN) + bump `sched.meta_build`.
2. Tạo lịch: `SchedulingRunService` đọc `SELECT TOP 1 Method FROM sched.vw_demand_method_current` (Dapper, 1 dòng) → `SetEngineEnvironment` luôn đặt
   `SCHED_DEMAND_METHOD` (bảng rỗng → `cpch`). Python `execute_run` dựng `cfg = DEFAULT_CONFIG.with_overrides(allow_past_weeks=…, demand_method=settings.demand_method)`,
   UPDATE `engine_run.DemandMethod` khi chuyển `running`.
3. Sửa ca / Cập nhật lịch: Python đọc `ScheduleWeeks.DemandMethod / CpchTarget / StoreIsb / CupPerTcWindowEnd` của lịch (NULL → `tcph`), bỏ qua toggle.
4. CLI (`run / schedule / check / backtest`): `--demand-method` > env `SCHED_DEMAND_METHOD` > `sched.vw_demand_method_current` > `cpch`.
5. Không có `Scheduling:DemandMethod` trong appsettings (quyết định: bỏ, vì toggle DB là nguồn duy nhất; seed migration đảm bảo luôn có dòng).
   `Scheduling:CpchBandPct` thêm vào appsettings (parity với `Config.cpch_band_pct`, như `TcphBandPct`).

### Cup per TC (P1)
1. Databricks (dùng `actuals_sync.workspace_client / warehouse_id / run_sql`): lọc `TRANSACTION_TYPE = 'Đơn bán hàng'`, gom theo bill
   (`LOWER(TRIM(sale_type))`, is_ahm, cups = SUM(quantity) dòng `uom = 'LY'` và `sub_category` <> 'PC - Extra'), slot 30 phút từ `CALTIME`, rồi gom store × ngày × slot × sale_type × is_ahm.
2. Python ánh xạ kênh bằng `sched.cup_sale_type_channel`; sale_type lạ → `UnmappedSaleTypes`. Ghi `sched.actual_cups_30min` (merge theo khoảng ngày, overlap 3 ngày như `sync-actuals`; lần đầu 26 tuần).
3. Compute (pandas): cửa sổ 8 ngày cùng thứ ≤ D-1 bỏ ngày trong `sched.special_day` (R-08), ô thứ × giờ, L0 thứ × giờ → L1 nhóm ngày × giờ → L2 cả tuần × giờ → L3 cả ngày (ngưỡng 30 bill, R-09), 1 dòng / ô + `FallbackLevel` + `CellBills`.
4. Uplift (R-10): query Databricks tổng ly / bill theo ngày × store × kênh cho ngày sự kiện + 4 ngày nền mỗi sự kiện (4 MEGA gần nhất; SOCIAL cùng event_key các năm, Delivery từ 2025) → `sched.cup_uplift` dòng store + dòng chuỗi `*`.
5. Engine: ngày xếp lịch có `day_type` MEGA / SOCIAL → cup per TC ô × uplift (store nếu EventBills ≥ 100, không thì chuỗi); lưu uplift + nguồn vào kết quả demand.
4. Engine `inputs/cup_per_tc.py`: snapshot mới nhất `WindowEnd < week_start`. Giữ 26 snapshot gần nhất (≤ 181k dòng / snapshot).

## Migrations
| Rev | File | Nội dung |
|---|---|---|
| 0023 | `db/migrations/versions/0023_cpch_inputs.py` + `db/sql/0023_cpch_inputs.sql` | `cup_sale_type_channel` (seed R-11), `actual_cups_30min`, `cup_per_tc`, `cup_per_tc_run`; view `vw_engine_forecast_30min`, `vw_engine_cup_per_tc`, `vw_actual_cups_30min`; comment: `vw_engine_forecast` giữ, engine không đọc. Downgrade: drop. |
| 0024 | `db/migrations/versions/0024_cpch_outputs.py` + `db/sql/0024_cpch_outputs.sql` | `demand_method_setting` (seed `cpch` / 'system') + `vw_demand_method_current`, `vw_demand_method_history`; `engine_run.DemandMethod`; cột mới ScheduleWeeks / ScheduleDailySummary / schedule_edit_request; `ScheduleSlotCoverage` + `vw_schedule_slot`; `CREATE OR ALTER vw_engine_runs`; `sp_refreshview` `vw_schedule_week`, `vw_schedule_daily`, `vw_schedule_hourly` (+ view `SELECT *` trên schedule_edit_request nếu có). Downgrade: drop object / cột mới, khôi phục view 0003. |

Head sau feature: 0024. Cập nhật `CLAUDE.md` (head, `sync-cup-per-tc`, toggle, quyền, `CpchBandPct`, lưới 30 phút) khi merge.

## P2 – chuyển lưới 30 phút (rủi ro lớn nhất)
Không còn yêu cầu giống hệt TCPH-60, nên không cần golden equality; thay bằng baseline để báo chênh lệch (AC-31) và test đơn vị theo slot.
1. **Baseline TCPH-60** (trước khi sửa, tag git `pre-30min-grid`): chạy engine cũ trên 11 store pilot × 4 tuần (26/10–23/11/2026, back-test, không ghi `sched.Schedule*`)
   → `reports/baseline_tcph60_*.parquet` (roster + coverage giờ + KPI; mã / tên NV ẩn danh, không commit). Đo thời gian chạy (mốc cho AC-35).
2. **Calendar + forecast:** `SLOT_MINUTES / SLOT_H`, `operating_slots`, `covered_slots` theo phút; loader `vw_engine_forecast_30min` (AC-06), bỏ loader giờ.
3. **Demand + coverage:** `demand/slots.py` (khóa `slot`, `labor_people`, peak window theo phút: khoảng trống ≤ 60, dài ≤ `pt_max_hours×60`, mở rộng ≥ `pt_min_hours×60`),
   `demand/coverage.py` (`evaluate_coverage`, `daily_labor`, `daily_tcph` → `daily_productivity`).
4. **Optimizer:** `roster.DayDemand / DayState` (khóa slot), `objective.day_score` (× SLOT_H), `preflight` (MOD gap theo slot), `greedy.py` (bỏ `presence` tie-break,
   gap fill / H13 repair / thông báo "HH:MM"), `optimizer/skill.py`, `validation/skills.py`.
5. **Validation / KPI / output / edit / update:** `validation/rules.py`, `validation/kpi.py`, `output/tables.py`, `output/review.py`, `output/db_writer.py`
   (ScheduleSlotCoverage + gộp giờ + `SkillGapSlots` quy ra giờ), `edit.py`, `update.py` (+ `load_prev_night` H17 không đổi), `backtest/evaluate.py`, `runner.py`.
6. **Test:** viết lại test số theo giờ của SPEC §9 theo slot 30 phút (AC-09, AC-23, AC-24, AC-25); test tất định (AC-05); đo thời gian (AC-35);
   báo cáo chênh TCPH-30 vs baseline (AC-31) gửi Thanh trước khi deploy.
P2 cần migration 0024 (bảng slot, cột DemandMethod) → 0024 đi cùng P2, các cột CPCH để NULL tới P3.

## Impacted files / tables
- Python: `config.py`, `settings.py` (`demand_method`), `service.py`, `calendar.py`, `timeutil.py`, `models.py`, `inputs/forecast.py`, `inputs/sql_source.py`,
  `inputs/loaders.py` (`TCPH_TARGET_MISSING` theo cách tính), mới `inputs/cup_per_tc.py`, mới `inputs/demand_method.py` (đọc toggle cho CLI), mới `demand/cpch.py`,
  `demand/slots.py`, `demand/coverage.py`, `pipeline.py`, `optimizer/{roster,objective,greedy,preflight,skill}.py`, `validation/{rules,kpi,skills}.py`,
  `output/{tables,review,db_writer}.py`, `edit.py`, `update.py`, `backtest/{runner,evaluate,report}.py`, `cli.py`, mới `cup_sync.py`,
  `scripts/register-actuals-sync.ps1`, `auto_scheduling/ACTUALS_SYNC.md`, `auto_scheduling/BACKTEST.md`.
- DB: migration 0023, 0024.
- .NET (không EF migration): `PermissionCodes.cs` (`DemandMethodManage = "Action.DemandMethod.Manage"`, Catalog "Đổi cách tính nhu cầu", `All`; không vào `SmDefaults` / `AreaDefaults`),
  mới `DemandMethodSettingService` + `SettingsController` (`GET/PUT api/v1/settings/demand-method`, `[Authorize]` theo quyền), `SchedulingOptions` (`CpchBandPct`),
  `apps/api/appsettings.json`, `SchedulingRunService` (đọc toggle, `SetEngineEnvironment`), `SchedulingReadService` (cột mới, `vw_schedule_slot`, band CPCH),
  `ScheduleApprovalService` (`NeedsApproval` theo cách tính của lịch, cột CPCH), `SchedulingDtos.cs`, `ApprovalDtos.cs`.
- Web: trang mới `features/settings/SettingsPage.tsx` (Segmented + `App.useApp().modal` + lần đổi cuối / lịch sử), menu quản trị, tag cách tính + card KPI trang Lịch làm việc,
  `HourlyTcphTable.tsx` (mặc định theo giờ, mở rộng 30 phút, virtual scroll), `RunsPage.tsx`, trang Phê duyệt, `apps/web/src/shared/i18n/en/*.ts`; build ra `apps/api/wwwroot`.
- Docs: SPEC gốc (gộp khi signoff), `docs/ops/engine-logic.html`, `CLAUDE.md`.

## Hiệu năng
- Toggle: 1 `SELECT TOP 1` / run (view trên bảng vài dòng); không tính lại lịch đã lưu; UI chỉ gửi 1 PUT.
- Engine: số slot × 2 → vòng lặp `day_state` / objective × ~2. Mục tiêu ≤ 60 s và ≤ 2.5× baseline / store-tuần (AC-35); nếu vượt: cache `DayState` theo ngày,
  tính delta chỉ trên slot của ca bị đổi, precompute `covered_slots` theo template.
- DB / UI: `ScheduleSlotCoverage` = 30–48 dòng / ngày (≤ 336 / tuần); bảng giờ vẫn có sẵn. Web mặc định hiển thị bảng giờ (đọc `ScheduleHourlyCoverage`), "Xem 30 phút" mở rộng
  từ dữ liệu slot đã tải cùng overview (không gọi engine, không tính lại); > 100 dòng dùng virtual scroll của antd Table (AC-36).

## Rollout / switch-back
1. P1 deploy (chỉ bảng + CLI), không đổi lịch.
2. P2 (+ 0024) – **đổi lịch mọi store kể cả TCPH**. Chỉ deploy production sau khi Thanh xem báo cáo TCPH-30 vs 60 và chốt Q-06, Q-07; trước đó toggle production đặt `tcph`
   (ghi 1 dòng sau migrate bằng CLI `demand-method --set tcph`, vì seed là `cpch` và UI toggle tới P4 mới có).
3. P3 + P4 deploy; OPS chạy `sync-cup-per-tc` hằng tuần + back-test P5.
4. Bật CPCH: Administrator gạt toggle → áp cho lần Tạo lịch tiếp theo. Chuyển lại: gạt TCPH, không deploy.
5. Không có rollback về lưới 60 phút bằng toggle (đường cũ đã bỏ) → muốn quay về phải revert code P2 (xem Rollback).

## Risks
- Refactor lưới chạm ~25 file và không còn golden equality → test đơn vị theo slot + báo cáo chênh vs baseline + review roster 11 store với Thanh trước deploy.
- Deploy P2 đổi lịch pilot đang đo theo TCPH giờ (Q-07): mapping chính xác làm lộ thiếu người / MOD ở nửa giờ hand-over, forecast 30 phút có phân bổ khác → số `STAFF_GAP` / `MANAGER_GAP` và TCPH ngày có thể đổi.
- Cả TCPH giờ đây phụ thuộc forecast 30 phút (Q-06); forecast thiếu tuần → CRITICAL `FORECAST_MISSING_WEEK` cho mọi store, không rơi về forecast giờ.
- Seed toggle = `cpch` → nếu P2 lên production trước P3, Tạo lịch sẽ nhận `cpch` chưa hỗ trợ. Cách xử lý: bản P2 trả run "failed" rõ ràng ("CPCH chưa sẵn sàng") khi nhận `cpch`, và Administrator ghi dòng `tcph` ngay sau migrate (Rollout bước 2).
- Lịch cũ (TCPH giờ) sửa sau deploy được kiểm tra theo slot 30 phút → có thể hiện vi phạm mới (Q-18).
- Cột INT `NeededStaffHours`, `MissingStaffHours`, `HoursWithoutManager` nhận người-giờ lẻ 0.5 → làm tròn như `_int`; không đổi kiểu cột.
- Thời gian chạy engine ×2 (AC-35); UI 24h store 336 slot (AC-36).
- Lịch MEGA / ngày lễ quá khứ chưa có nguồn chính thức, store mới không lịch sử → Q-04, Q-05 (Q-01, Q-02 đã chốt 09/12).

## Rollback
- Cách tính: gạt toggle (CPCH ↔ TCPH), có hiệu lực ở lần Tạo lịch tiếp theo.
- Lưới 30 phút: revert commit P2–P4 (tag `pre-30min-grid`), giữ migration (chỉ thêm, code cũ bỏ qua cột / bảng mới) hoặc `alembic downgrade 0022`; chạy lại Tạo lịch cho tuần đang dùng.
