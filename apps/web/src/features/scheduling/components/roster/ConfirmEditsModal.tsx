// "Xác nhận" of the draft shift edits: the server checked every rule on the edited roster (dry run); new breaches are
// listed first, then the ones the stored roster already had. The user goes back to fix them or saves anyway.
import { CheckCircleFilled, CloseCircleFilled, CloseOutlined, DeleteOutlined, WarningFilled } from '@ant-design/icons'
import { Alert, Button, Collapse, Modal, Popconfirm, Space, Spin, Table, Tag, Tooltip } from 'antd'
import type { ShiftCheckSummary, ShiftEditBatchResult, ShiftViolation } from '../../api/client'
import { ddmm, fmt } from '../../lib/format'

export type DraftChange = { key: string; name: string; date: string; weekday?: string; from: string; to: string }

type Props = {
  open: boolean
  onClose: () => void
  checking: boolean
  saving: boolean
  result: ShiftEditBatchResult | null
  error?: string | null
  changes: DraftChange[]
  onSave: () => void
  /** drop one unsaved change (the rules are checked again) */
  onRemove: (key: string) => void
  /** drop every unsaved change */
  onClear: () => void
}

const ERR = 'Lỗi'

function ViolationTable({ rows }: { rows: ShiftViolation[] }) {
  return (
    <Table<ShiftViolation> size="small" pagination={false} rowKey={(v, i) => `${v.rule}-${v.message}-${i}`} dataSource={rows}
      scroll={{ y: 280 }}
      columns={[
        { title: 'Mức', dataIndex: 'severity', width: 92,
          render: (s: string) => <Tag color={s === ERR ? 'red' : 'gold'} style={{ marginInlineEnd: 0 }}>{s}</Tag> },
        { title: 'Ràng buộc', dataIndex: 'rule', width: 170, render: (r: string) => <b>{r}</b> },
        { title: 'Chi tiết', dataIndex: 'message' },
      ]} />
  )
}

function Delta({ label, a, b, d = 1, unit = '', good }: { label: string; a?: number | null; b?: number | null; d?: number; unit?: string;
  good?: (v: number) => boolean }) {
  const bad = b != null && good ? !good(b) : false
  return (
    <div className="ce-delta">
      <span>{label}</span>
      <b className={bad ? 'bad' : ''}>{fmt(a, d)}{unit} → {fmt(b, d)}{unit}</b>
    </div>
  )
}

function Summary({ before, after }: { before?: ShiftCheckSummary | null; after?: ShiftCheckSummary | null }) {
  if (!before || !after) return null
  const lo = after.tcphMin ?? 0
  const hi = after.tcphMax ?? Infinity
  return (
    <div className="ce-summary">
      <Delta label={`TCPH tuần (khung ${fmt(after.tcphMin, 2)}–${fmt(after.tcphMax, 2)})`} a={before.tcph} b={after.tcph} d={2}
        good={(v) => v >= lo - 1e-9 && v <= hi + 1e-9} />
      <Delta label="Giờ công tuần" a={before.laborHours} b={after.laborHours} unit="h" />
      <Delta label="Thiếu người so với nhu cầu" a={before.staffGapHours} b={after.staffGapHours} unit=" giờ-người"
        good={(v) => v <= (before.staffGapHours ?? 0) + 1e-9} />
    </div>
  )
}

export function ConfirmEditsModal({ open, onClose, checking, saving, result, error, changes, onSave, onRemove, onClear }: Props) {
  const fresh = result?.violations.filter((v) => v.isNew) ?? []
  const old = result?.violations.filter((v) => !v.isNew) ?? []
  const errs = fresh.filter((v) => v.severity === ERR).length
  const warns = fresh.length - errs
  return (
    <Modal open={open} onCancel={saving ? undefined : onClose} width={860} maskClosable={false} destroyOnHidden
      title={`Xác nhận ${changes.length} thay đổi ca`}
      footer={
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <Popconfirm title="Xóa tất cả thay đổi chưa lưu?" description="Lịch trở về như đang lưu." okText="Xóa" cancelText="Không"
            okButtonProps={{ danger: true }} onConfirm={onClear}>
            <Button danger type="text" icon={<DeleteOutlined />} disabled={saving}>Xóa tất cả thay đổi</Button>
          </Popconfirm>
          <Space>
            <Button onClick={onClose} disabled={saving}>Quay lại sửa</Button>
            <Button type="primary" danger={errs > 0} loading={saving} disabled={checking || !result} onClick={onSave}>
              {errs > 0 ? `Vẫn lưu (${errs} lỗi)` : 'Lưu xuống hệ thống'}
            </Button>
          </Space>
        </Space>
      }>
      {checking ? (
        <div className="ce-loading"><Spin /> <span>Đang kiểm tra ràng buộc của lịch sau khi sửa…</span></div>
      ) : error ? (
        <Alert type="error" showIcon message="Không kiểm tra được thay đổi" description={error} />
      ) : result && (
        <div className="ce-body">
          {errs > 0 ? (
            <Alert type="error" showIcon icon={<CloseCircleFilled />}
              message={`Thay đổi tạo ra ${errs} lỗi${warns ? ` và ${warns} cảnh báo` : ''} mới`}
              description="Kiểm tra lại các ca bên dưới. Có thể quay lại sửa, hoặc vẫn lưu nếu đã trao đổi với quản lý." />
          ) : warns > 0 ? (
            <Alert type="warning" showIcon icon={<WarningFilled />} message={`Không có lỗi mới, ${warns} cảnh báo mới`} />
          ) : (
            <Alert type="success" showIcon icon={<CheckCircleFilled />} message="Không có vi phạm mới so với lịch đang lưu" />
          )}
          {result.resolved > 0 && <div className="ce-resolved">✓ Thay đổi xử lý được {result.resolved} vi phạm của lịch cũ.</div>}

          <Summary before={result.before} after={result.after} />

          {fresh.length > 0 && (
            <>
              <h4 className="ce-h">Vi phạm mới do thay đổi ({fresh.length})</h4>
              <ViolationTable rows={fresh} />
            </>
          )}

          <Collapse size="small" ghost className="ce-collapse" defaultActiveKey={['changes']} items={[
            { key: 'changes', label: `Các ca đã sửa (${changes.length})`, children: (
              <ul className="ce-changes">
                {changes.map((c) => (
                  <li key={c.key}>
                    <span><b>{c.name}</b> · {c.weekday} {ddmm(c.date)}: <span className="from">{c.from}</span> → <span className="to">{c.to}</span></span>
                    <Tooltip title="Xóa thay đổi này (trở về ca đang lưu) và kiểm tra lại">
                      <Button size="small" type="text" danger icon={<CloseOutlined />} disabled={saving} onClick={() => onRemove(c.key)}
                        aria-label="Xóa thay đổi" />
                    </Tooltip>
                  </li>
                ))}
              </ul>
            ) },
            ...(old.length ? [{ key: 'old', label: `Vi phạm đã có từ trước, không do thay đổi này (${old.length})`, children: <ViolationTable rows={old} /> }] : []),
          ]} />
        </div>
      )}
    </Modal>
  )
}
