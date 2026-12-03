// Hover card on an employee (like Palexy): position, hour limits, week hours, paid hours / leave of the payroll period, skills.
import type { BoardEmployee } from '../../api/client'
import { fmt } from '../../lib/format'
import { dm, HOUR_LIMITS, STATIONS, topLevel } from '../../lib/rosterBoard'
import type { BoardRow } from './BoardTable'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = { row: BoardRow; store: string; periodStart?: string; periodEnd?: string }

export function EmployeeHoverCard({ row, store, periodStart, periodEnd }: Props) {
  const { t } = useI18n()
  const lim = row.type === 'FT' ? HOUR_LIMITS.FT : HOUR_LIMITS.PT
  const sk: BoardEmployee | undefined = row.skill
  const top = topLevel(sk)
  const period = periodStart ? `${dm(periodStart)}–${dm(periodEnd)}` : ''
  const lines: [string, string][] = [
    [t('Chức vụ'), `${row.position} · ${row.type}${row.laborGroup && row.laborGroup !== 'Regular' ? ` · ${row.laborGroup}` : ''}`],
    [t('Mã nhân viên'), row.id],
    ...(row.home && row.home !== store ? [[t('Store gốc'), t('{s} (mượn về)', { s: row.home })] as [string, string]] : []),
    [t('Số giờ làm tối đa / ngày'), t('{n} giờ', { n: lim.perDay })],
    ...(lim.perWeek ? [[t('Số giờ làm tối đa / tuần'), t('{n} giờ', { n: lim.perWeek })] as [string, string]] : []),
    [t('Số giờ làm trong tuần'), `${fmt(row.weekHours, 1)}h · ${t('{n} ngày', { n: row.weekDays })}`],
  ]
  const pay: [string, string][] = period ? [
    [t('Giờ được trả lương {p}', { p: period }), `${fmt(sk?.periodHours ?? 0, 1)}h (${t('{n} ngày', { n: sk?.periodDays ?? 0 })})`],
    [t('Nghỉ có lương (AL) {p}', { p: period }), t('{n} ngày', { n: sk?.periodAlDays ?? 0 })],
  ] : []
  return (
    <div className="rb-hover">
      {lines.map(([k, v]) => <div key={k} className="rb-hover-row"><span>{k}</span><b>{v}</b></div>)}
      {pay.length > 0 && <div className="rb-hover-sep" />}
      {pay.map(([k, v]) => <div key={k} className="rb-hover-row"><span>{k}</span><b>{v}</b></div>)}
      {pay.length > 0 && (
        <div className="rb-hover-note">
          {t('Theo {n} tuần đã có lịch của store trong kỳ lương · nghỉ không lương chưa có dữ liệu', { n: sk?.periodWeeks ?? 0 })}
        </div>
      )}
      <div className="rb-hover-sep" />
      <div className="rb-hover-row"><span>{t('Kỹ năng')}</span><b>{top ? t('Mức {n}', { n: top }) : t('Chưa đánh giá')}</b></div>
      <div className="rb-hover-skills">
        {STATIONS.map((s) => {
          const v = sk?.[s.key] as number | null | undefined
          return <span key={s.key} className={`lv ${v ? `lv-${v}` : 'lv-none'}`} title={s.label}>{s.label.split(' ')[0]} {v ?? '—'}</span>
        })}
      </div>
      <div className="rb-hover-note">{t('Bấm vào tên để xem / sửa hồ sơ, kỹ năng, lịch bận')}</div>
    </div>
  )
}
