import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { getPathBase } from '../shared/api/pathBase'
import { PermissionCodes } from '../shared/api/types'
import { AdminLayout } from '../shared/layouts/AdminLayout'
import { LoginPage } from '../features/auth/LoginPage'
import { ProtectedRoute } from '../features/auth/ProtectedRoute'
import { ApprovalsPage } from '../features/approvals/ApprovalsPage'
import { RequireAnyPermission, RequirePermission } from '../features/auth/RequirePermission'
import { GuidePage } from '../features/guide/GuidePage'
import { HomePage } from '../features/home/HomePage'
import { UsersPage } from '../features/users/UsersPage'
import { RolesPage } from '../features/roles/RolesPage'
import { StoresPage } from '../features/stores/StoresPage'
import { AmOmPage } from '../features/am-om/AmOmPage'
import { EmployeesPage } from '../features/employees/EmployeesPage'
import { EmployeeAvailabilityPage } from '../features/employee-availability/EmployeeAvailabilityPage'
import { StoreConfigPage } from '../features/store-config/StoreConfigPage'
import { SchedulingShell } from '../features/scheduling/SchedulingShell'
import { AreaPage } from '../features/scheduling/pages/AreaPage'
import { BacktestPage } from '../features/backtest/BacktestPage'
import { PilotPage } from '../features/scheduling/pages/PilotPage'
import { ReportPage } from '../features/scheduling/pages/ReportPage'
import { RosterPage } from '../features/scheduling/pages/RosterPage'
import { RunsPage } from '../features/scheduling/pages/RunsPage'
import { SettingsPage } from '../features/settings/SettingsPage'

const schedViewPerms = [PermissionCodes.PlanningOverviewView, PermissionCodes.PlanningAnalysisView]
const basename = getPathBase() || undefined

/** Old "Kỹ năng nhân viên" URL: merged into Nhân viên (one Excel for employee + skill), keep ?store. */
function ToEmployees() {
  const { search } = useLocation()
  return <Navigate to={`/employees${search}`} replace />
}

/** Old "Tổng quan" URL (/scheduling?store=&week=): merged into Lịch làm việc (reports: page Báo cáo), keep store / week. */
function ToRoster() {
  const { search } = useLocation()
  return <Navigate to={`/scheduling/roster${search}`} replace />
}

export function AppRouter() {
  return (
    <BrowserRouter basename={basename}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AdminLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/home" element={<HomePage />} />
            <Route
              path="/users"
              element={
                <RequirePermission permission={PermissionCodes.UserManage}>
                  <UsersPage />
                </RequirePermission>
              }
            />
            <Route
              path="/roles"
              element={
                <RequirePermission permission={PermissionCodes.RoleManage}>
                  <RolesPage />
                </RequirePermission>
              }
            />
            <Route
              path="/stores"
              element={
                <RequirePermission permission={PermissionCodes.StoreManage}>
                  <StoresPage />
                </RequirePermission>
              }
            />
            <Route
              path="/guide"
              element={
                <SchedulingShell>
                  <GuidePage />
                </SchedulingShell>
              }
            />
            <Route
              path="/approvals"
              element={
                <SchedulingShell>
                  <ApprovalsPage />
                </SchedulingShell>
              }
            />
            <Route
              path="/employees"
              element={
                <RequireAnyPermission
                  permissions={[PermissionCodes.EmployeeView, PermissionCodes.EmployeeManage]}
                >
                  <SchedulingShell>
                    <EmployeesPage />
                  </SchedulingShell>
                </RequireAnyPermission>
              }
            />
            <Route
              path="/am-om"
              element={
                <RequirePermission permission={PermissionCodes.AmOmManage}>
                  <AmOmPage />
                </RequirePermission>
              }
            />
            <Route
              path="/employee-availability"
              element={
                <RequireAnyPermission
                  permissions={[
                    PermissionCodes.EmployeeAvailabilityView,
                    PermissionCodes.EmployeeAvailabilityManage,
                  ]}
                >
                  <SchedulingShell>
                    <EmployeeAvailabilityPage />
                  </SchedulingShell>
                </RequireAnyPermission>
              }
            />
            <Route
              path="/store-config"
              element={
                <RequireAnyPermission
                  permissions={[PermissionCodes.StoreConfigView, PermissionCodes.StoreConfigManage]}
                >
                  <SchedulingShell>
                    <StoreConfigPage />
                  </SchedulingShell>
                </RequireAnyPermission>
              }
            />
            <Route
              path="/scheduling"
              element={
                <RequireAnyPermission permissions={schedViewPerms}>
                  <ToRoster />
                </RequireAnyPermission>
              }
            />
            <Route
              path="/scheduling/area"
              element={
                <RequireAnyPermission permissions={[PermissionCodes.PlanningAnalysisView]}>
                  <SchedulingShell>
                    <AreaPage />
                  </SchedulingShell>
                </RequireAnyPermission>
              }
            />
            <Route
              path="/pilot"
              element={
                <RequirePermission permission={PermissionCodes.BacktestView}>
                  <SchedulingShell>
                    <PilotPage />
                  </SchedulingShell>
                </RequirePermission>
              }
            />
            <Route
              path="/backtest"
              element={
                <RequirePermission permission={PermissionCodes.BacktestView}>
                  <SchedulingShell>
                    <BacktestPage />
                  </SchedulingShell>
                </RequirePermission>
              }
            />
            <Route
              path="/scheduling/roster"
              element={
                <RequireAnyPermission permissions={schedViewPerms}>
                  <SchedulingShell>
                    <RosterPage />
                  </SchedulingShell>
                </RequireAnyPermission>
              }
            />
            <Route
              path="/scheduling/report"
              element={
                <RequireAnyPermission permissions={schedViewPerms}>
                  <SchedulingShell>
                    <ReportPage />
                  </SchedulingShell>
                </RequireAnyPermission>
              }
            />
            <Route path="/proficiency" element={<ToEmployees />} />
            <Route
              path="/settings"
              element={
                <RequirePermission permission={PermissionCodes.DemandMethodManage}>
                  <SchedulingShell>
                    <SettingsPage />
                  </SchedulingShell>
                </RequirePermission>
              }
            />
            <Route
              path="/scheduling/runs"
              element={
                <RequireAnyPermission permissions={[PermissionCodes.UserManage, PermissionCodes.RoleManage]}>
                  <SchedulingShell>
                    <RunsPage />
                  </SchedulingShell>
                </RequireAnyPermission>
              }
            />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
