// "Ai làm lúc nào" popup for one day (opened from a day header of Roster tuần): forecast TC per hour + one bar per employee.
import { Modal } from 'antd'
import type { DaySummary, HourCoverage, RosterDay, ScheduleWeek } from '../../api/client'
import { DayTabs, Timeline, timelineSubtitle } from '../overview/Timeline'
import { plh } from '../../theme/tokens'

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
  ['Manager', '#035F1D'], ['FT', '#9A3F22'], ['PT', '#993556'], ['NSO Training', '#5F5E5A'], ['Hỗ trợ', '#185FA5'],
]

export function DayTimelineCard({ week, days, day, roster, hourly, onSelect, onClose }: Props) {
  return (
    <Modal open onCancel={onClose} footer={null} width="min(1500px, 96vw)" centered destroyOnHidden
      title={<div><div className="card-title">Ai làm lúc nào</div><div className="card-sub">{timelineSubtitle(day, roster)}</div></div>}>
    <section className="timeline-card">
      <div className="card-head">
        <DayTabs days={days} selected={day.workDate} onSelect={onSelect} />
      </div>
      <div className="legend" style={{ marginBottom: 10 }}>
        {GROUP_EDGE.map(([label, color]) => <span key={label}><i style={{ background: color }} />{label}</span>)}
        <span><i style={{ background: plh.rust, width: 2 }} />Giờ mở / đóng cửa</span>
      </div>
      <Timeline week={week} day={day} roster={roster} hourly={hourly} />
    </section>
    </Modal>
  )
}
