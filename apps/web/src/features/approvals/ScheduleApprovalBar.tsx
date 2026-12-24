// Lịch làm việc: approval state of the shown schedule. AM / OM approve or send it back here (same action as page Phê duyệt);
// a SM only sees the state. Any change after the decision puts the schedule back to "Chờ AM duyệt".
import { CheckOutlined, RollbackOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { Button, Tag } from 'antd'
import { useState } from 'react'
import { useI18n } from '../../shared/i18n/I18nContext'
import { SCHEDULE_STATUS, listScheduleApprovals } from './api'
import { type ScheduleDecision, ScheduleDecisionModal } from './ScheduleDecisionModal'

type Props = { store: string; week: string; canApprove: boolean; hasDrafts: boolean }

export function ScheduleApprovalBar({ store, week, canApprove, hasDrafts }: Props) {
  const { t } = useI18n()
  const [decision, setDecision] = useState<ScheduleDecision | null>(null)
  // key under 'sched': refetched with the schedule after every edit / update / new run
  const q = useQuery({ queryKey: ['sched', 'approval', store, week], queryFn: () => listScheduleApprovals({ store, week }) })
  const a = q.data?.[0]
  if (!a) return null
  const st = SCHEDULE_STATUS[a.status] ?? { label: a.status, color: 'default' }
  return (
    <div className={`rb-approval ${a.status.toLowerCase()}`}>
      <Tag color={st.color}>{t(st.label)}</Tag>
      <span className="rb-approval-text">
        {a.status === 'Pending'
          ? a.lastDecision
            ? t('Lịch đã thay đổi sau lần duyệt / trả lại gần nhất ({by}, {at})', { by: a.decidedBy, at: a.decidedAt })
            : t('Lịch chưa được AM / OM duyệt')
          : `${a.decidedBy} · ${a.decidedAt}`}
        {a.status !== 'Pending' && a.decisionNote && <> · “{a.decisionNote}”</>}
      </span>
      {canApprove && (
        <span className="rb-approval-actions">
          {a.status !== 'Approved' && (
            <Button size="small" type="primary" icon={<CheckOutlined />} disabled={hasDrafts}
              onClick={() => setDecision({ approve: true, items: [a] })}>{t('Duyệt lịch')}</Button>
          )}
          {a.status !== 'Returned' && (
            <Button size="small" icon={<RollbackOutlined />} disabled={hasDrafts}
              onClick={() => setDecision({ approve: false, items: [a] })}>{t('Trả lại')}</Button>
          )}
        </span>
      )}
      <ScheduleDecisionModal decision={decision} onClose={() => setDecision(null)} />
    </div>
  )
}
