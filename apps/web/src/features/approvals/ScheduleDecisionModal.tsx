// Approve / send back one or several schedules (page Phê duyệt and Lịch làm việc).
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { App, Input, Modal } from 'antd'
import { useState } from 'react'
import { useI18n } from '../../shared/i18n/I18nContext'
import { type ScheduleApproval, approveSchedules, returnSchedules } from './api'

export type ScheduleDecision = { approve: boolean; items: ScheduleApproval[] }
type Props = { decision: ScheduleDecision | null; onClose: () => void; onDone?: () => void }

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const out = (a: ScheduleApproval) => a.cpch != null && (a.cpch < 8 || a.cpch > 10)

export function ScheduleDecisionModal({ decision, onClose, onDone }: Props) {
  const { t } = useI18n()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [note, setNote] = useState('')
  const close = () => { setNote(''); onClose() }
  const run = useMutation({
    mutationFn: (d: ScheduleDecision) => (d.approve ? approveSchedules : returnSchedules)(d.items, note),
    onSuccess: (r, d) => {
      if (r.done) message.success(d.approve ? t('Đã duyệt {n} lịch', { n: r.done }) : t('Đã trả lại {n} lịch', { n: r.done }))
      if (r.failed?.length) message.warning({ content: r.failed.join(' · '), duration: 8 })
      close()
      onDone?.()
      void qc.invalidateQueries({ queryKey: ['approvals'] })
      void qc.invalidateQueries({ queryKey: ['sched', 'approval'] })
    },
    onError: (e) => message.error((e as Error).message),
  })
  const items = decision?.items ?? []
  // what the approver should know before saying yes: none of it blocks the approval
  const flags = [
    { n: items.filter(out).length, label: 'lịch có CPCH ngoài 8–10' },
    { n: items.filter((x) => x.errorCount > 0).length, label: 'lịch còn lỗi quy tắc' },
    { n: items.filter((x) => x.isStale).length, label: 'lịch cũ, cần cập nhật' },
  ].filter((f) => f.n > 0)
  return (
    <Modal open={!!decision} onCancel={close} destroyOnHidden cancelText={t('Đóng')} confirmLoading={run.isPending}
      title={items.length === 1
        ? `${decision?.approve ? t('Duyệt lịch') : t('Trả lại lịch')} ${items[0].storeCode} · ${t('Tuần')} ${ddmm(items[0].weekStart)}`
        : `${decision?.approve ? t('Duyệt') : t('Trả lại')} ${items.length} ${t('lịch')}`}
      okText={decision?.approve ? t('Duyệt') : t('Trả lại')}
      okButtonProps={{ danger: !decision?.approve, disabled: !decision?.approve && !note.trim() }}
      onOk={() => decision && run.mutate(decision)}>
      {decision?.approve && flags.length > 0 && (
        <ul className="approval-flags">{flags.map((f) => <li key={f.label}>{f.n} {t(f.label)}</li>)}</ul>
      )}
      <Input.TextArea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
        placeholder={decision?.approve ? t('Ghi chú (không bắt buộc)') : t('Lý do trả lại, cửa hàng cần sửa gì (bắt buộc)')} />
    </Modal>
  )
}
