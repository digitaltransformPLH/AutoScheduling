# Pilot plan — Auto Scheduling, 7 cửa hàng

> Bản nháp 18/12/2026. Còn mở: danh sách 7 store, tuần lịch đầu tiên (T0). Các mốc dưới đây tính theo T0.

## 1. Mục tiêu

SM dùng Auto Scheduling để xếp lịch tuần thay cho xếp tay, và chứng minh được 3 điều:

| # | Câu hỏi | Chỉ số | Ngưỡng đề xuất (cần chốt) |
|---|---|---|---|
| 1 | Forecast có đủ tốt để xếp lịch? | Lệch TC / số ly dự báo vs thực tế theo ngày (bias, MAPE) | Bias tuần trong ±10%, MAPE ngày ≤ 15% |
| 2 | Lịch có đúng giờ công? | CPCH lịch / thực tế, giờ công vs target (ly ÷ 10 .. ly ÷ 8), thiếu / dư người-giờ | CPCH tuần trong 8–10 |
| 3 | Có tiết kiệm chi phí? | COL % = chi phí nhân sự ÷ doanh thu chưa VAT | ≤ 12% và không cao hơn chính store đó cùng kỳ (baseline 3 kỳ lương) |
| 4 | SM có chấp nhận lịch? | % ca SM sửa, lý do sửa | ≤ 20% ca bị sửa từ tuần thứ 3, không còn lý do "engine sai luật" |
| 5 | SM có dùng đúng hạn? | Store-tuần có lịch trước hạn, File 2 đã tải | 100% |

**COL % toàn PL T1–T11/2026** (SAP 641170* ÷ doanh thu SAP, bảng `sched.sap_labor_cost_monthly`, nạp 18/12):

| | Toàn bộ cost center | Chỉ store có doanh thu |
|---|---|---|
| T1–T11/2026 | **11,35%** | **10,91%** (doanh thu 2.128 tỷ) |
| Thấp nhất | T3: 9,5% | T3: 9,2% |
| Cao nhất | T2: 14,1% (Tết / T13) | T2: 13,6% |

Theo tháng (chỉ store): T1 10,9 · T2 13,6 · T3 9,2 · T4 12,2 · T5 9,7 · T6 10,1 · T7 11,2 · T8 10,6 · T9 11,7 · T10 9,3 · T11 12,0.
Mức 12% đang dùng làm ước tính cao hơn bình quân thực tế ~1 điểm %. Cần FIN xác nhận: (a) tính theo cột nào (toàn bộ hay chỉ store),
(b) T11 đã khóa sổ chưa (còn trích trước / đảo thì chạy lại `sync-sap-cost`). Đề xuất chấm pilot theo **COL của chính store cùng kỳ năm trước + bình quân T1–T11**, 12% chỉ là trần.

## 2. Phạm vi và lịch

- 7 store: _[chờ Thanh gửi]_. Nên chọn đủ loại: 1 store 24h, 1 store nhiều delivery, 1 store mới / ít nhân viên, 1 store có SM ít dùng máy tính.
- 4 tuần lịch: T0 → T0 + 3. Lưu ý giai đoạn Giáng sinh / Tết Dương lịch: forecast dễ lệch, phải tách ngày đặc biệt khi đọc kết quả.

| Khi nào | Việc | Ai |
|---|---|---|
| T0 − 10 ngày | Chốt 7 store, tạo tài khoản SM, gán store | Thanh, OM |
| T0 − 7 | Bản hướng dẫn SM (pptx) + buổi training 1h (online) | Thanh |
| T0 − 7 → T0 − 3 | SM import Nhân viên + kỹ năng, Lịch bận, kiểm tra Cấu hình cửa hàng | SM, AM kèm |
| T0 − 3 (thứ Sáu) | SM bấm Tạo lịch tuần T0, sửa ca (chọn lý do), lưu, tải File 2 | SM |
| Mỗi thứ Hai | Họp 30 phút xem tab "Pilot" (tuần trước) | Thanh, AM, OM |
| T0 + 4 tuần | Tổng kết, đề xuất go-live / sửa tiếp | Thanh → anh Trung, Michael |

Lịch hằng tuần của SM:
- Thứ Hai–Thứ Tư: nhận / nhập lịch bận tuần sau, điều động đi hỗ trợ.
- Thứ Năm: kiểm tra danh sách nhân viên, hoạt động ngoài quầy.
- Thứ Sáu: Tạo lịch tuần sau → xem → sửa ca (bắt buộc chọn lý do) → Lưu → Download lịch làm việc (File 2).
- Trong tuần: có banner "Lịch cũ" thì bấm Cập nhật lịch.

## 3. Hạng mục 1 — Hướng dẫn sử dụng cho SM (pptx)

- Đối tượng: SM ít dùng máy tính. Mỗi slide 1 thao tác, ảnh chụp màn hình thật có khoanh đỏ + số thứ tự bước, chữ to, không thuật ngữ (giải thích CPCH / TC 1 lần ở slide thuật ngữ).
- Template: `personal-os/brand/templates/template.pptx`.
- Chụp bằng Playwright trên localhost (web :5173), tài khoản SM test gán 1 store pilot, tiếng Việt, 1440×900.
- Nội dung (dự kiến ~30 slide):
  1. Đăng nhập, đổi mật khẩu, chuyển VI | EN
  2. Bản đồ menu: mỗi trang dùng khi nào
  3. Nhân viên + kỹ năng: tải file mẫu, điền, import, sửa 1 người, chuyển Inactive (không xóa)
  4. Lịch bận: nhập tay, import Excel, "để trống = rảnh"
  5. Đi hỗ trợ: tạo điều động, chờ store nhận duyệt; trang Phê duyệt
  6. Hoạt động ngoài quầy (training / họp)
  7. Lịch làm việc: Tạo lịch, đọc card (dự báo, giờ công, CPCH), đọc bảng ca, quầy, OFF và lý do
  8. Sửa ca: kéo thả / chọn giờ → Lưu tạm → Xác nhận (xem vi phạm) → chọn lý do → Lưu xuống hệ thống; khi nào cần AM duyệt
  9. Cập nhật lịch khi có banner "Lịch cũ"
  10. Download lịch làm việc (File 2) để upload chấm công
  11. Báo cáo: Weekly / Month to Week / Year to Week, nhãn BHXH
  12. Checklist tuần của SM (1 trang in được), lỗi thường gặp, liên hệ hỗ trợ

## 4. Hạng mục 2 — Báo cáo theo dõi pilot (trang Admin trên platform)

Trang **"Báo cáo pilot"** (menu Quản trị hệ thống, `/pilot`), **chỉ Administrator**; chọn nhóm store pilot (nhớ trên trình duyệt) + khoảng tuần.
Đã làm 18/12. Chưa có: thiếu / dư người-giờ theo slot 30 phút trên ly thực tế, "File 2 đã tải" (chưa ghi log lượt tải).

### 4.1 Chỉ số (store × tuần, xổ ra từng ngày)

| Nhóm | Chỉ số | Nguồn |
|---|---|---|
| Forecast | TC dự báo vs thực tế, % lệch, MAPE ngày | `forecast_tc_30min` (bản engine đã dùng) vs `actual_tc_hourly` |
| | Số ly dự báo vs thực tế | dự báo × cup per TC vs `actual_sales_daily.Cups` |
| | Sales dự báo vs thực tế (chưa VAT) | TC × AvgTicket vs `NetSalesExclVat` |
| Giờ công | Giờ lịch engine (bản gốc), giờ lịch sau sửa, giờ chấm công | `ScheduleRoster` + snapshot lúc tạo, `actual_attendance` |
| | Giờ target = ly thực tế ÷ 10 .. ÷ 8; CPCH lịch / thực tế | |
| | Thiếu / dư người-giờ theo slot 30 phút trên ly thực tế | như backtest compare3 |
| Chi phí | COL % lịch và thực tế; so 12%, so COL store cùng kỳ (SAP) | `labor_cost_rate`, `sap_labor_cost_monthly` |
| Sửa ca | % ca bị sửa = ca có ≥ 1 lần sửa tay ÷ tổng ca Làm của lịch engine; giờ công tăng / giảm do sửa | `schedule_edit_log` |
| | Phân bổ lý do sửa (số ca, giờ), sửa trước / sau ngày làm bao lâu | cột lý do mới |
| Tuân thủ | Tạo lịch đúng hạn, File 2 đã tải, số lần Cập nhật lịch, yêu cầu chờ duyệt | `ScheduleWeeks`, log |

Quy ước: % sửa tính riêng 2 loại — **sửa tay của SM** (Action set / off) và **Cập nhật lịch** (Action update, do lịch bận / phép đổi) — vì chỉ loại 1 nói lên chất lượng engine.
Hiện tại (18/12) log có 2 dòng set, 133 dòng update.

### 4.2 Lý do sửa ca (bắt buộc, mỗi ca sửa)

Dropdown khi sửa từng ca (+ ghi chú tùy chọn), 7 lý do (chốt 18/12); đổi / chuyển ca bằng kéo thả = 1 lý do cho cả cặp. Đã làm 18/12 (migration 0037):

| Mã | Lý do | Ý nghĩa cho cải tiến |
|---|---|---|
| PEAK_SHORT | Thiếu nhân viên giờ cao điểm | forecast / CPCH thấp |
| LOW_OVER | Dư nhân viên, cắt giờ | forecast / CPCH cao |
| EMP_UNAVAILABLE | Nhân viên bận / nghỉ đột xuất (ốm, việc riêng) | lịch bận chưa cập nhật |
| EMP_SWAP | Nhân viên xin đổi ca / đổi với người khác | nguyện vọng NV |
| SKILL | Kỹ năng (Proficiency): cần người level cao ở quầy, kèm người mới | skill chart / quầy |
| MOD | Thiếu / thừa quản lý (MOD) | rule MOD |
| PROMO_EVENT | Khuyến mãi, sự kiện, đơn lớn không có trong dự báo | event / promo |

Kỹ thuật: bảng `sched.edit_reason` + cột `ReasonCode` ở `sched.schedule_edit_log` (ghi chú dùng cột `Note` sẵn có; yêu cầu chờ AM duyệt mang lý do trong EditsJson); API chặn lưu khi thiếu lý do; web hỏi ở popup Chỉnh ca và từng dòng ở "Xác nhận".
Cần snapshot lịch engine gốc (trước sửa) để so — đã có ở log (OldValue lần sửa đầu); kiểm tra lại khi làm.

## 5. Hạng mục 3 — Job tự động cập nhật dữ liệu

Hiện các job chạy bằng Windows Task Scheduler **trên máy Thanh** (`scripts/register-actuals-sync.ps1`). Tình trạng 18/12:

### Đã có job

| Job | Lịch | Ghi vào | Lần chạy cuối |
|---|---|---|---|
| `sync-actuals` (TC, sales, ly, food thực tế từ Databricks) | Hằng ngày 08:30 | `actual_tc_hourly`, `actual_sales_daily` | 18/12 08:30 OK |
| `weather` | Thứ Hai 08:00 | thời tiết | 18/12 OK |
| `sync-cup-per-tc` | Thứ Hai 09:00 | `cup_per_tc` | 18/12 OK |
| `sync-sap-cost` (SAP 641170* + doanh thu) | Ngày 10 hằng tháng 09:30 | `sap_labor_cost_monthly` | 18/12 OK (chạy tay) |
| `sync-attendance --load` (chấm công HR qua OneDrive) | Ngày 10 hằng tháng 09:00 | `actual_attendance` | **Chưa chạy lần nào** — cần kiểm tra |

### Ngoài repo (team khác chạy, cần xác nhận lịch)

| Dữ liệu | Ai | Ghi chú |
|---|---|---|
| Forecast TC 30 phút `dbo.forecast_tc_30min` | Giang | bản mới nhất tạo 18/12 (W53, M9_v1); cần chốt giờ cố định mỗi tuần trước thứ Sáu SM tạo lịch |
| Store / phân cấp OM-AM (`dim_store_detail`, `Persons`) | .NET / platform | tài khoản AM / OM tự tạo lúc API khởi động |
| Mã ca chấm công `dim_shift_code` | platform | |

### Chưa có job (đề xuất)

| Ưu tiên | Job | Lịch đề xuất | Vì sao |
|---|---|---|---|
| P1 | `sync-attendance` cho pilot | **hằng tuần** (thứ Hai) thay vì tháng | báo cáo pilot cần giờ chấm công tuần trước; phụ thuộc HR cập nhật file trên SharePoint |
| P1 | Cảnh báo job lỗi (đọc log, exit ≠ 0 → mail / Teams) | sau mỗi job | hiện chỉ ghi log, lỗi không ai biết |
| P1 | Kiểm tra forecast tuần sau đã có (W+1, W+2) | thứ Năm 08:00 | SM tạo lịch thứ Sáu, thiếu forecast là không tạo được |
| P1 | Chuyển các job từ máy Thanh lên server | 1 lần | máy tắt / đi phép là dừng sync |
| P2 | `sync-promotions` (SAGE) | thứ Hai | đang chạy tay, lần cuối 10/12 |
| P2 | `labor-rates` (đơn giá giờ) | ngày 11 hằng tháng, sau SAP + chấm công | đang chạy tay, lần cuối 07/12 |
| P2 | Nhắc SM tạo lịch / lịch cũ (in-app + mail) | thứ Năm, thứ Sáu | hiện chỉ badge trong app |
| P3 | Tạo lịch nháp tự động cho store pilot | thứ Sáu 06:00 | cần chốt: SM tự bấm hay hệ thống tạo sẵn |
| P3 | Snapshot KPI pilot hằng tuần (đóng băng số tuần đã qua) | thứ Hai sau sync | để số họp thứ Hai không đổi khi dữ liệu nạp lại |

## 6. Rủi ro

- Pilot trùng Giáng sinh / Tết Dương lịch: forecast lệch, cần tách ngày đặc biệt khi chấm.
- Chấm công HR chỉ có theo tháng → giờ công thực tế của tuần đầu chưa có khi họp; tạm dùng giờ lịch.
- Job chạy trên máy cá nhân.
- SM ít dùng máy: cần AM kèm tuần đầu, hướng dẫn in được.

## 7. Còn mở

1. Danh sách 7 store + T0.
2. FIN xác nhận COL % T1–T11 (cột nào, T11 đã khóa chưa); ngưỡng chấm (12% hay COL cùng kỳ).
3. Ngưỡng thành công (bảng mục 1) — chốt với anh Trung / Michael.
4. HR: file chấm công cập nhật hằng tuần được không.
5. Giang: giờ cố định đẩy forecast mỗi tuần.
6. Tạo lịch: SM tự bấm hay hệ thống tạo nháp sẵn.
