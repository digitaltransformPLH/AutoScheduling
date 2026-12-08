# TC + doanh thu thực tế từ Databricks (`sync-actuals`)

Từ 07/12/2026, TC thực tế theo giờ và doanh thu thực tế theo ngày được **query thẳng Databricks**, không qua file CSV.
Lệnh chạy hằng ngày để DB luôn có dữ liệu tới **D-1** (hôm qua, giờ Việt Nam).
Code: [`auto_scheduling/actuals_sync.py`](auto_scheduling/actuals_sync.py), lệnh CLI `sync-actuals` ([`cli.py`](auto_scheduling/cli.py)),
test: [`tests/test_actuals_sync.py`](tests/test_actuals_sync.py).

## 1. Nguồn dữ liệu

| | |
|---|---|
| Workspace | `https://adb-7405610874696553.13.azuredatabricks.net` |
| SQL warehouse | `9fde52ba8042223e` (biến `DATABRICKS_WAREHOUSE_ID`) |
| View | `udp_sharing_data.wcm_to_plh_fin.plh_bill_detail_vw` (1 dòng = 1 dòng hàng trên bill) |

Hai câu SQL (lọc `calday BETWEEN :d0 AND :d1`, store chỉ là chữ số):

- **TC theo giờ** (`TC_SQL`): `COUNT(DISTINCT transaction_id)` với `TRANSACTION_TYPE = 'Đơn bán hàng'` (bỏ đơn trả hàng),
  mọi kênh (tại quán + app giao hàng), giờ = 2 số đầu của `lpad(CALTIME, 6, '0')`, nhóm theo store × ngày × giờ.
- **Doanh thu theo ngày** (`SALES_SQL`): `bills` = bill bán khác nhau; `net_sales` = `SUM(net_sale_amount)` (sau giảm giá,
  **gồm VAT**, đơn trả hàng tự âm); `net_sales_excl_vat` = `SUM(net_sale_amount_excl_vat)`; nhóm theo store × ngày.

Quy tắc giống hệt cách lấy CSV trước đây, nên số cũ và số mới so được với nhau.

## 2. Cách gọi Databricks

- Thư viện `databricks-sdk` (khai báo trong `pyproject.toml`), API **Statement Execution** của SQL warehouse:
  `execute_statement(warehouse_id, statement, parameters=[d0, d1], disposition=INLINE, format=JSON_ARRAY, wait_timeout=50s)`.
  Câu chạy lâu hơn 50 giây thì hỏi lại trạng thái mỗi 3 giây (tối đa 10 phút, quá thì hủy); kết quả nhiều phần (chunk) được đọc hết.
- Chỉ **đọc** Databricks, không ghi gì lên đó.

### Xác thực (không lưu token trong repo)

`WorkspaceClient` của SDK tìm thông tin đăng nhập theo thứ tự:

1. `SCHED_DATABRICKS_PROFILE` (trong `.env` hoặc biến môi trường) = tên profile trong `~/.databrickscfg`, nếu có đặt.
2. Nếu không: chuỗi mặc định của SDK, gồm `DATABRICKS_HOST` + `DATABRICKS_TOKEN`, hoặc `DATABRICKS_CONFIG_PROFILE`.

Trên máy Thanh hiện tại: biến môi trường User `DATABRICKS_CONFIG_PROFILE = databricks-cong-ty`, token nằm ở
`C:\Users\thanhlh\.databrickscfg`, mục `[databricks-cong-ty]`, dòng `token = …` (Personal Access Token).
Warehouse: `SCHED_DATABRICKS_WAREHOUSE_ID`, nếu không có thì `DATABRICKS_WAREHOUSE_ID`, nếu vẫn không có thì warehouse đầu tiên.

`DATABRICKS_MCP_TOKEN` là token riêng của Databricks MCP trong Claude, **không** được `sync-actuals` dùng.

> Token gắn với **một người**: khi người đó rời workspace, job dừng (07/12 token của tài khoản `vinhhs` bị từ chối).
> Server chạy lâu dài nên dùng token của service principal.

## 3. Lưu vào đâu

Database SQL Server `AutoScheduling` (chuỗi kết nối `SCHED_SQL_CONN` trong `.env`), schema `sched`:

| Bảng (migration) | Khóa | Cột | View cho .NET |
|---|---|---|---|
| `sched.actual_tc_hourly` (0008) | StoreCode, BusinessDate, Hour | Tc (số bill), FileName, LoadedAt, LoadedBy | `sched.vw_actual_tc_hourly` |
| `sched.actual_sales_daily` (0016) | StoreCode, BusinessDate | Bills, NetSales (gồm VAT), NetSalesExclVat, FileName, LoadedAt, LoadedBy | `sched.vw_actual_sales_daily` |

- Ghi kiểu **thay theo store-ngày**: mỗi store-ngày có trong kết quả thì xóa dòng cũ rồi ghi dòng mới, nên chạy lại bao nhiêu lần
  cũng không bị trùng. Ngày không có bill (store đóng cửa) thì không ghi gì.
- `FileName = 'databricks:plh_bill_detail_vw'` (dòng nạp từ CSV cũ còn tên file CSV), `LoadedAt` = giờ VN, `LoadedBy` = `--user`.
- Mỗi lần ghi tăng `sched.meta_build` (`actual_tc … rows`, `actual_sales … rows`) để web tự tải lại dữ liệu.
- Chỉ giữ store đang hoạt động trong `sched.vw_engine_store` (bill của store khác bị bỏ qua).

## 4. Khi nào lấy, lấy những ngày nào

- **Ngày cuối** = hôm qua (D-1, giờ VN). Hôm nay **không bao giờ** được lấy (ngày chưa hết).
- **Ngày đầu** = ngày đã nạp gần nhất (lấy giá trị nhỏ hơn giữa 2 bảng) **lùi 3 ngày** (`--overlap`), để lấy lại bill về trễ.
  DB chưa có gì thì bắt đầu 01/10/2026.
- **Store**: mọi store đang hoạt động (282 store lúc 07/12), hoặc `--stores 2184,2030`.
- **Kết quả**: in số dòng và danh sách store chưa có bill ngày D-1 (đóng cửa hoặc dữ liệu về trễ).
  Exit code: `0` xong; `2` chưa store nào có D-1 (Databricks chưa có dữ liệu, lần chạy sau thử lại); `3` lỗi Databricks (token, quyền, warehouse).

### Lịch chạy hằng ngày

`scripts\register-actuals-sync.ps1` đăng ký task Windows **"PLH AutoScheduling - sync actuals"**: chạy 07:00 và 12:00 mỗi ngày
(lần 12:00 bù khi sáng Databricks chưa có D-1), máy tắt thì chạy bù khi bật. Log: `auto_scheduling\reports\sync\sync-actuals.log`
(không commit). Task chạy bằng tài khoản Windows đã đăng ký, nên dùng đúng biến môi trường / `.databrickscfg` của tài khoản đó.
Gỡ: `register-actuals-sync.ps1 -Remove`. App chạy trên server IIS thì đăng ký task trên server, với token của server.

## 5. App dùng dữ liệu này ở đâu

| Bảng | Dùng ở |
|---|---|
| `actual_tc_hourly` | **Lịch làm việc**: TC thực tế từng ngày ở đầu cột (so với dự báo), bảng TCPH theo giờ, cửa sổ Forecast (`SchedulingReadService` board) |
| | **Báo cáo** xu hướng chung + bảng tuần: TC thực tế tuần, TCPH thực tế; tuần chưa đủ 7 ngày đánh dấu `*` |
| | **Báo cáo khu vực**: TC thực tế theo store / tuần |
| | Chi phí nhân sự thực tế (COL theo chấm công, view migration 0013 / 0014): `ActualTc` theo ngày và doanh thu ước tính = TC thực tế × giá trị bill (`AvgTicket`) |
| | Back-test (kịch bản C engine + TC thực tế, đánh giá forecast): `backtest/runner.py`, `fetch_actual_tc` |
| `actual_sales_daily` | **Báo cáo** xu hướng chung: chart doanh thu theo tuần (dùng số thực tế khi tuần đủ 7 ngày) |

Engine **không** dùng số thực tế để xếp lịch (xếp theo forecast); số thực tế chỉ để so sánh, báo cáo và back-test.

## 6. Lệnh

```powershell
cd auto_scheduling
..\.venv\Scripts\python -m auto_scheduling sync-actuals                       # mọi store, tới D-1
..\.venv\Scripts\python -m auto_scheduling sync-actuals --dry-run --stores 2184
..\.venv\Scripts\python -m auto_scheduling sync-actuals --from 2026-10-01 --to 2026-12-06 --stores 2184,2030   # nạp lại 1 khoảng
powershell -ExecutionPolicy Bypass -File ..\scripts\register-actuals-sync.ps1  # đăng ký chạy hằng ngày
```

Dự phòng khi không vào được Databricks: `load-sales --file …` (CSV doanh thu) và `load-actuals --tc …` (file TC theo giờ).
