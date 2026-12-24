# PLH Auto Scheduling — Phúc Long

Repo dùng chung DB SQL Server `AutoScheduling`:
- App .NET (Workforce Planning, ASP.NET + EF, chị Tiền phát triển chính) — **UI chính thức** (quyết định 30/11):
  - `apps/api` (controllers, host, `wwwroot` = bản build web), `apps/web` (Vite + React + AntD + TanStack Query, build ra `apps/api/wwwroot`)
  - `packages/WorkforcePlanning.{Domain,Application,Infrastructure}` — EF sở hữu các bảng `dbo.*` (dim_store, dim_store_detail, dim_employee,
    employee_availability_slot, employee_secondment, ops_store_config, forecast_tc_hourly, Users/Roles)
  - Màn xếp lịch .NET (`/api/v1/sched/*`, `SchedulingReadService` …) đọc view `sched.vw_*` bằng Dapper và chạy engine Python qua
    `auto_scheduling.service.execute_run(run_id, store, week, availability_week, user, None, engine)` (`SchedulingRunService`).
- Engine + schema `sched` (Python, phần mình làm):
  - `auto_scheduling/` — engine + ETL (package `auto_scheduling`, SPEC: `auto_scheduling/PLH_Auto_Scheduling_SPEC.md`)
  - `db/` — Alembic + DDL đóng băng `db/sql/000N_*.sql` (schema `sched`: bảng lịch, engine_run, meta_build, view `vw_*`)
- `services/api` (FastAPI) + `services/web` — bản demo 18–19/11, **không phát triển tiếp** (chỉ giữ chạy được).

User: Thanh (OPS, Phúc Long). Trả lời bằng tiếng Việt, giữ thuật ngữ kỹ thuật tiếng Anh.

## Rules
- UI làm trên .NET (`apps/web` + `apps/api` + `packages/*`); được sửa code .NET nhưng **không thêm/sửa EF migration** — bảng/view mới
  tạo bằng Alembic (`db/`), .NET đọc/ghi bằng Dapper. Giữ nguyên chữ ký `execute_run` và không xóa/đổi tên cột trong view .NET đang đọc
  (thêm cột thì được; view `SELECT *` phải `sp_refreshview` trong migration).
- Đăng nhập + phân quyền: tài khoản .NET (`dbo.Users/Roles/Permissions/UserStores`); API chỉ trả store của user (`ICurrentUserService`).
  4 role (03/12): Administrator (= Admin, mọi quyền, tìm theo tên) / OM / AM / SM — tên + thứ tự quyền ở `PermissionCodes.Catalog`
  (API ghi tên lúc khởi động, không migration), mặc định `SmDefaults` / `AreaDefaults` (OM = AM = SM + Báo cáo khu vực + quản lý
  cấu hình cửa hàng) chỉ gán khi role chưa có quyền nào. Báo cáo khu vực cần `Planning.Analysis.View`. Tài khoản AM / ROM tự tạo từ
  `dbo.Persons` vào role AM / OM, store gán theo phân cấp; tài khoản cũ ở role "Manager" được chuyển sang OM / AM lúc khởi động.
- Sửa input trên .NET (màn Nhân viên + kỹ năng / Availability / Secondment / StoreConfig). Không xóa nhân viên (chuyển Inactive).
  Ghi input từ platform (`load-inputs`, kỹ năng, import Nhân viên) tăng `sched.meta_build` (BuiltBy = email).
- Engine chỉ đọc input qua view `sched.vw_engine_*`; .NET đọc qua `sched.vw_*`. Sửa view/bảng = migration mới.
- Mỗi store-week chỉ có 1 lịch: chạy lại thì thay lịch cũ (DELETE ScheduleWeeks → cascade). Giá trị hiển thị cho user bằng tiếng Việt.
- "Bận từ / Bận đến" là giờ bận; bận cả ngày = không xếp ca. Forecast ngoài giờ mở cửa bị bỏ qua (INFO).
- TCPH target không còn nhập ở Cấu hình cửa hàng / Excel cấu hình (22/12, migration 0038): store không cần TCPH để tạo lịch; cột EF
  `ops_store_config.tcph_target` giữ giá trị cũ, dòng mới = 0 và view đọc 0 là không có.
- Band TCPH tuần = target × [0.95, 1.05] (`Config.tcph_band_pct`, toàn chuỗi; .NET `Scheduling:TcphBandPct` phải cùng giá trị).
  `ops_store_config.tcph_ceiling_mult` không còn dùng (bỏ khỏi trang Cấu hình cửa hàng 04/12). Số người cần mỗi giờ vẫn tính theo target.
- Giờ công (CPCH / TCPH) = Regular + Training; NSO ở ngoài (24/12, thay rule 04/12). NSO: giờ không tính cho store, card riêng "Giờ công NSO" (`NsoHours`),
  PT NSO ca 4h hướng tới 5 ngày / 20h, vẫn đếm là người đứng ca. Training = nhân viên mới của store: tính giờ công, ISB / target, số người cần, luật ca như FT / PT;
  chỉ hạn chế (mềm) xếp vào slot thiếu người (`trainee_gap`, `_swap_trainees`, `trainee_share` chia ca PT Training lên mức bình quân PT). Quản lý Training vẫn không làm MOD (H12).
  `ScheduleDailySummary.RegularHours` đã gồm Training, `TrainingHours` là phần trong đó: không cộng 2 cột. .NET cho chọn labor group Regular / Training / NSO (`EmployeeCatalog.LaborGroups`).
- Trước giờ mở / sau giờ đóng cửa theo store (mặc định 30 phút, trang Cấu hình cửa hàng): bảng `sched.store_open_buffer`
  (migration 0017, vì `ops_store_config` thuộc EF) → `vw_engine_store.before_open_min / after_close_min`; store 24h = 0.
  Chỉ bội số 30 phút (mã ca :00 / :30). Ngày đóng cửa hằng tuần cùng bảng, cột `ClosedWeekdays` "1,…,7" (1 = T2, 7 = CN,
  migration 0018) → `closed_weekdays`; ngày đóng = không xếp ca, OFF "Store đóng cửa" (vd 2171 đóng CN).
- Store 0001 ("Sample Store 0001", seed EF) bị ẩn khỏi mọi trang: EF `HasQueryFilter` trên Store + `vw_engine_store WHERE Code <> '0001'`.
- Lịch bận nhiều khung giờ (24/12, migration 0039): 1 NV được nhiều dòng trong 1 ngày (06:00–11:00 + 16:00–22:00), không trùng giờ, ngày AL đứng riêng
  (`BusySlotRules`, dùng cho cả import và nhập tay). Index DB hết UNIQUE nhưng EF model giữ `IsUnique` để khớp snapshot (không thêm EF migration).
- File Excel lịch bận (22/12): cột Ngày ghi "Thứ 2" … "Chủ nhật" (import vẫn nhận Monday / T2), dropdown nhân viên đang làm + người mượn,
  Plant, Ngày, giờ 30 phút / 23:59 / AL.
- Lịch bận: engine chỉ đọc đăng ký của đúng tuần xếp lịch; không đăng ký = rảnh cả ngày / cả tuần (không lấy tuần khác).
- Web: antd 5 + React 19 → dùng `App.useApp()` (`message`, `modal`), không dùng `message.*` / `Modal.confirm` tĩnh (không hiện).
  `SchedulingShell` bọc `<App>`. Template Excel import: `docs/templates/` (Nhân viên, Lịch bận).
- Nhân viên + kỹ năng gộp 1 trang / 1 file (07/12): sheet "Nhân viên" = 7 cột nhân viên + 6 quầy + "Ngày được đánh giá" (cột cuối, để trống được)
  (file mẫu = Xuất Excel; ô mức trống = chưa đánh giá; file cũ không có cột quầy chỉ cập nhật nhân viên). `/proficiency` chuyển về
  `/employees`; API proficiency chỉ còn GET / PUT (sửa từng người). File xuất / mẫu có ràng buộc nhập (22/12): dropdown Position / Employment Type / Labor group / Status / Plant (sheet "Danh mục"), số nguyên cho Employee ID và mức 1-3, ngày dd/MM/yyyy; giá trị hợp lệ ở `EmployeeCatalog`.
- Lý do OFF (`ScheduleRoster.OffReason`): OFF bận (đăng ký bận cả ngày / còn rảnh < 4h với PT, < 8h với FT), OFF tuần (FT/quản lý 1 ngày/tuần),
  OFF do đã đủ người (rảnh nhưng không được xếp), Store đóng cửa.
- Secondment (30/11): store gốc ghi "Đi hỗ trợ" (ngày làm, không OFF, Hours = 0, `SupportStore` = store nhận); **giờ công tính cho store nhận**;
  File 2 do store gốc upload, ngày hỗ trợ lấy ca ở lịch store nhận (chưa có lịch → để trống + sheet "Cần kiểm tra"); File 2 store nhận bỏ
  nhân viên mượn. Store nhận chỉ xếp ca ngày được mượn. Điều động đổi sau khi tạo lịch → `sched.vw_schedule_stale` → cảnh báo "Lịch cũ, cần cập nhật"
  (không tự chạy lại). Tracking: `sched.vw_secondment_hours` (API `secondment-hours`; trang "Giờ công mượn" đã bỏ 01/12).
- Store 24h (H17): NV làm ca qua đêm thì hôm sau không được ca sáng (bắt đầu trước `morning_shift_cutoff` 12:00), kể cả qua tuần
  (đọc ca Chủ nhật tuần trước từ `sched.ScheduleRoster`) và khi sửa ca tay (chặn). Store là 24h khi `dim_store_detail` OpenTime 00:00 và
  CloseTime 24:00/23:59/00:00 (TSN 2072/2077/2215 chưa có giờ → chưa được nhận là 24h).
- Ngôn ngữ UI: nút VI | EN cạnh tài khoản (và ở trang đăng nhập), lưu ở trình duyệt; `useI18n().t('câu tiếng Việt')`,
  từ điển tiếng Anh `apps/web/src/shared/i18n/en/*.ts` (khóa = câu tiếng Việt, thiếu → hiện tiếng Việt). Dữ liệu từ DB / engine
  (loại ngày, lý do OFF, thông báo vi phạm) giữ tiếng Việt; chỉ nhãn ngắn cố định mới dịch khi hiển thị.
- UI tiếng Việt: app "Auto Scheduling"; trang "Lịch làm việc" (nút "Download lịch làm việc" = File 2), kỹ năng (Proficiency) ở trang "Nhân viên",
  tab "Đi hỗ trợ" (secondment) ở Nhân viên, "Lịch sử xếp lịch". Giữ nhóm Manager / FT / PT / NSO / Hỗ trợ, TCPH / TC / MOD.
- Sửa ca tay (trang "Lịch làm việc"): "Lưu tạm" giữ ở trình duyệt → "Xác nhận" gửi cả lô `POST schedules/{store}/{week}/shifts`
  (`dryRun` = chỉ kiểm tra, `edit.apply_edits` + `check_roster`: H01–H17, skill, thiếu người, TCPH ngày/tuần; vi phạm mới so với
  lịch đang lưu) → user "Lưu xuống hệ thống" (vi phạm không chặn lưu) → ghi 1 lần, IsManual + `schedule_edit_log`.
  Chỉ sửa từ hôm nay trở đi, chặn hôm qua trở về (04/12; giờ VN; chặn cả ở UI và `refuse_past_days`, kể cả khi bật back-test).
  Lý do sửa ca (18/12, pilot, migration 0037): mỗi ca sửa tay bắt buộc 1 lý do từ `sched.edit_reason` (7 mã: thiếu NV giờ cao điểm,
  dư NV, NV bận đột xuất, NV xin đổi ca, kỹ năng, MOD, khuyến mãi / sự kiện; `NeedsNote` = bắt buộc ghi chú, hiện không mã nào);
  đổi / chuyển ca bằng kéo thả = 1 lý do chung cho cả 2 ô → `schedule_edit_log.ReasonCode` + `vw_schedule_edit_log.ReasonLabel`. Chọn ở popup Chỉnh ca hoặc từng dòng ở "Xác nhận"
  (ca kéo thả chọn ở đây, 1 dòng cho cả cặp); API `GET edit-reasons`, `POST …/shifts` không dryRun thiếu lý do → 400 (lần AM duyệt yêu cầu cũ không kiểm tra).
- Tuần chưa có lịch (18/12): `overview` trả bản xem trước (`ScheduleWeek.isPreview`, `GetPreviewOverviewAsync`): forecast 30 phút trong giờ mở cửa
  × cup per TC (snapshot engine sẽ dùng), số người cần = max(2, round_half_up(ly ÷ CPCH target ÷ 0,5)), target = lịch gần nhất của store (không có → 8),
  giờ target ly ÷ 10 – ly ÷ 8, nhân viên Active của store với ô ca trống (DayType ""); trang Lịch làm việc hiện đủ, không sửa ca được; `/board` không cần lịch.
- "Cập nhật lịch" (07/12, nút trên trang Lịch làm việc + banner lịch cũ; `POST schedules/{store}/{week}/update` `{dryRun}`,
  `update.update_schedule` qua `edit_shift_from_file` mode "update"): khi lịch bận / phép / đi hỗ trợ / nhân viên đổi sau khi tạo lịch,
  giữ lịch đang lưu (ca sửa tay, OFF tuần FT, ngày không ảnh hưởng, ngày đã qua), bỏ ca xung đột và xếp lại riêng ngày bị ảnh hưởng
  từ hôm nay; nhân viên mới (chưa có dòng trong lịch) chỉ xếp từ ngày mai, các ngày đến hôm nay ghi OFF "Chưa vào làm"
  (`Roster.not_started`, giữ ở lần cập nhật sau), FT / quản lý mới không có OFF tuần trong tuần vào làm (bỏ H08); xem trước ca đổi + vi phạm rồi mới lưu (Action 'update' trong `schedule_edit_log`, CreatedAt = lúc lưu).
  `vw_schedule_stale` (migration 0019) đếm cả slot lịch bận sửa sau CreatedAt; xóa từng dòng lịch bận thì view không thấy.
  Lý do từng dòng: `sched.vw_schedule_stale_detail` (migration 0021) → `ScheduleWeek.staleReasons` hiện cạnh banner; điều động đã hủy /
  bị từ chối chỉ tính khi lịch đã có nó (đang Active lúc tạo lịch). Migration 0022 kiểm tra thêm lịch đang lưu (từ hôm nay): lệch điều động Active (store gốc
  chưa ghi "Đi hỗ trợ" / store nhận thiếu người mượn), 1 NV "Làm" ở 2 store cùng ngày (chỉ báo store không phải store nhận),
  ca của NV không còn trong danh sách store. Cập nhật không đổi ca nào vẫn lưu được ("Xác nhận lịch đã khớp") để tắt cảnh báo.
  Cập nhật lịch / sửa ca chạy được cho tuần hiện tại (`prepare_store_week(stored_schedule=True)`); tạo lịch mới vẫn chỉ tuần sau.
  Điều động luôn đọc theo ngày thật của tuần (không dời theo tuần lịch bận back-test); .NET luôn set `SCHED_DEFAULT_AVAILABILITY_WEEK`
  (rỗng khi `Scheduling:DefaultAvailabilityWeek` null) để `.env` của repo không lọt vào.
- Engine một cách tính CPCH (10/12, coverage first; TCPH chỉ tham khảo): lưới 30 phút, số người cần mỗi slot = round_half_up(ly ÷ target ÷ 0,5), tối thiểu 2,
  target CPCH = 8 + (ISB − 1) × 1,0 (8–10); ly = TC dự báo theo kênh × cup per TC (`sched.cup_per_tc`, `sync-cup-per-tc`, migration 0023–0024;
  spec `specs/001-cpch-demand`). Ca chỉ bắt đầu / kết thúc tại :00 và :30 (UI chọn giờ bước 30 phút, kéo thả snap 30 phút).
- Quầy theo từng ca (migration 0025, `validation/skills.py::assign_station_per_shift`, TS `lib/stations.ts` phải giống): ưu tiên vào ca sớm theo
  Cashier > Tea/Coffee Prep > Topping > Presenter > Bread > Lobby; luôn có Cashier + 1 người pha chế; không Lobby lúc mở cửa.
  Quầy MOD (18/12): quản lý (`counts_as_mod`) chỉ đứng MOD cả ca, 6 quầy chỉ chia cho FT / PT (1 FT/PT cạnh MOD = Cashier);
  MOD vẫn nằm trong số người cần mỗi slot; mọi slot phải có MOD (= rule có quản lý). TS `countsAsMod` phải giống.
- Chốt 1 cách xếp (18/12): CPCH đảm bảo đủ người, trang Lịch làm việc chỉ còn nút "Tạo lịch" / "Tạo lại lịch" (gửi `priority: coverage`,
  không keepBoth), bỏ nút + kicker so sánh; code theo target / so sánh / 2 bản vẫn giữ để bật lại. Coverage first vẫn giữ CPCH ngày / tuần
  trong [8, 10] cho mọi store (`Config.cpch_min/cpch_max`, trọng số "range" 1e10 trên các term đủ người, dưới MOD; cảnh báo `CPCH_OUT_OF_RANGE`;
  23/12: mọi cảnh báo / cờ đạt target / giờ target CPCH của engine theo 8–10 qua `StoreParams.cpch_range`, band ISB ±5% chỉ còn cho bước xếp ca).
  Đủ người = 1 rule phẳng mọi slot (chốt 18/12): thiếu 1 người-giờ = dư 3 người-giờ (`gap_lin` 3e4 / `over_lin` 1e4, env `SCHED_GAP_OVER_RATIO`; 1:3 tốt hơn 1:2 trên 9 store pilot),
  không chia cao điểm / thấp điểm, không bình phương (các term staff_gap² / peak_gap / evening / overstaff / excess_sq = 0 ở coverage first).
  Coverage first tắt phạt band target ±5% (`band` = 0, 18/12): chỉ còn khoảng CPCH 8–10 (store target 10 bị kéo thiếu người giờ trưa).
  Card: dòng 1 dự báo / thực tế (TC, số ly, Sales = TC × bill bình quân / `actual_sales_daily`), dòng 2 Giờ công và CPCH lịch / target
  (giờ target = ly dự báo ÷ CPCH target), bỏ card TCPH; hover COL % hiện đơn giá giờ (`ScheduleWeek.laborHourlyCost` từ `labor_cost_rate`).
  Góc bảng bỏ so sánh baseline (thay bằng target).
- 2 cách xếp CPCH (11/12): `Config.cpch_priority` (`target` = band_first, `coverage` = coverage_first, mặc định coverage), lưu `ScheduleWeeks.PlanPriority` (0030; NULL = coverage). "So sánh 2 cách xếp" (`POST schedules/{store}/{week}/compare-priorities`) xếp thử trong bộ nhớ. Giữ 2 bản (0031): chạy với `keepBoth` (env `SCHED_KEEP_BOTH`) → bản kia cất ở `sched.ScheduleVariant` (Payload JSON 6 bảng Schedule* + Summary KPI/gap); lịch chính vẫn 1 bản/store-tuần. `GET schedules/{store}/{week}/versions` (gap bản đang dùng = số thật, bản cất = snapshot), `POST …/switch-version` (`edit_shift_from_file` mode "switch", hoán đổi, ca sửa tay đi theo bản cất). Chạy lại lịch không keepBoth thì xóa bản cất (đã cũ). Code: `output/versions.py`.
- Rebalance (11/12, `GreedyScheduler.step8_rebalance`, sau bước 7): chuyển nguyên ca không khóa (FT sang khung 8h khác, PT sang mã ca khác, không dài hơn) từ slot dư sang slot thiếu khi objective giảm và vẫn giữ sàn H09/H11/H13, lặp với bước 7; không tăng giờ công. Store 2019 tuần 14/12 (target): thiếu 37→29h, dư 15,5→7,5h, giờ không đổi.
- Hoạt động ngoài quầy (spec `specs/002-offfloor-activity`, P1 11/12, migration 0032): training / công tác / họp = có công ở store, không đứng quầy, không vào người xếp / WH của CPCH. Bảng `sched.employee_activity` (1 NV x 1 ngày, giờ NULL = cả ngày, `PaidHours`) → `vw_engine_activity` → `BusyBlock.activity` (`pipeline.activity_blocks`, `Roster.activity` / `activity_all_day`). Cả ngày = như nghỉ phép (không xếp ca, tính như ngày làm cho H08, giờ trả lương + chi phí); khung giờ = giờ bận. Roster ghi `DayType` = "Hoạt động" (cả ngày, Hours = PaidHours) hoặc dòng 'Làm' + cột `ActivityType/Hours/Start/End`; ghi chú ở `Note`. Đã xong P1 (engine + DB), P2 (API `api/v1/employee-activities` + tab "Hoạt động" ở trang Nhân viên, SM nhập, chặn trùng nghỉ phép / đi hỗ trợ), P3 (chip "Hoạt động" + dấu ◔ trên ô Làm ở BoardTable, migration 0033: thêm / đổi / xóa hoạt động sau khi tạo lịch → "Lịch cũ"); còn P4 import / File 2 / giờ công theo tháng (`vw_working_time_daily` chưa cộng 'Hoạt động').
- Backtest 3 cách xếp (15/12, migration 0034, tab "Backtest" chỉ Administrator: quyền `Action.Backtest.View` nằm trong `PermissionCodes.All`, không có ở role mặc định): Admin gửi file lịch Palexy
  của store-tuần → `python -m auto_scheduling compare3 --store 2030 --week 2026-12-07 --palexy <file>` (`backtest/compare3.py`) chạy engine theo target + đủ người trong bộ nhớ, dựng
  lịch Palexy (NV lạ vẫn tính là có người), chấm cả 3 theo ly thực tế (cần đủ 7 ngày `actual_cups_30min`; cần = max(2, round_half_up(ly ÷ target ÷ 0,5))) → `sched.backtest_compare`
  (JSON, 1 dòng/store-tuần, chạy lại thì thay). .NET chỉ đọc (`api/v1/backtest`, `BacktestService`), web `features/backtest`.
- "Báo cáo pilot" (18/12, menu Quản trị hệ thống `/pilot`, chỉ Administrator = quyền `Action.Backtest.View`; API `GET pilot?stores=&from=&to=`,
  `GetPilotReportAsync` dùng chung `BuildStoreReportAsync` với trang Báo cáo): chọn store (nhớ ở trình duyệt) + tuần; dự báo vs thực tế (TC / ly, MAPE ngày),
  giờ lịch / thực tế / target (ly thực ÷ 10..÷ 8), CPCH, COL % vs 12% và COL SAP 12 tháng trước của store, % ca SM sửa (set / off theo NV-ngày ÷ ca Làm;
  'update' tính riêng), giờ +/− do sửa (lần sửa đầu OldValue → lần cuối NewValue), sửa trong ngày, lý do; lịch đúng hạn = tạo trước hết thứ Sáu tuần trước.
- Baseline CPCH / giờ công (migration 0026, `inputs/baseline.py`): Σ ly ÷ Σ giờ chấm công của tối đa 3 kỳ lương (26 → 25) trước tuần, lưu `ScheduleWeeks.Baseline*`.
- Sự kiện ngày (Noel, Tết Dương lịch, double day): `day_type` / `event_key` của forecast 30 phút (`vw_store_day_event`, migration 0040; bảng giờ `dbo.forecast_tc_hourly`
  dừng ở 20/12, không đọc nữa), tên tiếng Việt ở `EVENT_LABELS` (`lib/rosterBoard.ts`).
- Khuyến mãi (10/12): `sync-promotions` đọc SAGE `dbo.zlo_raw_promotion` (`SCHED_SAGE_CONN` trong `.env`, chỉ đọc) → `sched.promotion` (migration 0027, cột `Detail`
  = tặng gì / combo mấy ly / giá, 0028) → `vw_promotion_day`; popup ngày hiện theo kênh (Dine in / App-Web / Grab / Be / Zalo / Xanh / Shopee), nhóm Mua tặng /
  Merchandise kèm nước / Combo / Giảm giá / Giảm giá món. Backtest: uplift lên cup per TC yếu, không đưa vào engine.
- Số ly + Food thực tế (migration 0029): `sync-actuals` ghi thêm `Cups` (LY, trừ PC - Extra) và `Food` (category "Bánh (bánh kẹo…" gồm bánh / sữa chua / mì Ý / flan + bánh mì que)
  vào `actual_tc_hourly` / `actual_sales_daily`; card "Số ly thực tế" đọc từ đó.
- Phê duyệt (07/12, trang "Phê duyệt" + badge menu, `api/v1/approvals/*`, migration 0020):
  * Đi hỗ trợ: store gốc tạo / sửa → `Status = Pending` (chờ store nhận); store nhận (Employee.Manage + quyền store nhận) chấp nhận
    → Active, hoặc từ chối → Rejected. Luôn chờ store nhận duyệt, kể cả người tạo có quyền store nhận (AM / OM / Admin tự duyệt ở trang Phê duyệt). Engine chỉ dùng Active
    (`INACTIVE_SECONDMENT` có pending); Pending không làm lịch "cũ". Log ai gửi / duyệt / lý do: `sched.secondment_decision`.
  * Sửa ca tay: SM lưu thẳng, kể cả khi CPCH tuần ngoài 8–10 (bỏ bước AM duyệt sửa ca ngoài target 24/12, vì mọi lịch đều phải duyệt; bảng
    `sched.schedule_edit_request` chỉ còn giữ yêu cầu cũ).
    Kiểm tra sửa ca (`edit.check_roster`) cũng so CPCH ngày / tuần với 8–10; TCPH chỉ còn cho lịch cũ tính theo TCPH.
    Thông báo chỉ trong app (badge refresh 60s), chưa có email.
  * Duyệt lịch (24/12, migration 0039, `api/v1/approvals/schedules`): AM / OM (`Planning.Analysis.View`) duyệt / trả lại (bắt buộc lý do) mọi lịch từ tuần này
    của store mình, dù có sửa ca hay không, đạt target hay không; duyệt nhiều lịch 1 lần ở tab "Duyệt lịch" hoặc từng lịch trên trang Lịch làm việc.
    `sched.schedule_approval` + `vw_schedule_approval`: quyết định gắn với `VersionAt` (lần tạo / cập nhật / sửa ca cuối), lịch đổi sau đó → tự về Pending;
    bảng có cùng chỉ số với card trang Lịch làm việc (giờ công / CPCH vs target, COL %, FT / PT, % dư / thiếu, giờ thiếu quản lý; tính trong SQL của
    `ListSchedulesAsync`, sửa công thức card thì sửa cả đây). Chưa duyệt (Pending / Returned) thì khóa nút Download và API `file2` trả 409, mọi role, mọi tuần.
- Trang "Hướng dẫn sử dụng" (24/12, `/guide`, mọi user): nội dung `apps/web/src/features/guide/guideContent.ts` + ảnh `guide/img/*.webp`, lấy từ file PowerPoint
  hướng dẫn SM; đổi chức năng thì sửa file này (chỉ tiếng Việt). Mục lục dạng dropdown, mỗi lần chỉ hiện 1 phần (tìm kiếm thì hiện mọi phần khớp).
- Skill (Proficiency Chart, 6 quầy, bảng `dbo.employee_proficiency` do migration 0006 tạo, SM import cùng file Nhân viên).
  Mỗi giờ: ≥ 6 người → đủ 6 quầy; < 6 → Cashier > Topping > Presenter; mỗi người 1 quầy (MOD tính),
  ưu tiên level 3 > 2 > 1, chưa đánh giá = level 1. Thiếu level 3: level 1 → WARNING `SKILL_GAP`, level 2 → INFO.
  Từ 03/12 engine dùng skill khi xếp (`optimizer/skill.py`): sau ca mở/đóng + MOD (chọn quản lý lấp quầy thiếu level 3) có bước
  lấp skill (FT chọn khung, PT trong số người cần), điểm phạt skill dưới band + MOD; **band trước**: skill chỉ đổi ai làm, không
  thêm người / làm xấu band. Store chưa có chart → chỉ kiểm tra như cũ.
- Chi phí nhân sự ước tính (chỉ hiển thị, engine không tối ưu theo chi phí): `sched.labor_cost_rate` (migration 0009), nạp bằng
  `labor-rates --sap-file …` từ SAP ACDOCA TK 641170* theo tháng (Databricks `udp_plh_pro.udp_staging_silver.saps4plh_acdoca`,
  khử trùng lặp snapshot, VND = hsl × 100). FT/QL = bình quân chuỗi / người / 26 ngày, tính theo ngày đi làm + ngày phép; PT = giờ ×
  đơn giá giờ (chưa có giờ PT thật: chi phí 3P ÷ (số PT × 20h/tuần), `--pt-rate` để nhập tay). Hệ số vị trí `sched.labor_cost_position_weight`
  (mặc định 1). Doanh thu ước tính = TC dự báo × giá trị bill (doanh thu SAP ÷ bill `sched.actual_tc_hourly`). Người mượn tính cho store nhận.
- Trang "Báo cáo" (18/12, menu dưới Lịch làm việc, `/scheduling/report`, thay nút "Báo cáo"; API `GET report/{store}/{week}` = số theo ngày
  từ 26/12 năm trước đến hết W+2, web gộp ở `lib/report.ts`): luôn tính từ tuần này, không còn chọn tuần ở đầu trang (thanh trên = tab + chọn store; mỗi tab có header riêng: tiêu đề + kỳ
  bên trái, filter bên phải); tab Weekly (tên tab Weekly / Month to Week / Year to Week; tuần này 2 cột: Dự báo = forecast + lịch cả tuần, Thực tế = cộng dồn các ngày đã có sales
  kèm % so với dự báo cùng ngày, chỉ cho Sales / TC / Số ly; từ Giờ công trở xuống tuần này chỉ hiện Dự báo (ô Thực tế để trống); W+1, W+2 cột Dự báo so với dự báo tuần này;
  W+2 trống khi chưa có forecast; không gợi ý giờ bù), MTW (tuần của kỳ lương 26 → 25, chọn kỳ T{tháng}/{năm}, bấm tuần xổ bảng từng NV
  (cột Mã NV / Họ tên / Nhóm / Chức vụ / Loại HĐ / Store gốc, Giờ trên lịch = giờ ca `weekWorkHours`, chấm công: làm / nghỉ có lương / OT / trả lương) từ `working-time`; bảng giờ trả lương từng NV cả kỳ chia 5 nhóm như trang Lịch (Manager / FT / PT / NSO / Hỗ trợ),
  cột từng tuần (đậm = chấm công, thường = lịch, ~ = ước tính) + dự kiến cả kỳ = tuần đã qua chấm công, còn lại lịch, tuần trống theo bình quân ngày; PT dự kiến ≥ 90h gắn nhãn BHXH),
  YTW (từng kỳ lương, chọn năm lương, bấm kỳ xổ từng tuần). Giờ công = chấm công, ngày chưa có thì giờ Regular của lịch; CPCH / COL / lệch chỉ
  tính trên ngày có giờ công. CPCH target = lịch gần tuần nhất (store chưa có lịch → không có giờ target). Dự báo ngày không có lịch =
  forecast mới nhất × cup per TC theo giờ; sales dự báo = TC × AvgTicket (`labor_cost_rate`); sales thực tế = `NetSalesExclVat`
  (chưa VAT như SAP TK 511, COL % so được với FIN; T1–T11/2026 SAP: 2019 12,8%, 2030 12,4%).
  Chi phí của COL %: tháng ĐÃ CHỐT SỔ (23/12: SAP hạch toán lương ngày cuối tháng, ghi trong ngày 2–8 tháng sau; chốt = `LoadedAt` từ ngày 10
  tháng sau và chi phí > 0, `SapClosedSql`; trước đó chỉ có bút đảo trích trước, số âm) = chi phí SAP 641170* (`sync-sap-cost` → `sched.sap_labor_cost_monthly`, migration 0035,
  ACDOCA store × tháng, chia cho từng ngày theo giờ công chấm công / lịch), còn lại = đơn giá giờ × giờ (ước tính); nhãn SAP / Ước tính (chấm công / lịch) + số ngày;
  dưới nửa số ngày có chi phí → không hiện COL % (`colShown`). Chart MTW + YTW (`PeriodChart`): cột Sales / TC / Số ly, đường Giờ công / CPCH / COL %.
  Tháng SAP còn mở (trích trước / đảo) → chạy lại `sync-sap-cost` (thay các store-tháng đọc được).
- ADS (23/12, Average Daily Sales) = sales chưa VAT ÷ số ngày có sales > 0 (`sellDays`); nhiều store = chia cho store-ngày, tức bình quân 1 store 1 ngày. Có ở card, chart, bảng
  của Báo cáo, Báo cáo khu vực (`ads()` trong `lib/report.ts`, `AreaAggDto.SellDays`) và Báo cáo pilot (chỉ ngày có cả dự báo và thực tế). Trên chart ADS là 1 line trong chart có sẵn (không thêm khung / chart mới); Weekly của store chỉ vẽ ADS thực tế.
- Target giờ công hiển thị (18/12): không theo ISB nữa, mọi store target = CPCH 8–10 → giờ target = số ly ÷ 10 đến số ly ÷ 8;
  chỉ phần ngoài khoảng mới là lệch (trang Báo cáo, card + góc bảng Lịch làm việc). Engine vẫn tính số người cần mỗi slot theo CPCH ISB. Card, góc bảng Lịch làm việc và bảng Duyệt lịch (24/12): "target" = CPCH theo ISB của cửa hàng (vd 9,92, ISB 2,92) và giờ = ly ÷ target đó, "khoảng chấp nhận" = 8–10; chỉ ngoài khoảng mới báo đỏ.
- Tab "Báo cáo khác" (3 báo cáo cũ) đã bỏ 22/12. Trang "Tổng quan" đã bỏ 03/12, URL `/scheduling` chuyển về Lịch làm việc.
  "Báo cáo khu vực" (23/12, `GET /api/v1/sched/area?week=&segments=from:to,…&plan=`, OM/AM từ `sched.vw_store_org`): cùng chỉ số và kỳ với trang Báo cáo
  (Weekly: tuần này / W+1 / W+2, MTW, YTW), mọi store của user: 7 card (sales, TC, ly, giờ công, CPCH, COL %, lịch đã xếp / tổng store), `PeriodChart`,
  bảng OM → AM → Store có cột "Store chưa xếp lịch" (tuần đang chọn, MTW / YTW = tuần cuối kỳ). Số theo ngày dùng chung `BuildStoreReportsAsync` với trang Báo cáo;
  server cộng sẵn store × segment (`AreaAggDto.Of` = bản C# của `aggregate()` trong `lib/report.ts`, sửa phải sửa cả 2). CPCH / COL % nhóm chỉ tính store có giờ công /
  chi phí và luôn ghi n/N store. Store chưa có `labor_cost_rate`: sales dự báo = TC × bill bình quân thực tế 4 tuần trước (cả trang Báo cáo). Đã bỏ các chart xu hướng
  TCPH / giờ công / TC và "Số liệu khu vực theo tuần".
  Tab MTW của khu vực có "Giờ công theo tháng" (kỳ lương 26 → 25, `/api/v1/sched/working-time`, view `sched.vw_working_time_daily` migration 0015):
  giờ trả lương / nghỉ có lương / OT theo store và từng NV, nguồn Lịch (`ScheduleRoster`) hoặc Chấm công (`actual_attendance`); 1 công = 8h.
- Back-test (demo): forecast chỉ có đến tuần 09/11/2026; lịch bận tuần `SCHED_DEFAULT_AVAILABILITY_WEEK` được dùng lại theo thứ.
- Không commit `.env`, `data/*.xlsx`, `reports/`, `dist`, `openapi.json`, `appsettings.Development.json`. Không để lại `__pycache__`.
- Xong mỗi thay đổi: `pytest -q`, `ruff check` file đã sửa, `dotnet build apps/api`, `cd apps/web; npx tsc -b` + `npm run build` (PowerShell).
- Không chạy cả app .NET vào DB dùng chung khi chưa cần: startup tự `MigrateAsync` + seed user/role. Kiểm tra service bằng harness gọi thẳng class.
- PowerShell 5.1 `Get-Content`/`Set-Content` làm hỏng file UTF-8 không BOM — sửa file bằng Edit/Python, không bằng PowerShell.

## Commands (từ gốc repo, PowerShell)
- Python: `.venv\Scripts\python` (3.13). Cài: `.venv\Scripts\python -m pip install -e auto_scheduling -e services/api`
- DB: `.env` trỏ **10.235.64.126** (`AutoScheduling`, từ 30/11; .125 cũ không dùng nữa). Migrate: `.venv\Scripts\python -m alembic -c db/alembic.ini upgrade head` (head 0040)
- Back-test (A lịch SM / A2 chấm công / B engine + forecast / C engine + TC thực tế, xem `auto_scheduling/BACKTEST.md`):
  `load-actuals --tc … --file2 … --attendance …` → `sched.actual_tc_hourly` / `sched.actual_roster`; `backtest --stores … --weeks 2026-10-26:2026-11-23`
  → `reports/backtest_*.xlsx` (engine chạy trong bộ nhớ, không ghi Schedule*); `backtest-template` = file mẫu điền TC thực tế.
- TC thực tế theo giờ + doanh thu theo ngày (07/12): query thẳng Databricks `plh_bill_detail_vw` (TC = bill bán khác nhau, mọi kênh;
  sales = net_sale_amount gồm VAT, trừ đơn trả hàng), không qua CSV: `sync-actuals` (`actuals_sync.py`, databricks-sdk Statement
  Execution) → `sched.actual_tc_hourly` / `sched.actual_sales_daily`; mặc định mọi store đang hoạt động, từ ngày đã nạp − 3 ngày tới D-1
  (không lấy hôm nay); exit 2 = chưa có D-1, 3 = lỗi Databricks. Auth: `SCHED_DATABRICKS_PROFILE` (hoặc `DATABRICKS_HOST` + `DATABRICKS_TOKEN`),
  warehouse `SCHED_DATABRICKS_WAREHOUSE_ID` / `DATABRICKS_WAREHOUSE_ID`. Task Windows (máy Thanh, sau chuyển server): sync-actuals 08:30 hằng ngày, weather T2 08:00, sync-cup-per-tc T2 09:00, sync-sap-cost ngày 10 hằng tháng 09:30: `scripts
egister-actuals-sync.ps1`
  (log `auto_scheduling/reports/sync`). `load-sales --file` / `load-actuals --tc` chỉ còn để dự phòng. Chi tiết: `auto_scheduling/ACTUALS_SYNC.md`.
- Chấm công HR (COL + back-test A2): SharePoint Tài chính `BI01- Finance/Data/Labor/HR_Bang cham cong/<năm>` đồng bộ OneDrive về máy
  ("Thêm lối tắt vào Tệp của tôi"), rồi `sync-attendance --load --stores …` (bản sao ở `auto_scheduling/reports/attendance`, không commit)
  → `labor-rates --sap-file …` (COL = đơn giá giờ chung × giờ công, migration 0014).
- Nạp input: `cd auto_scheduling; ..\.venv\Scripts\python -m auto_scheduling load-inputs --stores 2189,2030 --week 2026-11-16 --tcph 2189=5.75,2184=6.08,2030=5.64`
- Chạy engine → DB: `..\.venv\Scripts\python -m auto_scheduling run --stores 2189,2184,2030 --week 2026-11-09`
- .NET SDK 10: `$env:USERPROFILE\.dotnet\dotnet.exe` (cài user-local, không có trong PATH). Build: `& "$env:USERPROFILE\.dotnet\dotnet.exe" build apps/api/WorkforcePlanning.Api.csproj`
- Deploy .NET (IIS): DB đích phải ở Alembic head (0040) trước; `Scheduling:EngineRoot` = thư mục chứa
  `auto_scheduling/auto_scheduling/service.py` (bản publish không có engine), `Scheduling:PythonExecutable` = python đã cài
  `auto_scheduling` deps; app pool phải đăng nhập được DB (engine dùng cùng connection string). Python không chạy được → run "failed" kèm lý do.
- Web .NET: `cd apps/web; npm ci; npm run build` (ra `apps/api/wwwroot`, commit cùng code). Dev: `npm run dev`.
- Chạy localhost (API :5224 + web dev :5173, dừng server cũ trên 2 cổng): `powershell -ExecutionPolicy Bypass -File scripts\run-local.ps1`
  (`-Build` = tsc + npm build trước, `-ApiOnly`).
- Test: `.venv\Scripts\python -m pytest -q` · DB thật: `-m integration`
- `.env` cần `SCHED_SQL_CONN` (chuỗi ADO, cùng `ConnectionStrings:DefaultConnection` của .NET); back-test: `SCHED_ALLOW_PAST_WEEKS=true` + `SCHED_DEFAULT_AVAILABILITY_WEEK`
  (chỉ cho CLI). Khi .NET gọi engine, `appsettings.json` quyết định: `Scheduling:BackTest` → `SCHED_ALLOW_PAST_WEEKS`,
  `Scheduling:DefaultAvailabilityWeek` → `SCHED_DEFAULT_AVAILABILITY_WEEK` (biến môi trường thắng `.env`).
- Mã ca chấm công ở bảng `dbo.dim_shift_code` (platform tạo, migration 0005; engine đọc `sched.vw_engine_shift_code`).
  Test dùng `auto_scheduling/tests/fixtures/shift_codes.csv`.
