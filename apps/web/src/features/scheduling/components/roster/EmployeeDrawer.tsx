// Employee drawer (click a name): profile (Employees API), skills (Proficiency API), busy slots (Availability API), the week.
// Edits apply to the next "Tạo lại lịch"; the current roster is not changed.
import { LinkOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, Drawer, Empty, Form, Input, Select, Space, Spin, Tabs } from 'antd'
import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { getEmployeeAvailabilityWeek } from '../../../employee-availability/api'
import { getEmployee, getEmployeeLookups, updateEmployee } from '../../../employees/api'
import type { UpsertEmployeeRequest } from '../../../../shared/api/types'
import { STATIONS, type UpdateProficiency, updateProficiency } from '../../api/proficiency'
import { addDays, ddmm, fmt } from '../../lib/format'
import { topLevel } from '../../lib/rosterBoard'
import type { BoardRow } from './BoardTable'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = {
  open: boolean
  onClose: () => void
  row: BoardRow | null
  store: string
  week: string
  availabilityWeek?: string | null
  weekdays: Record<string, string>
  canEditEmployee: boolean
  onEditShift: (date: string) => void
}

function ProfileTab({ dbId, canEdit }: { dbId: number; canEdit: boolean }) {
  const { t } = useI18n()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [form] = Form.useForm<UpsertEmployeeRequest>()
  const emp = useQuery({ queryKey: ['employee', dbId], queryFn: () => getEmployee(dbId) })
  const look = useQuery({ queryKey: ['employee-lookups'], queryFn: getEmployeeLookups, staleTime: 600_000 })
  const save = useMutation({
    mutationFn: (v: UpsertEmployeeRequest) => updateEmployee(dbId, v),
    onSuccess: () => {
      message.success(t('Đã lưu hồ sơ nhân viên (áp dụng khi tạo lại lịch)'))
      qc.invalidateQueries({ queryKey: ['employee', dbId] })
      qc.invalidateQueries({ queryKey: ['sched'] })
    },
    onError: (e) => message.error((e as Error).message),
  })
  useEffect(() => { if (emp.data) form.setFieldsValue(emp.data) }, [emp.data, form])
  if (emp.isLoading) return <Spin />
  if (!emp.data) return <Empty description={t('Không tải được hồ sơ')} />
  const opt = (xs?: string[]) => (xs ?? []).map((x) => ({ value: x, label: x }))
  return (
    <Form form={form} layout="vertical" disabled={!canEdit} onFinish={(v) => save.mutate({ ...emp.data!, ...v })} size="middle">
      <Form.Item label={t('Họ và tên')} name="fullName" rules={[{ required: true, max: 200 }]}><Input /></Form.Item>
      <Space.Compact block style={{ gap: 12 }}>
        <Form.Item label={t('Mã nhân viên')} name="employeeNumber" style={{ flex: 1 }}><Input disabled /></Form.Item>
        <Form.Item label={t('Cửa hàng chính')} name="plantCode" style={{ flex: 1 }}><Input disabled /></Form.Item>
      </Space.Compact>
      <Space.Compact block style={{ gap: 12 }}>
        <Form.Item label={t('Hình thức làm việc')} name="employmentType" style={{ flex: 1 }}><Select options={opt(look.data?.employmentTypes)} /></Form.Item>
        <Form.Item label={t('Vị trí chính')} name="position" style={{ flex: 1 }}><Select options={opt(look.data?.positions)} /></Form.Item>
      </Space.Compact>
      <Space.Compact block style={{ gap: 12 }}>
        <Form.Item label={t('Nhóm')} name="laborGroup" style={{ flex: 1 }}><Select options={opt(look.data?.laborGroups)} /></Form.Item>
        <Form.Item label={t('Trạng thái')} name="status" style={{ flex: 1 }} extra={t('Không xóa nhân viên: chuyển Inactive')}><Select options={opt(look.data?.statuses)} /></Form.Item>
      </Space.Compact>
      {canEdit
        ? <Button type="primary" htmlType="submit" loading={save.isPending}>{t('Lưu hồ sơ')}</Button>
        : <Alert type="info" showIcon message={t('Cần quyền Action.Employee.Manage để sửa hồ sơ.')} />}
    </Form>
  )
}

function SkillTab({ dbId, row, canEdit }: { dbId: number; row: BoardRow; canEdit: boolean }) {
  const { t } = useI18n()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [form] = Form.useForm<UpdateProficiency>()
  const save = useMutation({
    mutationFn: (v: UpdateProficiency) => updateProficiency(dbId, v),
    onSuccess: () => {
      message.success(t('Đã lưu kỹ năng (kiểm tra kỹ năng cập nhật khi tạo lại hoặc sửa lịch)'))
      qc.invalidateQueries({ queryKey: ['sched'] })
      qc.invalidateQueries({ queryKey: ['proficiency'] })
    },
    onError: (e) => message.error((e as Error).message),
  })
  useEffect(() => {
    form.setFieldsValue(Object.fromEntries(STATIONS.map((s) => [s.key, (row.skill?.[s.key] as number | null | undefined) ?? null])))
  }, [row, form])
  const levels = [{ value: null, label: t('Chưa đánh giá') }, ...[1, 2, 3].map((n) => ({ value: n, label: t('Mức {n}', { n }) }))]
  return (
    <Form form={form} layout="vertical" disabled={!canEdit} onFinish={(v) => save.mutate(v)}>
      <div className="rb-skill-grid">
        {STATIONS.map((s) => (
          <Form.Item key={s.key} label={s.label} name={s.key}><Select options={levels} /></Form.Item>
        ))}
      </div>
      <div className="card-sub" style={{ marginBottom: 10 }}>
        {t('Mức cao nhất: {top} · chưa đánh giá = engine tính level 1 · engine chỉ kiểm tra và cảnh báo, không đổi lịch theo skill',
          { top: topLevel(row.skill) ?? t('chưa đánh giá') })}
      </div>
      {canEdit
        ? <Button type="primary" htmlType="submit" loading={save.isPending}>{t('Lưu kỹ năng')}</Button>
        : <Alert type="info" showIcon message={t('Cần quyền Action.Employee.Manage để sửa kỹ năng.')} />}
    </Form>
  )
}

function BusyTab({ row, store, availabilityWeek }: { row: BoardRow; store: string; availabilityWeek: string }) {
  const { t } = useI18n()
  const plant = row.home && row.home !== store ? row.home : store
  const q = useQuery({
    queryKey: ['availability-week', plant, availabilityWeek, row.id],
    queryFn: () => getEmployeeAvailabilityWeek(plant, availabilityWeek, 1, 200, row.id),
  })
  const items = (q.data?.items ?? []).filter((x) => String(x.employeeNumber) === row.id)
    .sort((a, b) => a.workDate.localeCompare(b.workDate) || (a.busyFrom ?? '').localeCompare(b.busyFrom ?? ''))
  return (
    <div>
      <div className="card-sub" style={{ marginBottom: 8 }}>
        {t('Lịch bận tuần {from} – {to}', { from: ddmm(availabilityWeek), to: ddmm(addDays(availabilityWeek, 6)) })}
        {availabilityWeek ? ` (${t('tuần lịch bận engine dùng cho lịch này')})` : ''} · store {plant}
      </div>
      {q.isLoading ? <Spin /> : q.isError ? <Alert type="warning" showIcon message={(q.error as Error).message} /> : items.length === 0 ? (
        <Empty description={t('Không đăng ký bận trong tuần')} />
      ) : (
        <table className="kt">
          <thead><tr><th>{t('Ngày')}</th><th>{t('Bận từ')}</th><th>{t('Bận đến')}</th><th>{t('Loại')}</th></tr></thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id}>
                <td>{x.weekdayLabel} {ddmm(x.workDate)}</td>
                <td>{x.busyFrom ?? (x.isPaidLeave ? '—' : t('Cả ngày'))}</td>
                <td>{x.busyTo ?? '—'}</td>
                <td>{x.isPaidLeave ? t('Nghỉ phép') : !x.busyFrom && !x.busyTo ? t('Bận cả ngày') : t('Bận')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Link to={`/employee-availability?plantCode=${plant}`}><Button icon={<LinkOutlined />} style={{ marginTop: 10 }}>{t('Sửa lịch bận')}</Button></Link>
    </div>
  )
}

function WeekTab({ row, week, weekdays, onEditShift }: { row: BoardRow; week: string; weekdays: Record<string, string>; onEditShift: (d: string) => void }) {
  const { t } = useI18n()
  const dates = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  return (
    <table className="kt">
      <thead><tr><th>{t('Ngày')}</th><th>{t('Ca')}</th><th style={{ textAlign: 'right' }}>{t('Giờ')}</th></tr></thead>
      <tbody>
        {dates.map((d) => {
          const x = row.days[d]
          const txt = !x ? '—' : x.dayType === 'Làm' ? `${x.startTime} - ${x.endTime}${x.shiftCode ? ` · ${x.shiftCode}` : ''}`
            : x.dayType === 'Đi hỗ trợ' ? t('Đi hỗ trợ {store}', { store: x.supportStore ?? '' }) : t(x.offReason ?? x.dayType)
          return (
            <tr key={d} className="rb-week-row" onClick={() => onEditShift(d)}>
              <td>{weekdays[d] ?? ''} {ddmm(d)}</td>
              <td>{txt}{x?.isManual ? ' ✎' : ''}</td>
              <td style={{ textAlign: 'right' }}>{x?.dayType === 'Làm' ? `${fmt(x.hours, 1)}h` : ''}</td>
            </tr>
          )
        })}
        <tr><td><b>{t('Tổng')}</b></td><td>{t('{n} ngày', { n: row.weekDays })}</td><td style={{ textAlign: 'right' }}><b>{fmt(row.weekHours, 1)}h</b></td></tr>
      </tbody>
    </table>
  )
}

export function EmployeeDrawer({ open, onClose, row, store, week, availabilityWeek, weekdays, canEditEmployee, onEditShift }: Props) {
  const { t } = useI18n()
  if (!row) return null
  const dbId = row.skill?.employeeDbId ?? null
  return (
    <Drawer open={open} onClose={onClose} width={560} destroyOnHidden
      title={
        <div className="rb-drawer-title">
          <div><b>{row.name}</b><small>{row.position} · {row.type} · {t('mã {id}', { id: row.id })}</small></div>
        </div>
      }>
      <Tabs
        items={[
          { key: 'week', label: t('Tuần này'), children: <WeekTab row={row} week={week} weekdays={weekdays} onEditShift={onEditShift} /> },
          { key: 'profile', label: t('Hồ sơ'), children: dbId ? <ProfileTab dbId={dbId} canEdit={canEditEmployee} /> : <Empty description={t('Không tìm thấy nhân viên trong dữ liệu')} /> },
          { key: 'skill', label: t('Kỹ năng'), children: dbId ? <SkillTab dbId={dbId} row={row} canEdit={canEditEmployee} /> : <Empty /> },
          { key: 'busy', label: t('Lịch bận'), children: <BusyTab row={row} store={store} availabilityWeek={availabilityWeek ?? week} /> },
        ]}
      />
      <div className="rb-edit-foot">{t('Sửa hồ sơ / kỹ năng / lịch bận áp dụng cho lần "Tạo lại lịch" tiếp theo; lịch hiện tại không đổi.')}</div>
    </Drawer>
  )
}
