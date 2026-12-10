# 001 CPCH demand + lưới 30 phút - Tasks

> Spec: ./spec.md · Plan: ./plan.md · Status: Draft (chờ duyệt spec + plan) · Last updated: 09-Dec-2026 (rev 2)
> Owner: `developer` = agent dev; người: Thanh (OPS, duyệt nghiệp vụ), Giang (forecast), Tiền (review .NET / deploy; không có EF migration), Edward (PM).
> Production: P2 trở đi đổi lịch mọi store → deploy production chờ T-42 (Q-07).

## P0 – Chuẩn bị, chốt dữ liệu (không code engine)
| ID | Task | Covers | Size | Owner | Status |
|---|---|---|---|---|---|
| T-01 | Đề xuất danh sách category đồ uống: query Databricks (read-only) distinct `category` + số dòng + product mẫu, 8 tuần, 11 store pilot; gửi Thanh duyệt | R-08, Q-01 | S | developer → Thanh | done (09/12) |
| T-02 | Soi cấu trúc combo / topping / túi / dòng AHM trong `plh_bill_detail_vw` (bill mẫu ẩn danh), đề xuất luật đếm ly combo | R-08, AC-11, Q-02 | S | developer → Thanh | done (09/12) |
| T-03 | Distinct `LOWER(TRIM(sale_type))` 26 tuần + số bill, đối chiếu bảng ánh xạ R-11 | R-11, AC-15 | S | developer | done (09/12, dùng inventory 2025-01-01→2026-12-07: mọi sale_type đã thấy đều có trong seed R-11; baemin 0 bill vẫn giữ) |
| T-04 | Kiểm tra `dbo.v_forecast_tc_30min_current`: tổng 30 phút vs forecast giờ, `tc_dine_in + tc_delivery = tc_p50`, `day_type` mọi tuần; hỏi lịch refresh sau 14/12 | R-04, R-05, Q-06, Q-09 | S | developer + Giang | done (09/12: số liệu khớp; Thanh xác nhận forecast 30 phút chạy tiếp) |
| T-05 | Chốt nguồn lịch sử ngày MEGA + luật lookback / fallback MEGA | R-10, Q-04 | S | Giang + Thanh | todo |
| T-06 | Chốt Q không chặn (Q-09…Q-19) | R-09, R-13, R-23 | S | Thanh / Edward | todo |

## P1 – Data: cup per TC + view forecast 30 phút
| ID | Task | Covers | Size | Owner | Status |
|---|---|---|---|---|---|
| T-07 | Migration 0023 (`0023_cpch_inputs.py` + `db/sql/0023_cpch_inputs.sql`): bảng cup / actual cups / run log, view `vw_engine_forecast_30min`, `vw_engine_cup_per_tc`, `vw_actual_cups_30min`; ghi chú giữ `vw_engine_forecast` | R-04, R-11, R-12, AC-17, AC-28 | M | developer | done (09/12 rev 2: bỏ `DayClass`, FallbackLevel 0–3, thêm `special_day` (seed 34 MEGA + 2 SOCIAL), `cup_uplift`, view `vw_engine_cup_uplift`; downgrade 0022 → sửa → upgrade, head 0023) |
| T-08 | `cup_sync.py`: query Databricks (dùng `actuals_sync`), gom theo bill, ánh xạ kênh, ghi `actual_cups_30min`, log `cup_per_tc_run` + `meta_build`; exit 3 / 4 | R-08, R-11, R-12, AC-10, AC-11, AC-15, AC-17 | L | developer | done (09/12: gom theo bill (slot = CALTIME đầu của bill), AHM gồm `ahamove`, map kênh đọc từ `sched.cup_sale_type_channel`, 1 transaction / store, `cup_per_tc_run` + `meta_build`, exit 3 / 4) |
| T-09 | Compute cup per TC: 8 ngày cùng thứ ≤ D-1 bỏ ngày đặc biệt, ô thứ × giờ, L0 / L1 / L2 / L3 giữ giờ (R-09), ngưỡng 30 bill, chỉ trong store, `FallbackLevel`, `CellBills`, `LOW_BILLS` | R-08, R-09, AC-12, AC-13 | M | developer | done (09/12: `compute_cup_per_tc`, 336 dòng / store (2 kênh × 7 × 24 giờ); Bills / Cups = level đã dùng, CellBills = ô L0; live 2019 T4 08h 1,213 / 2,480 L0) |
| T-10 | `sched.special_day` (tự thêm từ forecast `day_type`, seed tạm 2024→ ngày trùng tháng + 20/11), bảng `sched.cup_uplift`, tính uplift store / chuỗi (R-10), bỏ ngày đặc biệt khỏi cửa sổ; sửa 0023 chưa commit: bỏ `DayClass` khỏi `cup_per_tc`, thêm 2 bảng (downgrade → sửa → upgrade) | R-08, R-10, R-26, AC-14, AC-39, AC-40 | M | developer | done (09/12: uplift query Databricks theo ngày chỉ ngày sự kiện + ngày nền; live chuỗi MEGA Delivery 1,066, In-store 0,968; 20/11 In-store 1,060, Delivery 1,109) |
| T-11 | CLI `sync-cup-per-tc [--stores] [--from] [--to] [--as-of]` + `ACTUALS_SYNC.md` + lịch tuần trong `scripts/register-actuals-sync.ps1` | R-12, AC-16, AC-17, Q-17 | S | developer | done (09/12: `sync-cup-per-tc [--stores] [--from] [--to] [--as-of] [--overlap] [--no-uplift] [--dry-run]`, task thứ 2 07:30 trong `register-actuals-sync.ps1` (chưa đăng ký trên máy); AC-16 phần engine ở T-26) |
| T-12 | Tests P1: `test_channel_mapping`, `test_cup_count`, `test_cup_per_tc_fallback`, `test_cup_window` (AC-14), `test_uplift` (AC-39, AC-40), `test_cpch_golden_2019` (AC-38) (bill giả lập) | R-22, AC-10–AC-15, AC-37 | M | developer | done (09/12: `test_cup_sync.py` + `test_cup_per_tc.py`, 26 test; AC-38 chỉ phần cup per TC, phần CPCH / người cần ở T-26 / T-30; seed ngày đặc biệt vẫn tạm chờ Q-04) |

## P2 – Engine một lưới 30 phút (cả TCPH)
| ID | Task | Covers | Size | Owner | Status |
|---|---|---|---|---|---|
| T-13 | Tag `pre-30min-grid`; baseline TCPH-60: 11 store pilot × 4 tuần → `reports/baseline_tcph60_*.parquet` (ẩn danh, không commit) + đo thời gian chạy | R-20, AC-31, AC-35 | S | developer | done (09/12: tag local `pre-30min-grid` trên fb7ba59; 44 store-tuần (2034 / 2171 không xếp được: thiếu quản lý), 0,7–7,0 s / store-tuần) |
| T-14 | `config.py` (`SLOT_MINUTES = 30`, `SLOT_H = 0.5`), `calendar.py`, `timeutil.py`: `operating_slots`, `covered_slots` theo phút | R-17, AC-23 | M | developer | done (09/12) |
| T-15 | Loader forecast 30 phút (`inputs/forecast.py`, `inputs/sql_source.py`) cho cả 2 cách tính, bỏ loader giờ; TCPH demand = `tc_q / tcph_target / 0.5` | R-04, R-05, R-07, AC-06, AC-07, AC-09 | M | developer | done (09/12: đọc `vw_engine_forecast_30min`; loader giờ bỏ, file giờ → lỗi) |
| T-16 | `demand/slots.py`, `demand/coverage.py`: khóa slot, `labor_people`, peak window theo phút, tổng × SLOT_H | R-17, AC-24, AC-25 | M | developer | done (09/12) |
| T-17 | `optimizer/roster.py`, `objective.py` (× SLOT_H), `preflight.py` | R-17, AC-24 | M | developer | done (09/12: thêm day_state tăng dần + nhớ điểm ngày cho AC-35, kết quả giống hệt tính lại) |
| T-18 | `optimizer/greedy.py` (bỏ `presence`), `optimizer/skill.py`, `validation/skills.py` theo slot | R-17, AC-23, AC-24 | L | developer | done (09/12: bỏ `presence`, hòa điểm → ca sớm hơn) |
| T-19 | `validation/rules.py`, `validation/kpi.py`, `output/tables.py`, `output/review.py`, `edit.py`, `update.py`, `backtest/evaluate.py`, `runner.py` | R-17, R-21, AC-26 | L | developer | done (09/12: TC thực tế giờ chia theo tỷ lệ forecast 30 phút) |
| T-20 | Migration 0024 (`0024_cpch_outputs.py` + `db/sql/0024_cpch_outputs.sql`): `demand_method_setting` (seed `cpch`) + view, `engine_run.DemandMethod`, cột ScheduleWeeks / Daily / edit_request, `ScheduleSlotCoverage` + `vw_schedule_slot`, `vw_engine_runs`, `sp_refreshview` | R-01, R-02, R-18, AC-27, AC-28 | M | developer | done (09/12: upgrade 0023 → 0024 trên .126, downgrade / upgrade thử OK; seed `cpch` Id 1 + ghi `tcph` Id 2 (system-p2) sau upgrade) |
| T-21 | `output/db_writer.py`: ghi `ScheduleSlotCoverage`, gộp `ScheduleHourlyCoverage` (Q-15), `SkillGapSlots` quy ra giờ, `DemandMethod` | R-02, R-18, AC-27 | M | developer | done (09/12: CPCH cột để NULL tới P3) |
| T-22 | Toggle phía Python: `settings.demand_method`, `inputs/demand_method.py` (đọc `vw_demand_method_current` cho CLI), `service.execute_run` ghi `engine_run.DemandMethod` (chữ ký không đổi), giá trị lạ → failed, `cpch` khi P3 chưa có → failed "CPCH chưa sẵn sàng"; CLI `--demand-method`, `demand-method --set` | R-01, R-02, AC-01, AC-02, AC-03 | M | developer | done (09/12: không đổi .NET; `dotnet build` OK) |
| T-23 | Tests P2: SPEC §9 viết lại theo slot (AC-09, AC-23–AC-25), `test_demand_method_setting`, `test_demand_method_deterministic` (AC-05), đo thời gian (AC-35) | R-03, R-22, R-25, AC-05, AC-35, AC-37 | M | developer | done (09/12: 200 pass; `test_grid_30min.py` + test_demand viết lại) |
| T-24 | Báo cáo chênh TCPH-30 vs baseline TCPH-60 (`backtest --compare-baseline`), gửi Thanh review roster trước deploy | R-03, R-20, AC-31 | M | developer → Thanh | review (09/12: `reports/compare_tcph30_vs_tcph60_20261026-20261116.xlsx`, chờ Thanh xem roster) |

## P3 – Demand + band CPCH
| ID | Task | Covers | Size | Owner | Status |
|---|---|---|---|---|---|
| T-25 | `config.py` (`cpch_band_pct`, `cpch_base = 8`, `cpch_step = 1.0` (10/12, trước 1,5), `cup_min_bills = 30`); `demand/cpch.py`: ISB NV / store, CPCH target | R-13, AC-18 | S | developer | done (09/12: ISB làm tròn 2 số lẻ, không chart / không NV Regular → 8; test AC-18 + ISB 2019 → 9,78 từ 10/12) |
| T-26 | `inputs/cup_per_tc.py` + `build_slot_demand` CPCH: scale kênh theo quantile, tra cup per TC, cups, labor_hours, người cần | R-05, R-06, R-07, AC-07, AC-08, AC-09, AC-16 | M | developer | done (09/12: `cup_per_tc.annotate_cups` lúc prepare, cổng run nhận cpch) |
| T-27 | Thiếu cup per TC / store không lịch sử theo Q-05 (`CUP_PER_TC_MISSING`, không xếp store-tuần đó) | R-12, AC-16 | S | developer | done (09/12: critical trước `write_run`, không thay lịch đang lưu) |
| T-28 | Band tổng quát (`StoreParams.prod_*`, `daily_demand`, `CPCH_TARGET_INFEASIBLE`, `check_fixed_labor_vs_band`, greedy / objective), TCPH tham khảo, `TCPH_TARGET_MISSING` WARNING ở CPCH | R-14, R-16, AC-19, AC-20, AC-22 | M | developer | done (09/12: optimizer band theo volume / prod_*; TargetHoursMin/Max vẫn là khung giờ TCPH) |
| T-29 | `db_writer` cột CPCH (ScheduleWeeks / Daily / Slot); `edit.py` / `update.py` dùng cách tính + target đã lưu, band CPCH, summary `method`, `cpch*` | R-15, R-21, AC-21, AC-26, AC-32 | M | developer | done (09/12: ghi cột CPCH; sửa ca / cập nhật lịch giữ CpchTarget, StoreIsb, CupPerTcWindowEnd) |
| T-30 | Tests P3: `test_isb_cpch_target`, `test_demand_30min` (CPCH), `test_cpch_band`, parity `cpch_band_pct` vs appsettings | R-22, AC-08, AC-18–AC-20, AC-37 | M | developer | done (09/12: `test_cpch.py` AC-19/20 + parity `Scheduling:CpchBandPct`) |

## P4 – .NET + UI (review: Tiền)
| ID | Task | Covers | Size | Owner | Status |
|---|---|---|---|---|---|
| T-31 | `PermissionCodes`: `DemandMethodManage = "Action.DemandMethod.Manage"`, Catalog "Đổi cách tính nhu cầu", `All`; không vào `SmDefaults` / `AreaDefaults` | R-24, AC-34 | S | developer (review Tiền) | done (09/12: quyền chỉ Administrator qua `All`; SM / AM / OM không nhận mặc định) |
| T-32 | `DemandMethodSettingService` + `SettingsController` `GET/PUT api/v1/settings/demand-method` (Dapper, kiểm tra quyền server, bump `meta_build`, lịch sử) | R-23, R-24, AC-33, AC-34 | M | developer (review Tiền) | done (09/12: GET mọi user đăng nhập, PUT cần quyền, không chạy lại lịch) |
| T-33 | `SchedulingRunService`: đọc toggle 1 dòng, `SetEngineEnvironment` luôn đặt `SCHED_DEMAND_METHOD`; `SchedulingOptions.CpchBandPct` + appsettings | R-01, R-14, R-25, AC-01, AC-02, AC-20, AC-35 | S | developer (review Tiền) | done (09/12: env luôn set; bảng trống → cpch; `CpchBandPct` 0.05) |
| T-34 | `SchedulingReadService` + DTO: cột mới, band CPCH, `vw_schedule_slot`, `DemandMethod` (NULL → TCPH) | R-02, R-16, R-18, AC-04, AC-22 | M | developer (review Tiền) | done (09/12: overview kèm slot 30 phút) |
| T-35 | `ScheduleApprovalService.NeedsApproval` / `CreateAsync` theo cách tính của lịch; trang Phê duyệt hiện CPCH trước / sau | R-15, AC-21 | M | developer (review Tiền) | done (09/12: lịch CPCH duyệt theo band CPCH; lịch TCPH giữ rule cũ) |
| T-36 | Web trang "Cài đặt hệ thống": Segmented "CPCH \| TCPH", modal xác nhận (`App.useApp().modal`), lần đổi cuối + lịch sử; menu chỉ hiện khi có quyền | R-23, R-24, AC-33, AC-34 | M | developer | done (09/12: `/settings`) |
| T-37 | Web trang Lịch làm việc: tag cách tính, card CPCH, CPCH target + ISB, số ly, TCPH tham khảo | R-19, AC-04, AC-29 | M | developer | done (09/12: tag trên tiêu đề, card khi lịch là CPCH) |
| T-38 | Web bảng slot: mặc định theo giờ, "Xem 30 phút" mở rộng, virtual scroll > 100 dòng, đo render ≤ 1 s trên store 24h | R-19, R-25, AC-29, AC-36 | M | developer | done (09/12: nút mở bảng slot, virtual khi > 100 dòng; chưa bấm giờ trên store 24h) |
| T-39 | `RunsPage.tsx` cột "Cách tính"; i18n EN; `npx tsc -b` + `npm run build`; `dotnet build apps/api`; harness gọi thẳng service | R-02, R-19, AC-04, AC-28 | S | developer | done (09/12: cột Cách tính, tsc + npm build sạch; server local khởi động lại, GET `/api/v1/settings/demand-method` trả 401 khi chưa đăng nhập) |

## P5 – Back-test so sánh
| ID | Task | Covers | Size | Owner | Status |
|---|---|---|---|---|---|
| T-40 | `backtest --demand-method tcph,cpch`: cả 2 trên cùng store-tuần, đánh giá theo TC thực tế và ly thực tế (`actual_cups_30min`) theo slot 30 phút; sheet "So sánh cách tính" | R-20, AC-30 | M | developer | todo |
| T-41 | Chạy back-test 11 store pilot × 4 tuần (26/10–23/11/2026), gửi Thanh / Edward | R-20 | S | developer → Thanh | todo |

## P6 – Rollout + tài liệu
| ID | Task | Covers | Size | Owner | Status |
|---|---|---|---|---|---|
| T-42 | Deploy production (P2–P4) và gạt toggle CPCH sau khi chốt Q-07 (tuần đưa lên); theo dõi tuần đầu (thời gian chạy, vi phạm mới) | R-01, R-25 | S | Edward + Tiền | blocked (Q-07) |
| T-43 | Cập nhật `docs/ops/engine-logic.html` (lưới 30 phút, CPCH, toggle), `CLAUDE.md` (head 0024, lệnh, quyền, parity) | R-01, R-14, R-17 | S | developer | todo |
| T-44 | Signoff: gộp delta vào `auto_scheduling/PLH_Auto_Scheduling_SPEC.md` (§0, §1, §2.1, §3, §4.3, §5, §6, §7.1, §8, §9, §11 Q7) với `[DECISION dd-Mmm-yyyy]` | tất cả R | S | analyst | todo |

Status: todo | doing | done | blocked (Q-xx)
