# 002 — Nhân viên đi training / công tác / họp (có công, không đứng quầy)

Trạng thái: **bản thiết kế để duyệt** (11/12/2026), chưa code. Alembic head hiện tại 0031 → migration mới dự kiến 0032–0033.

## 1. Bài toán

Một số ngày nhân viên vẫn **được tính công ở store** nhưng **không đứng quầy**: đi training, đi công tác, đi họp.
Hiện hệ thống chỉ có 3 trường hợp gần giống:

| Hiện có | Có công ở store? | Có tính vào số người đứng quầy? | Có ghi chú / loại hiển thị? |
|---|---|---|---|
| Lịch bận (bận cả ngày / khung giờ) | không | không | không |
| Nghỉ phép (AL, `IsPaidLeave`) | có (8h, `al_paid_hours`) | không | chỉ hiện "Nghỉ phép" |
| Đi hỗ trợ (secondment) | tính cho **store nhận** | không (store gốc) | "Hỗ trợ store X" |

Thiếu: **loại hoạt động**, **ghi chú** (training gì, họp gì, đi đâu), **khung giờ** (nửa ngày), và **thể hiện trên lịch**.

## 2. Khái niệm: "Hoạt động ngoài quầy" (off-floor activity)

Loại cố định (danh mục, thêm được sau): `TRAINING` (Đi training), `BUSINESS_TRIP` (Công tác), `MEETING` (Họp).
Mỗi bản ghi = 1 nhân viên × 1 ngày × (cả ngày hoặc khung giờ) × loại × ghi chú.

Quy tắc nghiệp vụ (cần duyệt, mục 8):

1. **Giờ công trả lương**: tính cho store (như AL): vào giờ công / chi phí / "Giờ công theo tháng" / File 2.
2. **Không tính người đứng quầy**: không vào `ScheduledStaff`, không giảm "thiếu người", không vào WH của CPCH (CPCH = ly ÷ giờ đứng quầy).
3. **Cả ngày**: ngày đó không xếp ca (giống AL). Giờ trả = giờ khai báo (mặc định 8h FT, độ dài khung với PT).
4. **Theo khung giờ** (vd họp 14:00–16:00): khung giờ là giờ bận; NV vẫn được xếp ca ở phần còn lại nếu vừa mã ca; giờ hoạt động tính thêm vào giờ trả lương.
5. Không trùng ngày với đi hỗ trợ / nghỉ phép của cùng NV (chặn khi nhập).

## 3. Dữ liệu (Alembic, không đụng EF)

Bảng mới `sched.employee_activity`:

| Cột | Ghi chú |
|---|---|
| Id (identity), StoreCode, EmployeeId | store ghi giờ công |
| WorkDate, StartTime NULL, EndTime NULL | NULL = cả ngày |
| ActivityType | `TRAINING` / `BUSINESS_TRIP` / `MEETING` |
| PaidHours | giờ tính công (mặc định 8 cả ngày; = độ dài khung nếu theo giờ) |
| Note NVARCHAR(500) | "Training Barista L2 tại store 2030", "Họp OM khu vực"… |
| CreatedBy/At, UpdatedBy/At | |

View `sched.vw_engine_activity` (engine đọc) + `sched.vw_activity` (.NET đọc, kèm tên NV).
Không dùng `employee_availability_slot` vì bảng này do EF sở hữu và không có cột loại / ghi chú.

## 4. Engine

- `sql_source.load_sql_inputs`: đọc `vw_engine_activity` → `swi.activities`.
- `Roster`: ngày cả ngày = `unavailable_all_day` (như AL); khung giờ = busy block. Lưu `r.activity[eid][d] = (type, start, end, hours, note)`.
- `db_writer`: dòng `ScheduleRoster` mới với `DayType` = `Đi training` / `Công tác` / `Họp` (hoặc 1 giá trị `Hoạt động` + cột `ActivityType`; xem mục 8-Q6), `StartTime/EndTime` = khung, `Hours` = PaidHours, `Note` = ghi chú.
- Coverage / CPCH / KPI: bỏ qua dòng hoạt động (giống `is_paid_leave`); `LaborHours` (giờ trả lương) và chi phí ước tính cộng thêm PaidHours.
- Stale: `vw_schedule_stale` / `_detail` thêm lý do "Thêm / đổi hoạt động ngoài quầy"; nút **Cập nhật lịch** xếp lại đúng ngày bị ảnh hưởng (cơ chế `update.update_schedule` có sẵn).
- Sửa ca tay: ô hoạt động không sửa ở lịch (sửa ở nơi nhập hoạt động) để tránh lệch nguồn.

## 5. .NET API (Dapper)

`GET/POST/PUT/DELETE api/v1/sched/activities` (lọc store + tuần), quyền `Employee.Manage` + store của user (như Đi hỗ trợ).
Không cần duyệt (khác secondment vì không liên quan store khác) — xem Q4.
Import Excel: thêm sheet "Hoạt động" vào template Lịch bận (cột: Mã NV, Ngày, Loại, Từ giờ, Đến giờ, Ghi chú).

## 6. UI

- **Nhập**: trang "Lịch bận" (Employee availability) thêm nút "Thêm hoạt động" hoặc tab "Hoạt động" cạnh "Đi hỗ trợ" ở trang Nhân viên; form: nhân viên, ngày (nhiều ngày), loại, cả ngày / khung giờ, ghi chú. Danh sách + sửa / xóa.
- **Lịch làm việc (roster grid)**: ô hiện chip màu theo loại (Training xanh dương, Công tác cam, Họp tím) + biểu tượng, ghi chú trong tooltip, vài ký tự đầu ghi chú trên ô khi đủ chỗ. Chú giải ở thanh legend.
- **Timeline ngày / bảng theo giờ**: không tính vào Xếp/Cần; thêm 1 dòng nhỏ "Ngoài quầy: n người" tại các giờ có hoạt động (để SM thấy vì sao quầy vắng).
- **EmployeeDrawer**: liệt kê hoạt động trong tuần kèm ghi chú.
- **Download File 2**: xuất mã chấm công tương ứng (cần mã từ HR, Q5).
- Đa ngôn ngữ: nhãn VI + EN trong `i18n/en`.

## 7. Phân kỳ

| Pha | Nội dung | Ước lượng |
|---|---|---|
| P1 | Migration 0032 (bảng + view) + engine đọc / xếp / ghi roster + test | 1 ngày |
| P2 | .NET API + form nhập + danh sách | 1 ngày |
| P3 | Hiển thị lịch (chip, legend, tooltip, timeline, drawer) + stale / Cập nhật lịch | 1 ngày |
| P4 | Import Excel + File 2 + báo cáo giờ công | 0,5–1 ngày |

## 8. Đã chốt (11/12/2026, Thanh)

- Q1: **không đứng quầy** cho cả 3 loại (không giảm thiếu người). Q2: không vào WH của CPCH (suy ra từ Q1).
- Q3: hỗ trợ **cả ngày + khung giờ** ngay từ đầu.
- Q4: **SM nhập, không duyệt** (AM / OM xem).

## 9. Còn mở


1. **Đứng quầy**: hiểu đúng là "tính công nhưng *không* đứng quầy" (không giảm thiếu người)? Hay có loại vẫn đứng quầy (vd họp ngay tại store)?
2. **WH của CPCH**: giờ hoạt động có vào mẫu số CPCH không? Đề xuất **không** (CPCH đo năng suất người đứng quầy); chỉ vào giờ trả lương / chi phí.
3. **Khung giờ**: cần nửa ngày (họp 2h) hay chỉ cả ngày là đủ ở giai đoạn đầu?
4. **Ai nhập và có cần duyệt**: SM của store nhập, AM/OM xem; không duyệt?
5. **Mã chấm công** cho 3 loại trên File 2 / `dim_shift_code`: HR đã có mã chưa?
6. **DayType**: 3 giá trị riêng (`Đi training`…) hay 1 giá trị `Hoạt động` + cột `ActivityType`? (đề xuất cột riêng, dễ thêm loại sau)
