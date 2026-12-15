// Tab "Hoạt động" (spec 002): training / công tác / họp. Có công ở store, không đứng quầy; SM nhập, không duyệt.
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, DatePicker, Input, InputNumber, Modal, Popconfirm, Radio, Select, Space, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs, { type Dayjs } from 'dayjs'
import { useEffect, useState } from 'react'
import { useI18n } from '../../shared/i18n/I18nContext'
import * as api from './activitiesApi'
import { listEmployeesPaged } from './api'

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => {
  const t = `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`
  return { value: t, label: t }
})

function datesBetween(a: Dayjs, b: Dayjs) {
  const out: string[] = []
  for (let d = a.startOf('day'); !d.isAfter(b, 'day'); d = d.add(1, 'day')) out.push(d.format('YYYY-MM-DD'))
  return out
}

function monday(d: Dayjs) {
  return d.subtract((d.day() + 6) % 7, 'day').startOf('day')
}

export function ActivitiesTab({ store, canManage }: { store: string; canManage: boolean }) {
  const { message } = App.useApp()
  const { t } = useI18n()
  const qc = useQueryClient()
  const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [monday(dayjs()), monday(dayjs()).add(13, 'day')])
  const [editing, setEditing] = useState<api.EmployeeActivity | null>(null)
  const [open, setOpen] = useState(false)

  const from = range[0].format('YYYY-MM-DD')
  const to = range[1].format('YYYY-MM-DD')
  const q = useQuery({
    queryKey: ['employee-activities', store, from, to],
    queryFn: () => api.listEmployeeActivities(store, from, to),
    enabled: !!store,
  })

  async function onDelete(r: api.EmployeeActivity) {
    try {
      await api.deleteEmployeeActivity(r.id)
      message.success(t('Đã xóa hoạt động'))
      void qc.invalidateQueries({ queryKey: ['employee-activities'] })
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('Xóa thất bại'))
    }
  }

  const columns: ColumnsType<api.EmployeeActivity> = [
    { title: t('Ngày'), dataIndex: 'workDate', width: 110, render: (v: string) => dayjs(v).format('DD/MM/YYYY') },
    { title: t('Nhân viên'), dataIndex: 'employeeName', width: 230, render: (v: string, r) => <><b>{v}</b><div className="roster-emp-meta">{r.employeeNumber}</div></> },
    { title: t('Loại'), dataIndex: 'activityType', width: 120, render: (v: string) => <Tag color={api.ACTIVITY_TYPES[v]?.color}>{t(api.ACTIVITY_TYPES[v]?.label ?? v)}</Tag> },
    { title: t('Thời gian'), key: 'time', width: 140, render: (_: unknown, r) => (r.startTime ? `${r.startTime}–${r.endTime}` : t('Cả ngày')) },
    { title: t('Giờ công'), dataIndex: 'paidHours', width: 90, render: (v: number) => `${v}h` },
    { title: t('Ghi chú'), dataIndex: 'note' },
    ...(canManage ? [{
      title: '', key: 'a', width: 90, align: 'right' as const,
      render: (_: unknown, r: api.EmployeeActivity) => (
        <Space size={4}>
          <Tooltip title={t('Sửa')}><Button size="small" icon={<EditOutlined />} onClick={() => { setEditing(r); setOpen(true) }} /></Tooltip>
          <Popconfirm title={t('Xóa hoạt động này?')} okText={t('Xóa')} cancelText={t('Không')} okButtonProps={{ danger: true }} onConfirm={() => void onDelete(r)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    }] : []),
  ]

  if (!store) return <div className="card" style={{ padding: 24 }}>{t('Chọn một store để xem / nhập hoạt động ngoài quầy.')}</div>
  return (
    <>
      <div className="input-toolbar">
        <Space wrap>
          <DatePicker.RangePicker allowClear={false} value={range} format="DD/MM/YYYY" onChange={(v) => v?.[0] && v[1] && setRange([v[0], v[1]])} />
          <span className="input-hint">{t('Training / công tác / họp: có công ở store, không đứng quầy. Đổi sau khi tạo lịch thì bấm Cập nhật lịch.')}</span>
        </Space>
        {canManage && <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditing(null); setOpen(true) }}>{t('Thêm hoạt động')}</Button>}
      </div>
      <div className="card">
        <Table<api.EmployeeActivity> size="small" rowKey="id" columns={columns} dataSource={q.data ?? []} loading={q.isFetching}
          pagination={{ pageSize: 20 }} locale={{ emptyText: t('Không có hoạt động') }} />
      </div>
      <ActivityModal open={open} store={store} item={editing} defaultDate={range[0]} onClose={() => setOpen(false)}
        onSaved={() => void qc.invalidateQueries({ queryKey: ['employee-activities'] })} />
    </>
  )
}

function ActivityModal({ open, store, item, defaultDate, onClose, onSaved }: {
  open: boolean; store: string; item: api.EmployeeActivity | null; defaultDate: Dayjs; onClose: () => void; onSaved: () => void
}) {
  const { message } = App.useApp()
  const { t } = useI18n()
  const [emp, setEmp] = useState<string>()
  const [dates, setDates] = useState<[Dayjs, Dayjs]>([defaultDate, defaultDate])
  const [type, setType] = useState('TRAINING')
  const [whole, setWhole] = useState(true)
  const [start, setStart] = useState('08:00')
  const [end, setEnd] = useState('12:00')
  const [hours, setHours] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const emps = useQuery({
    queryKey: ['employees', 'pick', store], enabled: open && !!store,
    queryFn: () => listEmployeesPaged(1, 100, '', store),
  })

  useEffect(() => {
    if (!open) return
    setErr('')
    if (item) {
      setEmp(item.employeeNumber); setDates([dayjs(item.workDate), dayjs(item.workDate)]); setType(item.activityType)
      setWhole(!item.startTime); setStart(item.startTime ?? '08:00'); setEnd(item.endTime ?? '12:00')
      setHours(item.paidHours); setNote(item.note ?? '')
    } else {
      setEmp(undefined); setDates([defaultDate, defaultDate]); setType('TRAINING'); setWhole(true)
      setStart('08:00'); setEnd('12:00'); setHours(null); setNote('')
    }
  }, [open, item, defaultDate])

  async function submit() {
    if (!emp) { setErr(t('Chọn nhân viên.')); return }
    setSaving(true); setErr('')
    try {
      const rows = await api.saveEmployeeActivity({
        storeCode: store, employeeNumber: emp, workDates: datesBetween(dates[0], dates[1]),
        startTime: whole ? null : start, endTime: whole ? null : end, activityType: type, paidHours: hours, note: note.trim() || null,
      }, item?.id)
      message.success(t('Đã lưu {n} ngày').replace('{n}', String(rows.length)))
      onSaved(); onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('Lưu thất bại'))
    } finally { setSaving(false) }
  }

  const options = (item ? [{ employeeNumber: item.employeeNumber, fullName: item.employeeName }] : emps.data?.items ?? [])
    .map((e) => ({ value: String(e.employeeNumber), label: `${e.employeeNumber} — ${e.fullName}` }))

  return (
    <Modal open={open} title={item ? t('Sửa hoạt động') : t('Thêm hoạt động ngoài quầy')} onCancel={onClose} onOk={() => void submit()}
      okText={t('Lưu')} cancelText={t('Hủy')} confirmLoading={saving} destroyOnClose>
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <div><div className="roster-emp-meta">{t('Nhân viên')}</div>
          <Select showSearch style={{ width: '100%' }} value={emp} onChange={setEmp} disabled={!!item} loading={emps.isLoading}
            placeholder={t('Chọn nhân viên')} optionFilterProp="label" options={options} /></div>
        <div><div className="roster-emp-meta">{t('Loại hoạt động')}</div>
          <Radio.Group value={type} onChange={(e) => setType(e.target.value)}
            options={Object.entries(api.ACTIVITY_TYPES).map(([value, v]) => ({ value, label: t(v.label) }))} /></div>
        <div><div className="roster-emp-meta">{item ? t('Ngày') : t('Từ ngày – đến ngày')}</div>
          {item ? <DatePicker value={dates[0]} format="DD/MM/YYYY" allowClear={false} onChange={(d) => d && setDates([d, d])} />
            : <DatePicker.RangePicker value={dates} format="DD/MM/YYYY" allowClear={false} onChange={(v) => v?.[0] && v[1] && setDates([v[0], v[1]])} />}</div>
        <div><Radio.Group value={whole} onChange={(e) => setWhole(e.target.value)}
          options={[{ value: true, label: t('Cả ngày') }, { value: false, label: t('Theo khung giờ') }]} />
          {!whole && <Space style={{ marginLeft: 12 }}>
            <Select style={{ width: 90 }} value={start} onChange={setStart} options={HALF_HOURS} />–
            <Select style={{ width: 90 }} value={end} onChange={setEnd} options={HALF_HOURS} /></Space>}</div>
        <div><div className="roster-emp-meta">{t('Giờ công (để trống: cả ngày = 8h, khung giờ = độ dài khung)')}</div>
          <InputNumber min={0.5} max={24} step={0.5} value={hours} onChange={setHours} /></div>
        <div><div className="roster-emp-meta">{t('Ghi chú')}</div>
          <Input.TextArea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('vd Barista L2 tại store 2030')} /></div>
        {err && <div className="form-err">{err}</div>}
      </Space>
    </Modal>
  )
}
