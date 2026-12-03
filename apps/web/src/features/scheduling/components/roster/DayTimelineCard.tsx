// "Ai làm lúc nào" popup for one day (opened from a day header of Roster tuần): forecast TC per hour + one bar per employee.
import { Modal } from 'antd'
import type { DaySummary, HourCoverage, RosterDay, ScheduleWeek } from '../../api/client'
import { DayTabs, Timeline, timelineSubtitle } from '../overview/Timeline'
import { plh } from '../../theme/tokens'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = {
  week: ScheduleWeek
  days: DaySummary[]
  day: DaySummary
  roster: RosterDay[]
  hourly: HourCoverage[]
  onSelect: (date: string) => void
  onClose: () => void
}

const GROUP_EDGE: [string, string][] = [
  ['Manager', '#035F1D'], ['FT', '#185FA5'], ['PT', '#B4561F'], ['NSO Training', '#5F5E5A'], ['Hỗ trợ', '#534AB7'],
]

export function DayTimelineCard({ week, days, day, roster, hourly, onSelect, onClose }: Props) {
  const { t } = useI18n()
  return (
    <Modal open onCancel={onClose} footer={null} width="min(1500px, 96vw)" centered destroyOnHidden
      title={<div><div className="card-title">{t('Ai làm lúc nào')}</div><div className="card-sub">{timelineSubtitle(day, roster, t)}</div></div>}>
    <section className="timeline-card">
      <div className="card-head">
        <DayTabs days={days} selected={day.workDate} onSelect={onSelect} />
      </div>
      <div className="legend" style={{ marginBottom: 10 }}>
        {GROUP_EDGE.map(([label, color]) => <span key={label}><i style={{ background: color }} />{t(label)}</span>)}
        <span><i style={{ background: plh.rust, width: 2 }} />{t('Giờ mở / đóng cửa')}</span>
      </div>
      <Timeline week={week} day={day} roster={roster} hourly={hourly} />
    </section>
    </Modal>
  )
}
