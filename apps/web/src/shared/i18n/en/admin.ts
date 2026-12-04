// English texts of the Roles page (key = Vietnamese text in the code / permission and role names from the API).
export const ADMIN: Record<string, string> = {
  'Phân quyền': 'Permissions',
  'Nhân bản': 'Duplicate',
  '+ Tạo role': '+ New role',
  'Tên role mới?': 'New role name?',
  'Chọn role': 'Select a role',
  'Hệ thống': 'System',
  'Lưu quyền': 'Save permissions',
  'Xóa role': 'Delete role',
  'Xóa role "{name}"?': 'Delete role "{name}"?',
  'Đã lưu quyền.': 'Permissions saved.',
  'Đã xóa role.': 'Role deleted.',
  'Lỗi': 'Error',
  'Chọn tất cả': 'Select all',
  'Bỏ chọn tất cả': 'Clear all',
  'Khác': 'Other',

  // change password (header)
  'Đổi mật khẩu': 'Change password',
  'Mật khẩu hiện tại': 'Current password',
  'Mật khẩu mới': 'New password',
  'Nhập lại mật khẩu mới': 'Repeat the new password',
  'Ít nhất 8 ký tự, gồm cả chữ và số.': 'At least 8 characters, letters and digits.',
  'Mật khẩu nhập lại không khớp.': 'The two passwords do not match.',
  'Đã đổi mật khẩu.': 'Password changed.',
  'Nhập mật khẩu hiện tại.': 'Enter the current password.',
  'Lưu': 'Save',
  'Đóng': 'Close',

  // permission names (dbo.Permissions.Name, set at API startup from PermissionCodes.Catalog)
  'Xem Lịch làm việc và báo cáo store': 'View work schedule and store reports',
  'Tạo lịch và sửa ca': 'Create schedules and edit shifts',
  'Xem Báo cáo khu vực': 'View area report',
  'Xem nhân viên, đi hỗ trợ, kỹ năng': 'View employees, secondments, skills',
  'Quản lý nhân viên, đi hỗ trợ, kỹ năng': 'Manage employees, secondments, skills',
  'Xem lịch bận nhân viên': 'View employee availability',
  'Quản lý lịch bận nhân viên': 'Manage employee availability',
  'Xem cấu hình cửa hàng': 'View store settings',
  'Quản lý cấu hình cửa hàng': 'Manage store settings',
  'Xem danh sách cửa hàng': 'View store list',
  'Quản lý cửa hàng': 'Manage stores',
  'Quản lý phân cấp AM → OM': 'Manage AM → OM hierarchy',
  'Quản lý người dùng': 'Manage users',
  'Quản lý phân quyền': 'Manage roles & permissions',

  // role descriptions
  'Operation Manager: lịch và báo cáo các store trong vùng, cấu hình cửa hàng':
    'Operation Manager: schedules and reports of the stores in the region, store settings',
  'Area Manager: lịch và báo cáo các store phụ trách, cấu hình cửa hàng':
    'Area Manager: schedules and reports of own stores, store settings',
  'Store Manager: nhập dữ liệu, tạo lịch và sửa ca của store': 'Store Manager: input data, create schedules and edit shifts of the store',
  'Toàn quyền hệ thống': 'Full system access',
}
