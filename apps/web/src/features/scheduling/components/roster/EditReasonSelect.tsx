// Reason of a manual shift edit (pilot 18-Dec-2026): every edit needs one before "Lưu xuống hệ thống";
// reasons with needsNote (Khác, Lịch xếp sai quy định) also need a note. List = sched.edit_reason (GET /edit-reasons).
import { Select } from 'antd'
import type { EditReason, ShiftEditRequest } from '../../api/client'
import { useI18n } from '../../../../shared/i18n/I18nContext'

/** What is still missing on one draft: null = ready to save. */
export function reasonMissing(x: Pick<ShiftEditRequest, 'reasonCode' | 'note'>, reasons: EditReason[]): 'reason' | 'note' | null {
  const r = reasons.find((o) => o.code === x.reasonCode)
  if (!r) return 'reason'
  return r.needsNote && !(x.note ?? '').trim() ? 'note' : null
}

export function EditReasonSelect({ value, onChange, reasons, disabled, size, status, style }: {
  value?: string | null
  onChange: (code: string) => void
  reasons: EditReason[]
  disabled?: boolean
  size?: 'small' | 'middle'
  status?: 'error'
  style?: React.CSSProperties
}) {
  const { t } = useI18n()
  return (
    <Select
      value={value ?? undefined}
      onChange={onChange}
      disabled={disabled}
      size={size}
      status={status}
      style={{ minWidth: 260, ...style }}
      placeholder={t('Chọn lý do sửa')}
      showSearch
      optionFilterProp="label"
      options={reasons.map((r) => ({ value: r.code, label: t(r.label) }))}
    />
  )
}
