// Hover card on an employee (like Palexy): position, hour limits, week hours, paid hours / leave of the payroll period, skills.
import type { BoardEmployee } from '../../api/client'
import { fmt } from '../../lib/format'
import { dm, HOUR_LIMITS, STATIONS, topLevel } from '../../lib/rosterBoard'
import type { BoardRow } from './BoardTable'

type Props = { row: BoardRow; store: string; periodStart?: string; periodEnd?: string }

export function EmployeeHoverCard({ row, store, periodStart, periodEnd }: Props) {
  const lim = row.type === 'FT' ? HOUR_LIMITS.FT : HOUR_LIMITS.PT
  const sk: BoardEmployee | undefined = row.skill
  const top = topLevel(sk)
  const period = periodStart ? `${dm(periodStart)}–${dm(periodEnd)}` : ''
  const lines: [string, string][] = [
    ['Chức vụ', `${row.position} · ${row.type}${row.laborGroup && row.laborGroup !== 'Regular' ? ` · ${row.laborGroup}` : ''}`],
    ['Mã nhân viên', row.id],
    ...(row.home && row.home !== store ? [['Store gốc', `${row.home} (mượn về)`] as [string, string]] : []),
    ['Số giờ làm tối đa / ngày', `${lim.perDay} giờ`],
    ...(lim.perWeek ? [['Số giờ làm tối đa / tuần', `${lim.perWeek} giờ`] as [string, string]] : []),
    ['Số giờ làm trong tuần', `${fmt(row.weekHours, 1)}h · ${row.weekDays} ngày`],
  ]
  const pay: [string, string][] = period ? [
    [`Giờ được trả lương ${period}`, `${fmt(sk?.periodHours ?? 0, 1)}h (${sk?.periodDays ?? 0} ngày)`],
    [`Nghỉ có lương (AL) ${period}`, `${sk?.periodAlDays ?? 0} ngày`],
  ] : []
  return (
    <div className="rb-hover">
      {lines.map(([k, v]) => <div key={k} className="rb-hover-row"><span>{k}</span><b>{v}</b></div>)}
      {pay.length > 0 && <div className="rb-hover-sep" />}
      {pay.map(([k, v]) => <div key={k} className="rb-hover-row"><span>{k}</span><b>{v}</b></div>)}
      {pay.length > 0 && (
        <div className="rb-hover-note">
          Theo {sk?.periodWeeks ?? 0} tuần đã có lịch của store trong kỳ lương · nghỉ không lương chưa có dữ liệu
        </div>
      )}
      <div className="rb-hover-sep" />
      <div className="rb-hover-row"><span>Skill (Proficiency)</span><b>{top ? `Mức ${top}` : 'Chưa đánh giá'}</b></div>
      <div className="rb-hover-skills">
        {STATIONS.map((s) => {
          const v = sk?.[s.key] as number | null | undefined
          return <span key={s.key} className={`lv ${v ? `lv-${v}` : 'lv-none'}`} title={s.label}>{s.label.split(' ')[0]} {v ?? '—'}</span>
        })}
      </div>
      <div className="rb-hover-note">Bấm vào tên để xem / sửa hồ sơ, skill, lịch bận</div>
    </div>
  )
}
