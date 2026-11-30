# Back-test lịch tự động — hướng dẫn

Mục tiêu: chứng minh lịch engine tốt hơn (hoặc ít nhất bằng) lịch SM tự xếp, chấm trên **cùng nhu cầu thật** (TC thực tế).

## Bốn phương án

| | Phương án | Nguồn |
|---|---|---|
| A | Lịch SM xếp | File 2 "Upload Phân Công" SM đã upload |
| A2 | Chấm công thực tế | giờ vào / giờ ra |
| B | Engine + forecast | engine chạy với forecast có trước tuần đó (đúng như pilot) |
| C | Engine + TC thực tế | mức trần: B thua C nhiều nghĩa là sai số đến từ forecast |

Mỗi lịch được chấm bằng một hàm duy nhất (`backtest/evaluate.py`): người cần mỗi giờ = TC / TCPH target (làm tròn 0.5 lên,
tối thiểu 2), TCPH = TC / giờ công (Regular + Training), khoảng target = target × [0.95, 1.05].

## Dữ liệu cần

1. **TC thực tế theo giờ** — cột `Mã CH`, `Ngày`, `Giờ`, `TC` (xlsx/csv, nhiều dòng cùng giờ được cộng). File mẫu có sẵn forecast để đối chiếu:
   `python -m auto_scheduling backtest-template --stores 2184,2189,2030 --weeks 2026-10-26:2026-11-23 --out tc_template.xlsx`
2. **File 2 của SM** — đúng file đã upload lên HR (mã ca không có giờ thì lấy giờ từ `dbo.dim_shift_code`).
3. **Chấm công** (không bắt buộc) — cột `Mã NV`, `Ngày`, `Giờ vào`, `Giờ ra` (+ `Mã CH` hoặc `--store`).
4. **Lịch bận đúng tuần** (nên có) — nhập như lịch bận bình thường; nếu thiếu, lịch bận tuần `SCHED_DEFAULT_AVAILABILITY_WEEK`
   được dùng lại theo thứ và **không chấm vi phạm "Trùng lịch bận"**.

## Lệnh (từ thư mục `auto_scheduling`)

```powershell
# kiểm tra file trước (không ghi DB)
..\.venv\Scripts\python -m auto_scheduling load-actuals --tc tc_thuc_te.xlsx --file2 "file2\*.xlsx" --attendance cham_cong.xlsx --dry-run
# nạp vào sched.actual_tc_hourly / sched.actual_roster (nạp lại = thay dữ liệu cùng store-ngày)
..\.venv\Scripts\python -m auto_scheduling load-actuals --tc tc_thuc_te.xlsx --file2 "file2\*.xlsx" --attendance cham_cong.xlsx --user email@phuclong
# chạy back-test -> reports\backtest_*.xlsx (engine chạy trong bộ nhớ, không thay lịch trong DB)
..\.venv\Scripts\python -m auto_scheduling backtest --stores 2184,2189,2030 --weeks 2026-10-26:2026-11-23
# chạy thử thẳng từ file, không nạp DB
..\.venv\Scripts\python -m auto_scheduling backtest --stores 2184 --weeks 2026-11-16 --tc-file tc.xlsx --file2-file f2.xlsx
```

## Báo cáo Excel

- **Kết luận** — tổng các store-tuần có cả A và B (giờ công, TCPH, % đủ người, thiếu/dư giờ-người, giờ không quản lý,
  vi phạm) + từng store-tuần theo 5 tiêu chí: giờ công B ≤ A, % đủ người B ≥ A, giờ không quản lý B ≤ A,
  ngày TCPH trong khoảng B ≥ A, B không vi phạm. **Chốt tiêu chí với Thịnh / OPS trước khi chạy.**
- **Tổng hợp**, **Theo ngày**, **Giờ thiếu người**, **Vi phạm**, **Forecast** (lệch tuần %, WAPE theo giờ), **Dữ liệu thiếu**, **Phương pháp**.

## Lưu ý khi đọc kết quả

- Proficiency dùng bảng hiện tại, không phải tại tuần đó.
- Nhân viên trong File 2 / chấm công không có trong danh sách nhân viên được tính là PT/FT theo độ dài ca (ghi ở cột Ghi chú).
- Chấm công có dung sai 15 phút cho độ dài ca PT và giờ mở/đóng cửa.
