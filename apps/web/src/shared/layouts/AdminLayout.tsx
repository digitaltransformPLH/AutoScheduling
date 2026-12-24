import { CalendarOutlined } from '@ant-design/icons'
import { Badge } from 'antd'
import { type ReactNode, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../../features/auth/AuthContext'
import { ChangePasswordModal } from '../../features/auth/ChangePasswordModal'
import { LanguageSwitch, useI18n } from '../i18n/I18nContext'
import { PermissionCodes } from '../api/types'
import { useApprovalSummary } from '../../features/approvals/api'
import logoUrl from '../../assets/phuclong-logo.png'

function navClass({ isActive }: { isActive: boolean }) {
  return isActive ? 'active' : ''
}

function AdminNavSection({
  title,
  show,
  children,
}: {
  title: string
  show: boolean
  children: ReactNode
}) {
  if (!show) return null
  return (
    <section className="admin-menu-block">
      <div className="admin-menu-title">{title}</div>
      <nav className="admin-nav">{children}</nav>
    </section>
  )
}

export function AdminLayout() {
  const { me, logout, hasPermission } = useAuth()
  const [pwOpen, setPwOpen] = useState(false)
  const { t } = useI18n()

  const showUsers = hasPermission(PermissionCodes.UserManage)
  const showRoles = hasPermission(PermissionCodes.RoleManage)
  const showStores = hasPermission(PermissionCodes.StoreManage)
  const showAmOm = hasPermission(PermissionCodes.AmOmManage)
  const showEmployees =
    hasPermission(PermissionCodes.EmployeeView) || hasPermission(PermissionCodes.EmployeeManage)
  const showSchedView =
    hasPermission(PermissionCodes.PlanningOverviewView) ||
    hasPermission(PermissionCodes.PlanningAnalysisView)
  const showAreaReport = hasPermission(PermissionCodes.PlanningAnalysisView)
  const showBacktest = hasPermission(PermissionCodes.BacktestView)   // Administrator only
  const showEmployeeAvailability =
    hasPermission(PermissionCodes.EmployeeAvailabilityView) ||
    hasPermission(PermissionCodes.EmployeeAvailabilityManage)
  const showStoreConfig =
    hasPermission(PermissionCodes.StoreConfigView) ||
    hasPermission(PermissionCodes.StoreConfigManage)
  const showDataInputs = showEmployees || showEmployeeAvailability || showStoreConfig
  const showOrganization = showStores || showAmOm
  // "Lịch sử xếp lịch" = admin page (users / roles managers); SM / OM / AM see the active run on the schedule page
  const showSystem = showUsers || showRoles
  const showPilot = showBacktest   // "Báo cáo pilot": Administrator only, same permission as Backtest
  // "Phê duyệt": receiving store (đi hỗ trợ), AM / OM (sửa ca ngoài band TCPH), SM (yêu cầu của mình)
  const showApprovals = hasPermission(PermissionCodes.EmployeeManage) || showAreaReport ||
    hasPermission(PermissionCodes.PublishSchedule)
  const approvals = useApprovalSummary(showApprovals)
  const a = approvals.data
  const approvalCount = a ? (a.canApproveSecondments ? a.secondments : 0) + a.schedules : 0

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <div className="admin-brand">
          <h1><img className="admin-brand-logo" src={logoUrl} alt="Phúc Long Auto Scheduling" /></h1>
        </div>

        <AdminNavSection title={t('Xếp lịch')} show={showSchedView}>
          <NavLink to="/scheduling/roster" className={navClass}>
            {t('Lịch làm việc')}
          </NavLink>
          <NavLink to="/scheduling/report" className={navClass}>
            {t('Báo cáo')}
          </NavLink>
          {showApprovals && (
            <NavLink to="/approvals" className={navClass}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                {t('Phê duyệt')}
                <Badge count={approvalCount} size="small" />
              </span>
            </NavLink>
          )}
        </AdminNavSection>

        <AdminNavSection title={t('Dữ liệu đầu vào')} show={showDataInputs}>
          {showEmployees && (
            <NavLink to="/employees" className={navClass}>
              {t('Nhân viên')}
            </NavLink>
          )}
          {showEmployeeAvailability && (
            <NavLink to="/employee-availability" className={navClass}>
              {t('Lịch bận nhân viên')}
            </NavLink>
          )}
          {showStoreConfig && (
            <NavLink to="/store-config" className={navClass}>
              {t('Cấu hình cửa hàng')}
            </NavLink>
          )}
        </AdminNavSection>

        <AdminNavSection title={t('Báo cáo')} show={showAreaReport || showBacktest}>
          {showAreaReport && (
            <NavLink to="/scheduling/area" className={navClass}>
              {t('Báo cáo khu vực')}
            </NavLink>
          )}
          {showBacktest && (
            <NavLink to="/backtest" className={navClass}>
              {t('Backtest')}
            </NavLink>
          )}
        </AdminNavSection>

        <AdminNavSection title={t('Tổ chức')} show={showOrganization}>
          {showStores && (
            <NavLink to="/stores" className={navClass}>
              {t('Cửa hàng')}
            </NavLink>
          )}
          {showAmOm && (
            <NavLink to="/am-om" className={navClass}>
              {t('Phân cấp AM → OM')}
            </NavLink>
          )}
        </AdminNavSection>

        <AdminNavSection title={t('Quản trị hệ thống')} show={showSystem || showPilot}>
          {showUsers && (
            <NavLink to="/users" className={navClass}>
              {t('Người dùng')}
            </NavLink>
          )}
          {showRoles && (
            <NavLink to="/roles" className={navClass}>
              {t('Vai trò & quyền')}
            </NavLink>
          )}
          {showSystem && (
            <NavLink to="/scheduling/runs" className={navClass}>
              {t('Lịch sử xếp lịch')}
            </NavLink>
          )}
          {showPilot && (
            <NavLink to="/pilot" className={navClass}>
              {t('Báo cáo pilot')}
            </NavLink>
          )}
        </AdminNavSection>

        <AdminNavSection title={t('Trợ giúp')} show>
          <NavLink to="/guide" className={navClass}>
            {t('Hướng dẫn sử dụng')}
          </NavLink>
        </AdminNavSection>
      </aside>

      <div className="admin-main">
        <header className="admin-header">
          <div className="admin-title">
            <span className="admin-title-mark" aria-hidden><CalendarOutlined /></span>
            <h2>Auto <span>Scheduling</span></h2>
          </div>
          <div className="admin-user">
            <LanguageSwitch />
            <div className="meta">
              <b>{me?.displayName || me?.email || '—'}</b>
              <span>{me?.role || '—'}</span>
            </div>
            <button type="button" className="btn" onClick={() => setPwOpen(true)}>
              {t('Đổi mật khẩu')}
            </button>
            <button type="button" className="btn" onClick={() => void logout()}>
              {t('Đăng xuất')}
            </button>
            <ChangePasswordModal open={pwOpen} onClose={() => setPwOpen(false)} />
          </div>
        </header>
        <main className="admin-content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}