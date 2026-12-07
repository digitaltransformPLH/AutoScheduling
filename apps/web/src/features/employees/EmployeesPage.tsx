// Nhân viên + tab "Đi hỗ trợ" (secondment). Same layout as Kỹ năng nhân viên: header + store picker, buttons,
// import result, table card. Employees are never deleted by the engine side: "Xóa" is the platform's own action.
import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, SwapOutlined, UploadOutlined } from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, Popconfirm, Select, Space, Table, Tabs, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useRef, useState } from 'react'
import { ImportResultAlert, type ImportResult, saveBlob } from '../../shared/components/ImportResultAlert'
import { SearchSuggest } from '../../shared/components/SearchSuggest'
import { StoreField, useStoreFilter } from '../../shared/components/StoreField'
import { useAuth } from '../auth/AuthContext'
import type { EmployeeListItemDto, EmployeeSecondmentListItemDto } from '../../shared/api/types'
import { PermissionCodes } from '../../shared/api/types'
import * as storesApi from '../stores/api'
import * as employeesApi from './api'
import { EmployeeFormModal } from './EmployeeFormModal'
import { EmployeeSecondmentFormModal } from './EmployeeSecondmentFormModal'

type MainTab = 'employees' | 'secondments'

function fmtDt(iso: string) {
  try {
    return new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
  } catch {
    return iso
  }
}

function fmtDate(iso: string) {
  try {
    return new Date(iso).toLocaleDateString('vi-VN')
  } catch {
    return iso.slice(0, 10)
  }
}

const statusTag = (s: string) => <Tag color={s === 'Active' ? 'green' : 'default'}>{s}</Tag>

export function EmployeesPage() {
  const { message } = App.useApp()
  const { hasPermission } = useAuth()
  const canManage = hasPermission(PermissionCodes.EmployeeManage)
  const qc = useQueryClient()
  const { store: plantFilter, stores, setStore } = useStoreFilter(true)
  const [mainTab, setMainTab] = useState<MainTab>('employees')

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const importFileRef = useRef<HTMLInputElement>(null)

  const [secPage, setSecPage] = useState(1)
  const [secPageSize, setSecPageSize] = useState(20)
  const [secSearch, setSecSearch] = useState('')
  const [secSearchInput, setSecSearchInput] = useState('')
  const [secStatusFilter, setSecStatusFilter] = useState('')

  const [secondmentModalOpen, setSecondmentModalOpen] = useState(false)
  const [secondmentEmployee, setSecondmentEmployee] = useState<EmployeeListItemDto | null>(null)
  const [editingSecondment, setEditingSecondment] = useState<EmployeeSecondmentListItemDto | null>(null)

  // receiving store of a secondment: any active store, not only the user's own
  const allStoresQuery = useQuery({ queryKey: ['stores', 'all'], queryFn: () => storesApi.listAllStores() })
  const lookupsQuery = useQuery({ queryKey: ['employees', 'lookups'], queryFn: () => employeesApi.getEmployeeLookups() })

  const employeesQuery = useQuery({
    queryKey: ['employees', 'paged', page, pageSize, search, plantFilter],
    queryFn: () => employeesApi.listEmployeesPaged(page, pageSize, search, plantFilter || undefined),
    enabled: mainTab === 'employees',
  })
  const secondmentsQuery = useQuery({
    queryKey: ['employee-secondments', 'paged', secPage, secPageSize, secSearch, plantFilter, secStatusFilter],
    queryFn: () =>
      employeesApi.listEmployeeSecondmentsPaged(secPage, secPageSize, secSearch, plantFilter || undefined, secStatusFilter || undefined),
    enabled: mainTab === 'secondments',
  })

  const items = employeesQuery.data?.items ?? []
  const secItems = secondmentsQuery.data?.items ?? []
  const modalStores = stores.map((s) => ({ ...s, isActive: true }))

  const onStore = (code: string) => {
    setStore(code)
    setPage(1)
    setSecPage(1)
  }

  const employeeSuggest = async (text: string) =>
    (await employeesApi.listEmployeesPaged(1, 8, text, plantFilter || undefined)).items.map((e) => ({
      value: String(e.employeeNumber),
      label: `${e.employeeNumber} — ${e.fullName} · ${e.plantCode}`,
    }))
  const secondmentSuggest = async (text: string) => {
    const seen = new Set<number>()
    return (await employeesApi.listEmployeeSecondmentsPaged(1, 12, text, plantFilter || undefined, secStatusFilter || undefined)).items
      .filter((s) => !seen.has(s.employeeNumber) && seen.add(s.employeeNumber))
      .slice(0, 8)
      .map((s) => ({ value: String(s.employeeNumber), label: `${s.employeeNumber} — ${s.fullName} · ${s.homePlantCode} → ${s.receivingStoreCode}` }))
  }

  async function onExportExcel() {
    setExporting(true)
    try {
      const { blob, fileName } = await employeesApi.exportEmployeesExcel(plantFilter || undefined)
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
      const r = await employeesApi.importEmployeesExcel(file)
      setResult(r)
      if (!r.failed) message.success(`Đã import ${r.created + r.updated} nhân viên`)
      await qc.invalidateQueries({ queryKey: ['employees'] })
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Import thất bại')
    } finally {
      setImporting(false)
      if (importFileRef.current) importFileRef.current.value = ''
    }
  }

  async function onDelete(id: number) {
    try {
      await employeesApi.deleteEmployee(id)
      message.success('Đã xóa')
      await qc.invalidateQueries({ queryKey: ['employees'] })
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Lỗi')
    }
  }

  async function onCancelSecondment(row: EmployeeSecondmentListItemDto) {
    try {
      await employeesApi.cancelEmployeeSecondment(row.id)
      message.success('Đã hủy lịch đi hỗ trợ')
      await qc.invalidateQueries({ queryKey: ['employee-secondments'] })
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Lỗi')
    }
  }

  function onSavedSecondment() {
    void qc.invalidateQueries({ queryKey: ['employee-secondments'] })
    void qc.invalidateQueries({ queryKey: ['employees'] })
  }

  const employeeColumns: ColumnsType<EmployeeListItemDto> = [
    {
      title: 'Nhân viên', dataIndex: 'fullName', width: 260,
      render: (v: string, e) => <><b>{v}</b><div className="roster-emp-meta">{e.employeeNumber}</div></>,
    },
    { title: 'Cửa hàng', dataIndex: 'plantCode', width: 220, render: (v: string, e) => `${v}${e.plantName ? ` · ${e.plantName}` : ''}` },
    { title: 'Vị trí', dataIndex: 'position', width: 170 },
    { title: 'Loại hợp đồng', dataIndex: 'employmentType', width: 130 },
    { title: 'Labor group', dataIndex: 'laborGroup', width: 120 },
    { title: 'Trạng thái', dataIndex: 'status', width: 110, render: statusTag },
    ...(canManage ? [{
      title: '', key: 'actions', width: 130, align: 'right' as const,
      render: (_: unknown, e: EmployeeListItemDto) => (
        <Space size={4}>
          <Tooltip title="Sửa"><Button size="small" icon={<EditOutlined />} onClick={() => { setEditingId(e.id); setModalOpen(true) }} /></Tooltip>
          <Tooltip title="Đi hỗ trợ">
            <Button size="small" icon={<SwapOutlined />}
              onClick={() => { setSecondmentEmployee(e); setEditingSecondment(null); setSecondmentModalOpen(true) }} />
          </Tooltip>
          <Popconfirm title={`Xóa nhân viên ${e.fullName}?`} okText="Xóa" cancelText="Không" okButtonProps={{ danger: true }}
            onConfirm={() => onDelete(e.id)}>
            <Tooltip title="Xóa"><Button size="small" danger icon={<DeleteOutlined />} /></Tooltip>
          </Popconfirm>
        </Space>
      ),
    }] : []),
  ]

  const secondmentColumns: ColumnsType<EmployeeSecondmentListItemDto> = [
    {
      title: 'Nhân viên', dataIndex: 'fullName', width: 240,
      render: (v: string, r) => <><b>{v}</b><div className="roster-emp-meta">{r.employeeNumber}</div></>,
    },
    { title: 'Store gốc', dataIndex: 'homePlantCode', width: 200, render: (v: string, r) => `${v}${r.homePlantName ? ` · ${r.homePlantName}` : ''}` },
    {
      title: 'Store nhận', dataIndex: 'receivingStoreCode', width: 200,
      render: (v: string, r) => `${v}${r.receivingStoreName ? ` · ${r.receivingStoreName}` : ''}`,
    },
    { title: 'Từ ngày', dataIndex: 'startDate', width: 105, render: fmtDate },
    { title: 'Đến ngày', dataIndex: 'endDate', width: 105, render: fmtDate },
    { title: 'Trạng thái', dataIndex: 'status', width: 110, render: statusTag },
    { title: 'Cập nhật', dataIndex: 'updatedAt', width: 150, render: (v: string, r) => <span title={r.updatedBy}>{fmtDt(v)}</span> },
    ...(canManage ? [{
      title: '', key: 'actions', width: 90, align: 'right' as const,
      render: (_: unknown, r: EmployeeSecondmentListItemDto) => r.status === 'Active' && (
        <Space size={4}>
          <Tooltip title="Sửa">
            <Button size="small" icon={<EditOutlined />}
              onClick={() => { setSecondmentEmployee(null); setEditingSecondment(r); setSecondmentModalOpen(true) }} />
          </Tooltip>
          <Popconfirm title={`Hủy lịch đi hỗ trợ của ${r.fullName}?`} okText="Hủy lịch" cancelText="Không" okButtonProps={{ danger: true }}
            onConfirm={() => onCancelSecondment(r)}>
            <Tooltip title="Hủy"><Button size="small" danger icon={<DeleteOutlined />} /></Tooltip>
          </Popconfirm>
        </Space>
      ),
    }] : []),
  ]

  const total = employeesQuery.data?.total
  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">Nhân viên{plantFilter ? ` · Store ${plantFilter}` : ''}</div>
          <h1 className="action-title">
            {mainTab === 'employees'
              ? total === undefined ? 'Danh sách nhân viên' : `${total} nhân viên${plantFilter ? '' : ' (tất cả cửa hàng)'}`
              : 'Lịch đi hỗ trợ cửa hàng khác'}
          </h1>
          <div className="sub">
            {mainTab === 'employees'
              ? 'Nhân viên nghỉ việc chuyển trạng thái Inactive (engine chỉ xếp nhân viên Active) · Labor group NSO / Training: xếp ca 4h, ngoài TCPH'
              : 'Store gốc ghi "Đi hỗ trợ" (giờ công tính cho store nhận) · store nhận chỉ xếp ca những ngày được mượn · đổi sau khi tạo lịch thì lịch cần chạy lại'}
          </div>
        </div>
        <StoreField value={plantFilter} stores={stores} onChange={onStore} allowAll />
      </div>

      <Tabs activeKey={mainTab} onChange={(k) => setMainTab(k as MainTab)} style={{ marginBottom: 4 }}
        items={[{ key: 'employees', label: 'Danh sách nhân viên' }, { key: 'secondments', label: 'Đi hỗ trợ' }]} />

      {mainTab === 'employees' ? (
        <>
          <div className="input-toolbar">
            <SearchSuggest compact value={searchInput} onChange={setSearchInput}
              onSearch={(text) => { setSearch(text.trim()); setPage(1) }}
              fetchOptions={employeeSuggest} queryKey={['employees', plantFilter]} placeholder="Tìm tên, Employee ID..." style={{ maxWidth: 380 }} />
            <Space wrap>
              <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void onExportExcel()}>Xuất Excel</Button>
              {canManage && (
                <>
                  <Button icon={<UploadOutlined />} loading={importing} onClick={() => importFileRef.current?.click()}>Nhập Excel</Button>
                  <input ref={importFileRef} type="file" accept=".xlsx,.xlsm" hidden
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f) }} />
                  <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingId(null); setModalOpen(true) }}>Thêm nhân viên</Button>
                </>
              )}
            </Space>
          </div>
          {result && <ImportResultAlert result={result} onClose={() => setResult(null)} />}
          <div className="card">
            <Table<EmployeeListItemDto> size="small" rowKey="id" columns={employeeColumns} dataSource={items}
              loading={employeesQuery.isFetching} scroll={{ x: 1100 }} locale={{ emptyText: 'Không có nhân viên' }}
              pagination={{
                current: page, pageSize, total: total ?? 0, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100],
                showTotal: (n) => `${n} nhân viên`, onChange: (p, s) => { setPage(s !== pageSize ? 1 : p); setPageSize(s) },
              }} />
          </div>
        </>
      ) : (
        <>
          <div className="input-toolbar">
            <Space wrap style={{ flex: 1 }}>
              <SearchSuggest compact value={secSearchInput} onChange={setSecSearchInput}
                onSearch={(text) => { setSecSearch(text.trim()); setSecPage(1) }}
                fetchOptions={secondmentSuggest} queryKey={['secondments', plantFilter, secStatusFilter]}
                placeholder="Tìm tên, Employee ID, store..." style={{ width: 340 }} />
              <Select style={{ width: 170 }} value={secStatusFilter} onChange={(v) => { setSecStatusFilter(v); setSecPage(1) }}
                options={[{ value: '', label: 'Mọi trạng thái' }, { value: 'Active', label: 'Active' }, { value: 'Cancelled', label: 'Cancelled' }]} />
            </Space>
            <span className="input-hint">Thêm lịch đi hỗ trợ: nút <SwapOutlined /> ở tab Danh sách nhân viên</span>
          </div>
          <div className="card">
            <Table<EmployeeSecondmentListItemDto> size="small" rowKey="id" columns={secondmentColumns} dataSource={secItems}
              loading={secondmentsQuery.isFetching} scroll={{ x: 1100 }} locale={{ emptyText: 'Không có lịch đi hỗ trợ' }}
              pagination={{
                current: secPage, pageSize: secPageSize, total: secondmentsQuery.data?.total ?? 0, showSizeChanger: true,
                pageSizeOptions: [10, 20, 50, 100], showTotal: (n) => `${n} bản ghi`,
                onChange: (p, s) => { setSecPage(s !== secPageSize ? 1 : p); setSecPageSize(s) },
              }} />
          </div>
        </>
      )}

      {canManage && (
        <>
          <EmployeeFormModal
            open={modalOpen}
            employeeId={editingId}
            stores={modalStores}
            lookups={lookupsQuery.data}
            onClose={() => setModalOpen(false)}
            onSaved={() => void qc.invalidateQueries({ queryKey: ['employees'] })}
          />
          <EmployeeSecondmentFormModal
            open={secondmentModalOpen}
            employee={secondmentEmployee}
            secondment={editingSecondment}
            stores={allStoresQuery.data ?? modalStores}
            onClose={() => setSecondmentModalOpen(false)}
            onSaved={onSavedSecondment}
          />
        </>
      )}
    </main>
  )
}
