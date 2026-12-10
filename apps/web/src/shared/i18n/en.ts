// English texts, keyed by the Vietnamese text used in the code (see I18nContext). One module per area so several
// people / sessions can add entries without touching the same file.
import { ADMIN } from './en/admin'
import { EDIT } from './en/edit'
import { REPORTS } from './en/reports'
import { ROSTER } from './en/roster'

const SHELL: Record<string, string> = {
  'Ngôn ngữ': 'Language',
  'Xếp lịch': 'Scheduling',
  'Lịch làm việc': 'Work schedule',
  'Dữ liệu đầu vào': 'Input data',
  'Nhân viên': 'Employees',
  'Kỹ năng nhân viên': 'Employee skills',
  'Lịch bận nhân viên': 'Employee availability',
  'Cấu hình cửa hàng': 'Store settings',
  'Báo cáo': 'Reports',
  'Báo cáo khu vực': 'Area report',
  'Tổ chức': 'Organization',
  'Cửa hàng': 'Stores',
  'Phân cấp AM → OM': 'AM → OM hierarchy',
  'Quản trị hệ thống': 'Administration',
  'Người dùng': 'Users',
  'Vai trò & quyền': 'Roles & permissions',
  'Lịch sử xếp lịch': 'Scheduling history',
  'Cài đặt hệ thống': 'System settings',
  'Cách tính nhu cầu': 'Demand method',
  'CPCH xếp theo số ly. TCPH xếp theo số bill. Chỉ lần Tạo lịch tiếp theo dùng giá trị này.':
    'CPCH schedules by cups. TCPH schedules by bills. Only the next Create schedule uses this value.',
  'Đổi cách tính nhu cầu': 'Change the demand method',
  'Áp dụng cho các lần Tạo lịch tiếp theo; lịch đã lưu giữ cách tính cũ':
    'Applies to the next Create schedule runs; saved schedules keep their method',
  'Đồng ý': 'Confirm',
  'Huỷ': 'Cancel',
  'Đã đổi cách tính nhu cầu': 'Demand method updated',
  'Đổi lần cuối: {who} lúc {when}': 'Last change: {who} at {when}',
  'Lúc': 'When',
  'Cách tính': 'Method',
  'Người đổi': 'Changed by',
  'Ghi chú': 'Note',
  'Đăng xuất': 'Sign out',
  'Đăng nhập': 'Sign in',
  'Đang đăng nhập...': 'Signing in...',
  'Đăng nhập thất bại': 'Sign-in failed',
  'Mật khẩu': 'Password',
  'Phúc Long — Quản trị hệ thống': 'Phúc Long — Administration',
}

export const EN: Record<string, string> = { ...SHELL, ...ROSTER, ...EDIT, ...REPORTS, ...ADMIN }
