// Lịch bận nhân viên of one store-week. Same layout as Kỹ năng nhân viên: header + store / week pickers, buttons,
// import result, table card. No row for an employee = available the whole week.
import { DeleteOutlined, DownloadOutlined, EditOutlined, LeftOutlined, PlusOutlined, RightOutlined, UploadOutlined } from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, DatePicker, Popconfirm, Space, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo, useRef, useState } from 'react'
import { ImportResultAlert, type ImportResult, saveBlob } from '../../shared/components/ImportResultAlert'
import { SearchSuggest } from '../../shared/components/SearchSuggest'
import { StoreField, useStoreFilter } from '../../shared/components/StoreField'
import { useAuth } from '../auth/AuthContext'
import { PermissionCodes } from '../../shared/api/types'
import type { EmployeeAvailabilitySlotListItemDto } from '../../shared/api/types'
import * as availabilityApi from './api'
import { EmployeeAvailabilityFormModal } from './EmployeeAvailabilityFormModal'
import { ddmm } from '../scheduling/lib/format'
import { addDays, fmtViDate, snapToMonday, toDateInputValue, weekEndSunday } from './weekUtils'

export function EmployeeAvailabilityPage() {
  const { message } = App.useApp()
  const { hasPermission } = useAuth()
  const canManage = hasPermission(PermissionCodes.EmployeeAvailabilityManage)
  const qc = useQueryClient()
  const { store, stores, setStore } = useStoreFilter()

  // default = next week (the week SM schedule for); this week stays reachable with "Tuần này" / ← (busy data can change)
  const thisMonday = snapToMonday(toDateInputValue(new Date()))
  const nextMonday = addDays(thisMonday, 7)
  const [weekMonday, setWeekMonday] = useState(nextMonday)
  const weekSunday = useMemo(() => weekEndSunday(weekMonday), [weekMonday])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<EmployeeAvailabilitySlotListItemDto | null>(null)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const importRef = useRef<HTMLInputElement>(null)

  const weekQuery = useQuery({
    queryKey: ['employee-availability', store, weekMonday, page, pageSize, search],
    queryFn: () => availabilityApi.getEmployeeAvailabilityWeek(store, weekMonday, page, pageSize, search),
    enabled: Boolean(store),
  })
  const items = weekQuery.data?.items ?? []
  const total = weekQuery.data?.total
  const employeesBusy = new Set(items.map((r) => r.employeeNumber)).size

  const setWeek = (monday: string) => {
    setWeekMonday(monday)
    setPage(1)
  }

  async function onExport() {
    if (!store) return
    setExporting(true)
    try {
      const { blob, fileName } = await availabilityApi.exportEmployeeAvailabilityExcel(store, weekMonday)
      saveBlob(blob, fileName)
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Xuất Excel thất bại')
    } finally {
      setExporting(false)
    }
  }

  async function onImportFile(file: File) {
    setImporting(true)
    try {
      const r = await availabilityApi.importEmployeeAvailabilityExcel(weekMonday, file)
      setResult(r)
      if (!r.failed) message.success(`Đã nhập ${r.created} dòng bận`)
      await qc.invalidateQueries({ queryKey: ['employee-availability'] })
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Import thất bại')
    } finally {
      setImporting(false)
      if (importRef.current) importRef.current.value = ''
    }
  }

  async function onDelete(row: EmployeeAvailabilitySlotListItemDto) {
    try {
      await availabilityApi.deleteEmployeeAvailabilitySlot(row.id)
      message.success('Đã xóa')
      await qc.invalidateQueries({ queryKey: ['employee-availability'] })
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Lỗi xóa')
    }
  }

  const columns: ColumnsType<EmployeeAvailabilitySlotListItemDto> = [
    {
      title: 'Nhân viên', dataIndex: 'employeeName', width: 260,
      render: (v: string, r) => <><b>{v}</b><div className="roster-emp-meta">{r.employeeNumber}</div></>,
    },
    { title: 'Ngày', dataIndex: 'workDate', width: 170, render: (v: string, r) => `${r.weekdayLabel} · ${fmtViDate(v)}` },
    {
      title: 'Bận từ', dataIndex: 'busyFrom', width: 110, align: 'center',
      render: (v: string | null, r) => (r.isPaidLeave ? <Tag color="gold">AL</Tag> : v),
    },
    {
      title: 'Bận đến', dataIndex: 'busyTo', width: 110, align: 'center',
      render: (v: string | null, r) => (r.isPaidLeave ? <Tag color="gold">AL</Tag> : v),
    },
    ...(canManage ? [{
      title: '', key: 'actions', width: 90, align: 'right' as const,
      render: (_: unknown, r: EmployeeAvailabilitySlotListItemDto) => (
        <Space size={4}>
          <Tooltip title="Sửa"><Button size="small" icon={<EditOutlined />} onClick={() => { setEditing(r); setModalOpen(true) }} /></Tooltip>
          <Popconfirm title={`Xóa lịch bận ${r.employeeName} ngày ${fmtViDate(r.workDate)}?`} okText="Xóa" cancelText="Không"
            okButtonProps={{ danger: true }} onConfirm={() => onDelete(r)}>
            <Tooltip title="Xóa"><Button size="small" danger icon={<DeleteOutlined />} /></Tooltip>
          </Popconfirm>
        </Space>
      ),
    }] : []),
  ]

  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">Lịch bận nhân viên{store ? ` · Store ${store}` : ''}</div>
          <h1 className="action-title">
            {total === undefined
              ? 'Lịch bận theo tuần'
              : `${total} dòng bận · ${employeesBusy} nhân viên · tuần ${fmtViDate(weekMonday)} – ${fmtViDate(weekSunday)}`}
          </h1>
          <div className="sub">
            "Bận từ / Bận đến" là giờ bận · bận cả ngày (hoặc AL = nghỉ phép) thì không xếp ca · nhân viên không có dòng = rảnh cả tuần ·
            file Excel để trống cả Bận từ và Bận đến = rảnh ngày đó · 1 ngày bận 2 khung giờ (vd 06:00–11:00 và 16:00–22:00) = nhập 2 dòng
          </div>
        </div>
        <div className="filters">
          <StoreField value={store} stores={stores} onChange={(c) => { setStore(c); setPage(1) }} />
          <div className="field">
            <label>Tuần</label>
            <Space.Compact>
              <Button icon={<LeftOutlined />} onClick={() => setWeek(addDays(weekMonday, -7))} aria-label="Tuần trước" />
              <DatePicker picker="week" allowClear={false} style={{ width: 210 }} value={dayjs(weekMonday)}
                format={() => `${fmtViDate(weekMonday)} – ${fmtViDate(weekSunday)}`}
                onChange={(d) => d && setWeek(snapToMonday(d.format('YYYY-MM-DD')))} />
              <Button icon={<RightOutlined />} onClick={() => setWeek(addDays(weekMonday, 7))} aria-label="Tuần sau" />
            </Space.Compact>
          </div>
          <div className="field">
            <label aria-hidden>&nbsp;</label>
            <Space.Compact>
              <Button type={weekMonday === thisMonday ? 'primary' : 'default'} onClick={() => setWeek(thisMonday)}>Tuần này</Button>
              <Button type={weekMonday === nextMonday ? 'primary' : 'default'} onClick={() => setWeek(nextMonday)}>Tuần sau</Button>
            </Space.Compact>
          </div>
        </div>
      </div>

      <div className="input-toolbar">
        <SearchSuggest compact value={searchInput} onChange={setSearchInput}
          onSearch={(text) => { setSearch(text); setPage(1) }}
          fetchOptions={async (text) =>
            store
              ? (await availabilityApi.listEmployeeAvailabilityPicks(store, weekMonday, text)).slice(0, 8).map((p) => ({
                  value: String(p.employeeNumber),
                  label: `${p.employeeNumber} — ${p.fullName}${p.source === 'borrowed' ? ` · mượn từ ${p.homePlantCode ?? '?'}` : ''}`,
                }))
              : []
          }
          queryKey={['availability', store, weekMonday]} placeholder="Tìm tên hoặc Employee ID..." style={{ maxWidth: 380 }} />
        <Space wrap>
          <Button icon={<DownloadOutlined />} disabled={!store} loading={exporting} onClick={() => void onExport()}>Xuất Excel</Button>
          {canManage && (
            <>
              <Button icon={<UploadOutlined />} disabled={!store} loading={importing} onClick={() => importRef.current?.click()}>
                Nhập lịch bận tuần {ddmm(weekMonday)} – {ddmm(weekSunday)}
              </Button>
              <input ref={importRef} type="file" accept=".xlsx,.xlsm" hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f) }} />
              <Button type="primary" icon={<PlusOutlined />} disabled={!store} onClick={() => { setEditing(null); setModalOpen(true) }}>
                Thêm lịch bận
              </Button>
            </>
          )}
        </Space>
      </div>
      {weekMonday < thisMonday && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }}
          message={`Đang xem tuần đã qua (${fmtViDate(weekMonday)} – ${fmtViDate(weekSunday)}). Lịch bận nhập vào tuần này không dùng cho lịch tuần sau.`} />
      )}
      {result && (
        <ImportResultAlert result={result} onClose={() => setResult(null)}
          extra={`tuần ${fmtViDate(weekMonday)} – ${fmtViDate(weekSunday)}`} />
      )}

      <div className="card">
        <Table<EmployeeAvailabilitySlotListItemDto> size="small" rowKey="id" columns={columns} dataSource={items}
          loading={weekQuery.isFetching} scroll={{ x: 800 }}
          locale={{ emptyText: store ? 'Không có lịch bận trong tuần (nhân viên không có dòng = rảnh cả tuần)' : 'Chọn cửa hàng để xem lịch bận' }}
          pagination={{
            current: page, pageSize, total: total ?? 0, showSizeChanger: true, pageSizeOptions: [20, 50, 100],
            showTotal: (n) => `${n} dòng`, onChange: (p, s) => { setPage(s !== pageSize ? 1 : p); setPageSize(s) },
          }} />
      </div>

      <EmployeeAvailabilityFormModal
        open={modalOpen}
        weekDate={weekMonday}
        plantCode={store}
        editing={editing}
        onClose={() => {
          setModalOpen(false)
          setEditing(null)
        }}
        onSaved={() => void qc.invalidateQueries({ queryKey: ['employee-availability'] })}
      />
    </main>
  )
}
