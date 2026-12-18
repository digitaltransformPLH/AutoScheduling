// "Xác nhận" of the draft shift edits: the server checked every rule on the edited roster (dry run); new breaches are
// listed first, then the ones the stored roster already had. The user goes back to fix them or saves anyway.
import { CheckCircleFilled, CloseCircleFilled, CloseOutlined, DeleteOutlined, WarningFilled } from '@ant-design/icons'
import { Alert, Button, Collapse, Input, Modal, Popconfirm, Space, Spin, Table, Tag, Tooltip } from 'antd'
import type { EditReason, ShiftCheckSummary, ShiftEditBatchResult, ShiftViolation } from '../../api/client'
import { EditReasonSelect, reasonMissing } from './EditReasonSelect'
import { ddmm, fmt } from '../../lib/format'
import { useI18n } from '../../../../shared/i18n/I18nContext'

export type DraftChange = { key: string; name: string; date: string; weekday?: string; from: string; to: string;
  reasonCode?: string | null; note?: string | null; group?: string | null }

/** Changes of one drag & drop (swap / move) are shown together with one reason; others one per row. */
function groupChanges(changes: DraftChange[]): DraftChange[][] {
  const out: DraftChange[][] = []
  const byGroup = new Map<string, DraftChange[]>()
  for (const c of changes) {
    if (!c.group) { out.push([c]); continue }
    const g = byGroup.get(c.group)
    if (g) g.push(c)
    else { const list = [c]; byGroup.set(c.group, list); out.push(list) }
  }
  return out
}

type Props = {
  open: boolean
  onClose: () => void
  checking: boolean
  saving: boolean
  result: ShiftEditBatchResult | null
  error?: string | null
  changes: DraftChange[]
  onSave: () => void
  /** TCPH after the edits is outside the band: saving sends them to an AM / OM instead */
  needsApproval?: boolean
  /** drop unsaved changes (one, or both days of a drag & drop); the rules are checked again */
  onRemove: (keys: string[]) => void
  /** drop every unsaved change */
  onClear: () => void
  /** reason of each change (required before saving) */
  reasons: EditReason[]
  onReason: (key: string, reasonCode: string, note?: string | null) => void
}

const ERR = 'Lỗi'

export function ViolationTable({ rows }: { rows: ShiftViolation[] }) {
  const { t } = useI18n()
  return (
    <Table<ShiftViolation> size="small" pagination={false} rowKey={(v, i) => `${v.rule}-${v.message}-${i}`} dataSource={rows}
      scroll={{ y: 280 }}
      columns={[
        { title: t('Mức'), dataIndex: 'severity', width: 92,
          render: (s: string) => <Tag color={s === ERR ? 'red' : 'gold'} style={{ marginInlineEnd: 0 }}>{t(s)}</Tag> },
        { title: t('Ràng buộc'), dataIndex: 'rule', width: 170, render: (r: string) => <b>{r}</b> },
        { title: t('Chi tiết'), dataIndex: 'message' },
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

export function Summary({ before, after }: { before?: ShiftCheckSummary | null; after?: ShiftCheckSummary | null }) {
  const { t } = useI18n()
  if (!before || !after) return null
  const lo = after.tcphMin ?? 0
  const hi = after.tcphMax ?? Infinity
  return (
    <div className="ce-summary">
      {after.method === 'cpch' && (
        <Delta label={t('CPCH tuần (khung {min}–{max})', { min: fmt(after.cpchMin, 2), max: fmt(after.cpchMax, 2) })} a={before.cpch} b={after.cpch} d={2}
          good={(v) => v >= (after.cpchMin ?? 0) - 1e-9 && v <= (after.cpchMax ?? Infinity) + 1e-9} />
      )}
      <Delta label={t('TCPH tuần (khung {min}–{max})', { min: fmt(after.tcphMin, 2), max: fmt(after.tcphMax, 2) })} a={before.tcph} b={after.tcph} d={2}
        good={(v) => v >= lo - 1e-9 && v <= hi + 1e-9} />
      <Delta label={t('Giờ công tuần')} a={before.laborHours} b={after.laborHours} unit="h" />
      <Delta label={t('Thiếu người so với nhu cầu')} a={before.staffGapHours} b={after.staffGapHours} unit={` ${t('giờ-người')}`}
        good={(v) => v <= (before.staffGapHours ?? 0) + 1e-9} />
    </div>
  )
}

export function ConfirmEditsModal({ open, onClose, checking, saving, result, error, changes, onSave, onRemove, onClear, needsApproval,
  reasons, onReason }: Props) {
  const { t } = useI18n()
  const rows = groupChanges(changes)
  const missing = rows.filter((g) => reasonMissing(g[0], reasons)).length
  const fresh = result?.violations.filter((v) => v.isNew) ?? []
  const old = result?.violations.filter((v) => !v.isNew) ?? []
  const errs = fresh.filter((v) => v.severity === ERR).length
  const warns = fresh.length - errs
  return (
    <Modal open={open} onCancel={saving ? undefined : onClose} width={860} maskClosable={false} destroyOnHidden
      title={t('Xác nhận {n} thay đổi ca', { n: changes.length })}
      footer={
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <Popconfirm title={t('Xóa tất cả thay đổi chưa lưu?')} description={t('Lịch trở về như đang lưu.')} okText={t('Xóa')} cancelText={t('Không')}
            okButtonProps={{ danger: true }} onConfirm={onClear}>
            <Button danger type="text" icon={<DeleteOutlined />} disabled={saving}>{t('Xóa tất cả thay đổi')}</Button>
          </Popconfirm>
          <Space>
            <Button onClick={onClose} disabled={saving}>{t('Quay lại sửa')}</Button>
            <Button type="primary" danger={errs > 0} loading={saving} disabled={checking || !result || missing > 0} onClick={onSave}>
              {needsApproval ? t('Gửi AM duyệt') : errs > 0 ? t('Vẫn lưu ({n} lỗi)', { n: errs }) : t('Lưu xuống hệ thống')}
            </Button>
          </Space>
        </Space>
      }>
      {checking ? (
        <div className="ce-loading"><Spin /> <span>{t('Đang kiểm tra ràng buộc của lịch sau khi sửa…')}</span></div>
      ) : error ? (
        <Alert type="error" showIcon message={t('Không kiểm tra được thay đổi')} description={error} />
      ) : result && (
        <div className="ce-body">
          {needsApproval && (
            <Alert type="warning" showIcon style={{ marginBottom: 10 }}
              message={result.after?.method === 'cpch'
                ? t('CPCH tuần sau khi sửa {a} nằm ngoài band {lo} – {hi}: cần AM duyệt', {
                  a: result.after?.cpch?.toFixed(2) ?? '—', lo: result.after?.cpchMin?.toFixed(2) ?? '—', hi: result.after?.cpchMax?.toFixed(2) ?? '—' })
                : t('TCPH tuần sau khi sửa {a} nằm ngoài band {lo} – {hi}: cần AM duyệt', {
                  a: result.after?.tcph?.toFixed(2) ?? '—', lo: result.after?.tcphMin?.toFixed(2) ?? '—', hi: result.after?.tcphMax?.toFixed(2) ?? '—' })}
              description={t('Bấm "Gửi AM duyệt": lịch chỉ đổi khi AM / OM duyệt ở trang Phê duyệt.')} />
          )}
          {errs > 0 ? (
            <Alert type="error" showIcon icon={<CloseCircleFilled />}
              message={warns ? t('Thay đổi tạo ra {e} lỗi và {w} cảnh báo mới', { e: errs, w: warns }) : t('Thay đổi tạo ra {e} lỗi mới', { e: errs })}
              description={t('Kiểm tra lại các ca bên dưới. Có thể quay lại sửa, hoặc vẫn lưu nếu đã trao đổi với quản lý.')} />
          ) : warns > 0 ? (
            <Alert type="warning" showIcon icon={<WarningFilled />} message={t('Không có lỗi mới, {n} cảnh báo mới', { n: warns })} />
          ) : (
            <Alert type="success" showIcon icon={<CheckCircleFilled />} message={t('Không có vi phạm mới so với lịch đang lưu')} />
          )}
          {result.resolved > 0 && <div className="ce-resolved">✓ {t('Thay đổi xử lý được {n} vi phạm của lịch cũ.', { n: result.resolved })}</div>}

          <Summary before={result.before} after={result.after} />

          {missing > 0 && (
            <Alert type="info" showIcon style={{ marginTop: 10 }}
              message={t('Chọn lý do sửa cho {n} ca ở mục "Các ca đã sửa" bên dưới để lưu.', { n: missing })} />
          )}

          {fresh.length > 0 && (
            <>
              <h4 className="ce-h">{t('Vi phạm mới do thay đổi ({n})', { n: fresh.length })}</h4>
              <ViolationTable rows={fresh} />
            </>
          )}

          <Collapse size="small" ghost className="ce-collapse" defaultActiveKey={['changes']} items={[
            { key: 'changes', label: t('Các ca đã sửa ({n})', { n: changes.length }), children: (
              <ul className="ce-changes">
                {rows.map((g) => { const c = g[0]; return (
                  <li key={c.key}>
                    {g.length > 1 && <span className="ce-pair">{t(g.every((x) => x.to !== t('OFF (Chỉnh tay)')) ? 'Đổi ca' : 'Chuyển ca')}:</span>}
                    {g.map((x) => (
                      <span key={x.key} className={g.length > 1 ? 'ce-line' : undefined}>
                        <b>{x.name}</b> · {x.weekday} {ddmm(x.date)}: <span className="from">{x.from}</span> → <span className="to">{x.to}</span>
                      </span>
                    ))}
                    <span className="ce-reason">
                      <EditReasonSelect size="small" value={c.reasonCode} reasons={reasons} disabled={saving}
                        status={reasonMissing(c, reasons) === 'reason' ? 'error' : undefined}
                        onChange={(code) => onReason(c.key, code, c.note)} />
                      {reasons.find((r) => r.code === c.reasonCode)?.needsNote && (
                        <Input size="small" value={c.note ?? ''} maxLength={200} disabled={saving} style={{ width: 220 }}
                          status={reasonMissing(c, reasons) === 'note' ? 'error' : undefined} placeholder={t('Ghi rõ lý do')}
                          onChange={(ev) => onReason(c.key, c.reasonCode!, ev.target.value)} />
                      )}
                    </span>
                    <Tooltip title={t('Xóa thay đổi này (trở về ca đang lưu) và kiểm tra lại')}>
                      <Button size="small" type="text" danger icon={<CloseOutlined />} disabled={saving} onClick={() => onRemove(g.map((x) => x.key))}
                        aria-label={t('Xóa thay đổi')} />
                    </Tooltip>
                  </li>
                ) })}
              </ul>
            ) },
            ...(old.length ? [{ key: 'old', label: t('Vi phạm đã có từ trước, không do thay đổi này ({n})', { n: old.length }), children: <ViolationTable rows={old} /> }] : []),
          ]} />
        </div>
      )}
    </Modal>
  )
}
