// Cấu hình cửa hàng: one row per store of the user (TCPH target, opening / closing staff, buffers, closed days).
// Same layout as Kỹ năng nhân viên: header, buttons, import result, table card.
import { DownloadOutlined, EditOutlined, EyeOutlined, UploadOutlined } from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, Space, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useRef, useState } from 'react'
import { ImportResultAlert, type ImportResult, saveBlob } from '../../shared/components/ImportResultAlert'
import { SearchSuggest } from '../../shared/components/SearchSuggest'
import { useAuth } from '../auth/AuthContext'
import { PermissionCodes, WEEKDAY_LABELS } from '../../shared/api/types'
import type { StoreConfigListItemDto } from '../../shared/api/types'
import * as storeConfigApi from './api'
import { StoreConfigFormModal } from './StoreConfigFormModal'

function fmtNum(value: number | null | undefined, digits = 2) {
  if (value == null) return '—'
  return Number.isInteger(value) ? String(value) : value.toFixed(digits)
}

export function StoreConfigPage() {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const { hasPermission } = useAuth()
  const canManage = hasPermission(PermissionCodes.StoreConfigManage)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingStoreId, setEditingStoreId] = useState<number | null>(null)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const importFileRef = useRef<HTMLInputElement>(null)

  const listQuery = useQuery({
    queryKey: ['store-configs', page, pageSize, search],
    queryFn: () => storeConfigApi.listStoreConfigsPaged(page, pageSize, search),
  })
  const items = listQuery.data?.items ?? []
  const total = listQuery.data?.total
  const configured = items.filter((r) => r.isConfigured).length

  async function onExport() {
    setExporting(true)
    try {
      const { blob, fileName } = await storeConfigApi.exportStoreConfigsExcel()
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
      const r = await storeConfigApi.importStoreConfigsExcel(file)
      setResult(r)
      if (!r.failed) message.success(`Đã cập nhật ${r.created + r.updated} cửa hàng`)
      await qc.invalidateQueries({ queryKey: ['store-configs'] })
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Import thất bại')
    } finally {
      setImporting(false)
      if (importFileRef.current) importFileRef.current.value = ''
    }
  }

  const num = (title: string, key: keyof StoreConfigListItemDto, digits = 0, width = 110): ColumnsType<StoreConfigListItemDto>[number] => ({
    title, dataIndex: key, width, align: 'center', render: (v: number | null) => fmtNum(v, digits),
  })

  const columns: ColumnsType<StoreConfigListItemDto> = [
    {
      title: 'Cửa hàng', dataIndex: 'storeName', width: 260,
      render: (v: string, r) => <><b>{v}</b><div className="roster-emp-meta">{r.storeCode}</div></>,
    },
    num('TCPH target', 'tcphTarget', 2),
    num('Người mở cửa', 'openStaff'),
    num('Người đóng cửa', 'closeStaff'),
    num('Tối thiểu / giờ', 'minStaffPerSlot'),
    num('Trước giờ mở (phút)', 'beforeOpenMin', 0, 130),
    num('Sau giờ đóng (phút)', 'afterCloseMin', 0, 130),
    {
      title: 'Ngày đóng cửa', dataIndex: 'closedWeekdays', width: 130,
      render: (v: number[] | null) => (v?.length ? v.map((d) => WEEKDAY_LABELS[d]).join(', ') : '—'),
    },
    {
      title: 'Trạng thái', dataIndex: 'isConfigured', width: 130,
      render: (v: boolean) => <Tag color={v ? 'green' : 'default'}>{v ? 'Đã cấu hình' : 'Chưa cấu hình'}</Tag>,
    },
    {
      title: '', key: 'edit', width: 60, align: 'right',
      render: (_: unknown, r) => (
        <Tooltip title={canManage ? 'Sửa' : 'Xem'}>
          <Button size="small" icon={canManage ? <EditOutlined /> : <EyeOutlined />}
            onClick={() => { setEditingStoreId(r.storeId); setModalOpen(true) }} />
        </Tooltip>
      ),
    },
  ]

  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">Cấu hình cửa hàng</div>
          <h1 className="action-title">
            {total === undefined ? 'Thông số xếp lịch theo cửa hàng' : `${configured}/${items.length} cửa hàng trong trang đã cấu hình · ${total} cửa hàng`}
          </h1>
          <div className="sub">
            TCPH target dùng tính số người cần mỗi giờ (band tuần ±5%) · trước giờ mở / sau giờ đóng cửa là bội số 30 phút (store 24h = 0) ·
            ngày đóng cửa = không xếp ca
          </div>
        </div>
      </div>

      <div className="input-toolbar">
        <SearchSuggest compact value={searchInput} onChange={setSearchInput}
          onSearch={(text) => { setSearch(text.trim()); setPage(1) }}
          fetchOptions={async (text) =>
            (await storeConfigApi.listStoreConfigsPaged(1, 8, text)).items.map((s) => ({
              value: s.storeCode,
              label: `${s.storeCode} — ${s.storeName}`,
            }))
          }
          queryKey={['store-configs']} placeholder="Tìm mã hoặc tên cửa hàng..." style={{ maxWidth: 380 }} />
        <Space wrap>
          <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void onExport()}>Tải file mẫu (cấu hình hiện tại)</Button>
          {canManage && (
            <>
              <Button type="primary" icon={<UploadOutlined />} loading={importing} onClick={() => importFileRef.current?.click()}>
                Nhập cấu hình
              </Button>
              <input ref={importFileRef} type="file" accept=".xlsx,.xlsm" hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f) }} />
            </>
          )}
        </Space>
      </div>
      {result && <ImportResultAlert result={result} onClose={() => setResult(null)} />}

      <div className="card">
        <Table<StoreConfigListItemDto> size="small" rowKey="storeId" columns={columns} dataSource={items}
          loading={listQuery.isFetching} scroll={{ x: 1300 }} locale={{ emptyText: 'Không có cửa hàng' }}
          pagination={{
            current: page, pageSize, total: total ?? 0, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100],
            showTotal: (n) => `${n} cửa hàng`, onChange: (p, s) => { setPage(s !== pageSize ? 1 : p); setPageSize(s) },
          }} />
      </div>

      <StoreConfigFormModal
        open={modalOpen}
        storeId={editingStoreId}
        onClose={() => setModalOpen(false)}
        onSaved={() => void qc.invalidateQueries({ queryKey: ['store-configs'] })}
      />
    </main>
  )
}
