// "Ai làm lúc nào": one bar per shift of the selected day, axis from setup (opening - 30') to cleaning (closing + 30'),
// forecast TC per hour on top, then TC and cups by channel (sum of the two 30-min slots).
// The shift bar names the station from StationPlan, or from the same assign_people rule computed on read
// when the saved week has no station yet. A store with no proficiency chart stays unlabeled.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { BoardEmployee, DaySummary, HourCoverage, RosterDay, ScheduleWeek, SlotCoverage } from '../../api/client'
import { ddmm, fmt, hhmm, shortName, toMin } from '../../lib/format'
import { groupOf } from '../../lib/rosterBoard'
import { STATIONS } from '../../api/proficiency'
import { shiftStationPlans } from '../../lib/stations'
import { Pill } from '../Pill'
import { translate, useI18n } from '../../../../shared/i18n/I18nContext'

// bar colour = group, same colours as the Roster tuần group headers (Manager / FT / PT / NSO Training / Hỗ trợ)
const barClass = (r: RosterDay, store: string) => `tg-${groupOf(r, store)}`

const TL_DESIGN_WIDTH = 1000

// Engine codes (validation.skills.STATIONS). The bar uses the Proficiency Chart label, unchanged in VI and EN.
const STATION_CODE: Record<(typeof STATIONS)[number]['key'], string> = {
  teaCoffee: 'TEA_COFFEE',
  topping: 'TOPPING',
  bread: 'BREAD',
  cashier: 'CASHIER',
  lobby: 'LOBBY',
  presenter: 'PRESENTER',
}
const STATION_LABEL: Record<string, string> = Object.fromEntries(STATIONS.map((s) => [STATION_CODE[s.key], s.label]))

type ChannelHour = { tcIn: number | null; tcDel: number | null; cupsIn: number | null; cupsDel: number | null }

/** Hour = sum of the 30-min slots. A null channel TC or cup per TC stays null (em dash), never a guessed split. */
export function channelByHour(slots: SlotCoverage[], workDate: string): Map<number, ChannelHour> {
  type Acc = {
    tcIn: number; tcDel: number; cupsIn: number; cupsDel: number
    tcInOk: boolean; tcDelOk: boolean; cupsInOk: boolean; cupsDelOk: boolean
  }
  const acc = new Map<number, Acc>()
  for (const s of slots) {
    if (s.workDate !== workDate) continue
    const hour = Math.floor(s.slotStartMin / 60)
    let a = acc.get(hour)
    if (!a) {
      a = { tcIn: 0, tcDel: 0, cupsIn: 0, cupsDel: 0, tcInOk: true, tcDelOk: true, cupsInOk: true, cupsDelOk: true }
      acc.set(hour, a)
    }
    const take = (tc: number | null | undefined, cpt: number | null | undefined, tcKey: 'tcIn' | 'tcDel', cupKey: 'cupsIn' | 'cupsDel', okTc: 'tcInOk' | 'tcDelOk', okCup: 'cupsInOk' | 'cupsDelOk') => {
      if (tc == null) a![okTc] = false
      else a![tcKey] += tc
      if (tc == null || cpt == null) a![okCup] = false
      else a![cupKey] += tc * cpt
    }
    take(s.forecastTcInstore, s.cupPerTcInstore, 'tcIn', 'cupsIn', 'tcInOk', 'cupsInOk')
    take(s.forecastTcDelivery, s.cupPerTcDelivery, 'tcDel', 'cupsDel', 'tcDelOk', 'cupsDelOk')
  }
  const out = new Map<number, ChannelHour>()
  for (const [hour, a] of acc) {
    out.set(hour, {
      tcIn: a.tcInOk ? a.tcIn : null,
      tcDel: a.tcDelOk ? a.tcDel : null,
      cupsIn: a.cupsInOk ? a.cupsIn : null,
      cupsDel: a.cupsDelOk ? a.cupsDel : null,
    })
  }
  return out
}

/** Half-up integer for the hour cell. The ratio itself is never rounded for display. */
const fmtInt = (v: number | null | undefined) =>
  v == null || Number.isNaN(v) ? '—' : fmt(Math.round(v), 0)

/** Combo on the shift bar. "CASHIER,BREAD" -> "Cashier, Bread prep". Null when the slot has no combo (under 2 people, or no chart). */
export function stationBarLabel(plan: string | null | undefined): { text: string; title: string } | null {
  if (!plan?.trim()) return null
  const parts = plan.split(';').map((p) => p.trim()).filter(Boolean).map((p) => {
    const [code, span] = p.split('@')
    const label = code.split(',').map((c) => STATION_LABEL[c.trim()] ?? c.trim()).join(', ')
    return { label, span }
  })
  if (!parts.length) return null
  const names = [...new Set(parts.map((p) => p.label))]
  const title = parts.map((p) => (p.span ? `${p.label} ${p.span}` : p.label)).join(' · ')
  return { text: names.join(' · '), title }
}

/** Station segments of one shift bar, placed on the time axis. Same names as the six Proficiency Chart skills;
 *  a person covering a combo shows "Cashier + Bread prep". Plan without a time span = the whole shift. */
export type StationSegment = { label: string; from: number; to: number; title: string }

export function stationSegments(plan: string | null | undefined, shiftStart: number, shiftEnd: number): StationSegment[] {
  if (!plan?.trim()) return []
  const toM = (v: string) => { const [h, m] = v.split(':').map(Number); return h * 60 + m }
  const out: StationSegment[] = []
  for (const p of plan.split(';').map((x) => x.trim()).filter(Boolean)) {
    const [code, span] = p.split('@')
    const label = code.split(',').map((c) => STATION_LABEL[c.trim()] ?? c.trim()).join(' + ')
    let from = shiftStart
    let to = shiftEnd
    if (span) {
      const [a, b] = span.split('-')
      from = toM(a)
      to = toM(b)
    }
    if (to <= from) continue
    out.push({ label, from, to, title: `${label} · ${hhmm(from)}–${hhmm(to)}` })
  }
  return out
}

function TimelineScaler({ children }: { children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState({ scale: 1, width: TL_DESIGN_WIDTH, height: 0 })

  useEffect(() => {
    const host = hostRef.current
    const inner = innerRef.current
    if (!host || !inner) return

    // wide screen: stretch to the full card width (bars are % based); narrow screen: shrink the 1000px design
    const update = () => {
      const w = host.clientWidth
      const width = w > TL_DESIGN_WIDTH ? w : TL_DESIGN_WIDTH
      const scale = w > 0 ? Math.min(1, w / TL_DESIGN_WIDTH) : 1
      const height = inner.offsetHeight * scale
      setFit((f) => (f.scale === scale && f.width === width && f.height === height ? f : { scale, width, height }))
    }

    update()
    const ro = new ResizeObserver(update)
    ro.observe(host)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [])

  return (
    <div ref={hostRef} className="tl-fit-host" style={{ height: fit.height > 0 ? fit.height : undefined }}>
      <div
        ref={innerRef}
        className="tl-fit-inner"
        style={{
          width: fit.width,
          transform: `scale(${fit.scale})`,
        }}
      >
        {children}
      </div>
    </div>
  )
}

function HourMarks({ hours, x, colW, className, label, hint, text, title }: {
  hours: HourCoverage[]
  x: (m: number) => string
  colW: number
  className?: string
  label: string
  hint: string
  text: (h: HourCoverage) => string
  title: (h: HourCoverage) => string
}) {
  return (
    <div className={`tl-count ${className ?? ''}`}>
      <em className="tl-lab" title={hint}>{label}</em>
      {hours.map((h) => (
        <span key={h.slot} style={{ left: x(h.slot * 60 + 30), maxWidth: `${colW * 0.92}%` }} title={title(h)}>{text(h)}</span>
      ))}
    </div>
  )
}

export function DayTabs({ days, selected, onSelect }: { days: DaySummary[]; selected: string; onSelect: (d: string) => void }) {
  const { t } = useI18n()
  return (
    <div className="day-tabs">
      {days.map((d) => {
        const c = d.hoursWithoutManager ? 'var(--rust)' : d.missingStaffHours ? '#e3a58c' : '#9DB97A'
        return (
          <button
            key={d.workDate}
            type="button"
            className={d.workDate === selected ? 'active' : ''}
            onClick={() => onSelect(d.workDate)}
            title={`${t(d.weekday)} · ${ddmm(d.workDate)}`}
          >
            <span className="day-tab-label">{t(d.weekday)}</span>
            <span className="day-tab-date">{ddmm(d.workDate)}</span>
            <span className="dot" style={{ background: c }} />
          </button>
        )
      })}
    </div>
  )
}

/** Editing hooks of the day popup: drag a bar to move it, drag its ends to resize, x to delete, drag an OFF name onto the chart. */
export type TimelineEdit = {
  canEdit: (employeeId: string, date: string) => boolean
  onSet: (employeeId: string, date: string, start: string, end: string) => void
  onOff: (employeeId: string, date: string) => void
}

const SNAP = 30

export function Timeline({ week, day, roster, hourly, slots = [], skills = [], edit }: {
  week: ScheduleWeek; day: DaySummary; roster: RosterDay[]; hourly: HourCoverage[]; slots?: SlotCoverage[]
  skills?: BoardEmployee[]; edit?: TimelineEdit
}) {
  const { t } = useI18n()
  const laneRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ id: string; s: number; e: number } | null>(null)
  const [chip, setChip] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const plans = useMemo(
    () => shiftStationPlans(roster, skills, week.storeCode, week.openingTime, week.closingTime),
    [roster, skills, week.storeCode, week.openingTime, week.closingTime],
  )
  const open = toMin(week.openingTime ?? '07:00')
  const close = toMin(week.closingTime ?? '22:00')
  const rows = roster
    .filter((r) => r.workDate === day.workDate && r.dayType === 'Làm' && r.startTime && r.endTime)
    .map((r) => {
      const s = toMin(r.startTime!)
      const e0 = toMin(r.endTime!)
      return { ...r, s, e: e0 <= s ? e0 + 1440 : e0 }
    })
    .sort((a, b) => a.s - b.s || a.e - b.e || a.employeeName.localeCompare(b.employeeName))
  const lo = Math.min(open - 30, ...rows.map((r) => r.s))
  const hi = Math.max(close + 30, ...rows.map((r) => r.e))
  const a0 = Math.floor(lo / 60) * 60
  const a1 = Math.ceil(hi / 60) * 60
  const span = a1 - a0
  const x = (m: number) => `${((m - a0) / span) * 100}%`
  const colW = (60 / span) * 100
  const hours = hourly.filter((h) => h.workDate === day.workDate).sort((a, b) => a.slot - b.slot)
  const channels = channelByHour(slots, day.workDate)
  const chOf = (h: HourCoverage) => channels.get(h.slot)
  // total cups of the hour = dine in + delivery; unknown when either channel has no cup per TC
  const cupsOf = (h: HourCoverage) => {
    const c = chOf(h)
    return c && c.cupsIn != null && c.cupsDel != null ? c.cupsIn + c.cupsDel : null
  }
  const maxVal = Math.max(1, ...hours.flatMap((h) => [h.forecastTc, cupsOf(h) ?? 0]))
  const totalCups = hours.every((h) => cupsOf(h) != null) && hours.length ? hours.reduce((s, h) => s + (cupsOf(h) ?? 0), 0) : null
  // TC / cups / cup per TC of the hour (cups ÷ TC; the ratio is shown with 2 decimals, never rounded before dividing)
  const pair = (tc: number | null | undefined, cups: number | null | undefined) =>
    `${fmtInt(tc)} / ${fmtInt(cups)} / ${tc && cups != null ? fmt(cups / tc, 2) : '—'}`
  const BAR_MAX = 64
  const chTitle = (h: HourCoverage) => {
    const c = chOf(h)
    if (!c) return `${h.timeSlot} · ${t('Chưa có số liệu 30 phút cho giờ này')}`
    const cupsMissing = (c.tcIn != null && c.cupsIn == null) || (c.tcDel != null && c.cupsDel == null)
    return `${h.timeSlot} · ${t('TC tại quầy {a} · TC Delivery {b} · ly tại quầy {c} · ly Delivery {d}', {
      a: fmtInt(c.tcIn), b: fmtInt(c.tcDel), c: fmtInt(c.cupsIn), d: fmtInt(c.cupsDel),
    })}` + (cupsMissing ? ` · ${t('Chưa có cup per TC, không tính số ly')}` : '')
  }
  const others = roster.filter((r) => r.workDate === day.workDate && r.dayType !== 'Làm' && r.dayType !== 'Ở store gốc')
  // no shift: grouped by reason (OFF tuần / OFF bận / OFF do đã đủ người ...)
  const offReason = (r: RosterDay) => r.offReason ?? (r.dayType === 'OFF' ? 'OFF tuần' : 'OFF do đã đủ người')
  const isOff = (r: RosterDay) => r.dayType === 'OFF' || r.dayType === 'Không xếp ca'
  // an OFF name can be dragged onto the chart when it is a spare person (OFF do đã đủ người) or a shift just deleted by hand
  const chipDraggable = (r: RosterDay) => !!edit && edit.canEdit(r.employeeId, r.workDate)
    && (offReason(r) === 'OFF do đã đủ người' || r.offReason === 'Chỉnh tay')
  const groups: [string, RosterDay[], 'neutral' | 'warn' | 'good' | 'bad'][] = [
    ['OFF tuần', others.filter((r) => isOff(r) && offReason(r) === 'OFF tuần'), 'neutral'],
    ['OFF bận', others.filter((r) => isOff(r) && offReason(r) === 'OFF bận'), 'bad'],
    ['OFF do đã đủ người', others.filter((r) => isOff(r) && offReason(r) === 'OFF do đã đủ người'), 'neutral'],
    ['OFF chỉnh tay', others.filter((r) => isOff(r) && r.offReason === 'Chỉnh tay'), 'neutral'],
    ['Store đóng cửa', others.filter((r) => isOff(r) && offReason(r) === 'Store đóng cửa'), 'neutral'],
    ['Nghỉ phép', others.filter((r) => r.dayType === 'Nghỉ phép'), 'warn'],
    ['Đi hỗ trợ', others.filter((r) => r.dayType === 'Đi hỗ trợ'), 'good'],
    ['Hoạt động ngoài quầy', others.filter((r) => r.dayType === 'Hoạt động'), 'good'],
  ]
  const gapSlots = (r: RosterDay) => (r.skillGapSlots ?? '').split(',').filter(Boolean).map(Number)
  // drag a shift: move (both ends) or resize one end, snapped to 30 minutes, kept inside the chart; saved as a draft on release
  const startDrag = (ev: ReactPointerEvent, r: { employeeId: string; workDate: string; s: number; e: number }, mode: 'move' | 'start' | 'end') => {
    if (!edit || !laneRef.current || ev.button !== 0) return
    ev.preventDefault()
    ev.stopPropagation()
    const perPx = span / laneRef.current.getBoundingClientRect().width
    const x0 = ev.clientX
    const calc = (cx: number) => {
      const dm = Math.round(((cx - x0) * perPx) / SNAP) * SNAP
      if (mode === 'move') {
        const k = Math.max(a0 - r.s, Math.min(a1 - r.e, dm))
        return { s: r.s + k, e: r.e + k }
      }
      if (mode === 'start') return { s: Math.max(a0, Math.min(r.s + dm, r.e - SNAP)), e: r.e }
      return { s: r.s, e: Math.min(a1, Math.max(r.e + dm, r.s + SNAP)) }
    }
    let last = { s: r.s, e: r.e }
    const move = (e: PointerEvent) => { last = calc(e.clientX); setDrag({ id: r.employeeId, ...last }) }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDrag(null)
      if (last.s !== r.s || last.e !== r.e) edit.onSet(r.employeeId, r.workDate, hhmm(last.s), hhmm(last.e))
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  // drop an OFF name on the chart: shift starts where it is dropped (FT / manager 8h, PT 4h), kept inside the chart
  const dropChip = (clientX: number) => {
    const id = chip
    setChip(null)
    const r = roster.find((x) => x.employeeId === id && x.workDate === day.workDate)
    if (!edit || !r || !laneRef.current) return
    const rect = laneRef.current.getBoundingClientRect()
    const len = (r.employmentType === 'FT' || groupOf(r, week.storeCode) === 'manager' ? 8 : 4) * 60
    let s = Math.round((a0 + ((clientX - rect.left) / rect.width) * span) / SNAP) * SNAP
    s = Math.max(a0, Math.min(s, a1 - len))
    edit.onSet(r.employeeId, r.workDate, hhmm(s), hhmm(s + len))
  }
  const cols = []
  for (let m = a0; m < a1; m += 60) cols.push(m)

  return (
    <>
      <div className="tl-wrap">
        <TimelineScaler>
        <div className="tl tl-designed">
          <div className="tl-axis">
            {[...cols, a1].map((m) => <span key={m} style={{ left: x(m) }}>{hhmm(m)}</span>)}
          </div>
          <div className={`tl-body${over ? ' drop-over' : ''}`}
            onDragOver={(ev) => { if (chip) { ev.preventDefault(); setOver(true) } }}
            onDragLeave={() => setOver(false)}
            onDrop={(ev) => { ev.preventDefault(); setOver(false); dropChip(ev.clientX) }}>
            <div className="tl-grid">
              {cols.map((m) => <div key={m} className={`col ${(m / 60) % 2 ? 'alt' : ''}`} style={{ left: x(m), width: `${colW}%` }} />)}
              <div className="closed" style={{ left: 0, width: x(open) }} />
              <div className="closed" style={{ left: x(close), right: 0 }} />
              <div className="mark" style={{ left: x(open) }}><b>{t('Mở cửa {t}', { t: week.openingTime })}</b></div>
              <div className="mark" style={{ left: x(close) }}><b>{t('Đóng cửa {t}', { t: week.closingTime })}</b></div>
            </div>
            <div className="tl-row fc">
              <div className="who"><b>{t('TC · Ly dự báo')}</b>
                <span>{totalCups == null ? t('bill / giờ · tổng {n}', { n: fmt(day.forecastTc) }) : t('tổng {n} TC · {c} ly', { n: fmt(day.forecastTc), c: fmt(totalCups) })}</span></div>
              <div className="lane" ref={laneRef}>
                {hours.map((h) => {
                  const cups = cupsOf(h)
                  const hTc = Math.max(2, Math.round((h.forecastTc / maxVal) * BAR_MAX))
                  const hCup = cups == null ? 0 : Math.max(2, Math.round((cups / maxVal) * BAR_MAX))
                  const w = colW * 0.36
                  const l0 = colW * 0.1
                  return (
                    <span key={h.slot}>
                      <div className={`fcbar ${h.isPeakHour ? 'peak' : ''}`} title={`${chTitle(h)} · TC ${fmt(h.forecastTc, 1)} · ${t('cần {n} người', { n: h.neededStaff })}`}
                        style={{ left: `calc(${x(h.slot * 60)} + ${l0}%)`, width: `${w}%`, height: hTc }} />
                      <span className="fcval" style={{ left: `calc(${x(h.slot * 60)} + ${l0 + w / 2}%)`, bottom: hTc + 5 }}>{fmt(h.forecastTc)}</span>
                      {cups != null && (
                        <>
                          <div className="fcbar cup" title={chTitle(h)}
                            style={{ left: `calc(${x(h.slot * 60)} + ${l0 + w + colW * 0.04}%)`, width: `${w}%`, height: hCup }} />
                          <span className="fcval cup" style={{ left: `calc(${x(h.slot * 60)} + ${l0 + w + colW * 0.04 + w / 2}%)`, bottom: hCup + 5 }}>{fmtInt(cups)}</span>
                        </>
                      )}
                    </span>
                  )
                })}
              </div>
            </div>
            <div className="tl-metrics">
              <HourMarks hours={hours} x={x} colW={colW} className="tl-in" label={t('Dine in · TC / ly / CPTC')} hint={t('Dine in: TC dự báo / số ly / cup per TC (= ly ÷ TC), tổng hai slot 30 phút')}
                text={(h) => pair(chOf(h)?.tcIn, chOf(h)?.cupsIn)} title={chTitle} />
              <HourMarks hours={hours} x={x} colW={colW} className="tl-del" label={t('Delivery · TC / ly / CPTC')} hint={t('Delivery: TC dự báo / số ly / cup per TC (= ly ÷ TC), tổng hai slot 30 phút')}
                text={(h) => pair(chOf(h)?.tcDel, chOf(h)?.cupsDel)} title={chTitle} />
            </div>
            {rows.length === 0 && <div className="tl-row"><div className="who" /><div className="lane" style={{ padding: 10, color: 'var(--muted)' }}>{t('Không có ca làm')}</div></div>}
            {rows.map((r) => {
              const plan = r.stationPlan?.trim() ? r.stationPlan : plans.get(`${r.employeeId}|${r.workDate}`)
              const station = stationBarLabel(plan)
              const live = drag?.id === r.employeeId ? drag : r
              const segs = drag?.id === r.employeeId ? [] : stationSegments(plan, r.s, r.e)
              const editable = !!edit && edit.canEdit(r.employeeId, r.workDate)
              return (
              <div key={r.employeeId} className="tl-row">
                <div className="who">
                  <b title={r.employeeName}>{gapSlots(r).length > 0 && <i className="skill-dot" title={t('Thiếu kỹ năng: {s}', { s: r.skillNote })} />}{r.employeeName}</b>
                  <span>{r.position} · {r.employmentType}{r.laborGroup !== 'Regular' ? ` · ${r.laborGroup}` : ''}{r.homeStore ? ` · ${t('mượn {s}', { s: r.homeStore })}` : ''}</span>
                </div>
                <div className="lane">
                  <div className={`bar ${barClass(r, week.storeCode)}${segs.length ? ' has-seg' : ''}${editable ? ' editable' : ''}${r.isDraft ? ' draft' : ''}${drag?.id === r.employeeId ? ' dragging' : ''}`}
                    style={{ left: x(live.s), width: `${((live.e - live.s) / span) * 100}%` }}
                    onPointerDown={editable ? (ev) => startDrag(ev, r, 'move') : undefined}
                    title={`${r.employeeName} · ${r.startTime}–${r.endTime} · ${t('mã ca {c}', { c: r.shiftCode ?? '—' })}${r.note ? ` · ${r.note}` : ''}`
                      + `${station ? ` · ${t('quầy {s}', { s: station.title })}` : ''}`
                      + `${r.skillNote ? ` · ${t('thiếu skill: {s}', { s: r.skillNote })}` : ''}`}>
                    {segs.length ? segs.map((g, i) => (
                      <span key={i} className="seg" title={g.title}
                        style={{ left: `${((g.from - r.s) / (r.e - r.s)) * 100}%`, width: `${((g.to - g.from) / (r.e - r.s)) * 100}%` }}>
                        <em>{g.label}</em>
                      </span>
                    )) : (
                      <>
                        <b>{shortName(r.employeeName)}</b>
                        {station && <span className="station">· {station.text}</span>}
                      </>
                    )}
                    <span className="t">{drag?.id === r.employeeId ? `${hhmm(live.s)}–${hhmm(live.e)}` : `${r.startTime}–${r.endTime}`} · {fmt((live.e - live.s) / 60)}h</span>
                    {r.shiftRole && <span className="tag">{r.shiftRole}</span>}
                    {editable && (
                      <>
                        <i className="h l" title={t('Kéo để đổi giờ vào ca')} onPointerDown={(ev) => startDrag(ev, r, 'start')} />
                        <i className="h r" title={t('Kéo để đổi giờ tan ca')} onPointerDown={(ev) => startDrag(ev, r, 'end')} />
                        <button type="button" className="del" title={t('Xóa ca (chuyển thành OFF)')}
                          onPointerDown={(ev) => ev.stopPropagation()} onClick={() => edit!.onOff(r.employeeId, r.workDate)}>×</button>
                      </>
                    )}
                  </div>
                  {gapSlots(r).map((h) => (
                    // red dot in the middle of each hour this employee stands at a mandatory station below level 3
                    <i key={h} className="skill-dot on-bar" style={{ left: x(h * 60 + 30) }} title={`${String(h).padStart(2, '0')}h · ${r.skillNote}`} />
                  ))}
                </div>
              </div>
              )
            })}
          </div>
          <div className="tl-count">
            <em className="tl-lab">{t('Xếp / cần')}</em>
            {hours.map((h) => (
              <span key={h.slot} style={{ left: x(h.slot * 60 + 30), color: h.status === 'Đủ người' ? 'var(--brand)' : h.status === 'Dư người' ? '#1f4b63' : 'var(--rust)' }}
                title={`${h.timeSlot} · ${t('xếp {a} / cần {b}', { a: h.scheduledStaff, b: h.neededStaff })}`}>
                {h.scheduledStaff}/{h.neededStaff}
              </span>
            ))}
          </div>
          <div className="tl-count tl-tcph">
            <em className="tl-lab">{week.demandMethod === 'cpch' ? 'CPCH' : 'TCPH'}</em>
            {hours.map((h) => {
              const cups = cupsOf(h)
              const isCpch = week.demandMethod === 'cpch'
              const v = isCpch ? cups : h.forecastTc
              return (
                <span key={h.slot} style={{ left: x(h.slot * 60 + 30) }}
                  title={`${h.timeSlot} · ${isCpch
                    ? t('Số ly dự báo {v} ÷ {n} người', { v: fmtInt(cups), n: h.scheduledStaff })
                    : t('TC dự báo {v} ÷ {n} người', { v: fmt(h.forecastTc, 1), n: h.scheduledStaff })}`}>
                  {h.scheduledStaff && v != null ? fmt(v / h.scheduledStaff, 1) : '—'}
                </span>
              )
            })}
          </div>
        </div>
        </TimelineScaler>
      </div>
      <div className="tl-off">
        {groups.filter(([, l]) => l.length).map(([label, list, tone]) => (
          <span key={label} style={{ display: 'contents' }}>
            <span className="lbl">{t(label)}</span>
            {list.map((r) => (
              <span key={r.employeeId} title={`${r.employeeName} · ${t(r.offReason ?? r.dayType)}${r.note ? ` · ${r.note}` : ''}`}
                className={chipDraggable(r) ? 'tl-chip' : undefined} draggable={chipDraggable(r)}
                onDragStart={(ev) => { setChip(r.employeeId); ev.dataTransfer.setData('text/plain', r.employeeId); ev.dataTransfer.effectAllowed = 'move' }}
                onDragEnd={() => { setChip(null); setOver(false) }}>
                <Pill tone={tone}>{shortName(r.employeeName)}{label === 'Đi hỗ trợ' && r.supportStore ? ` → ${r.supportStore}` : ''}</Pill>
              </span>
            ))}
          </span>
        ))}
      </div>
      {edit && <div className="tl-edit-hint">{t('Kéo thanh ca để đổi giờ (bước 30 phút), kéo hai đầu để đổi giờ vào / tan ca, bấm × để xóa ca. Kéo tên nhân viên OFF do đã đủ người lên biểu đồ để xếp ca (mặc định FT 8h, PT 4h).')}</div>}
    </>
  )
}

type T = (vi: string, params?: Record<string, string | number | null | undefined>) => string

export function timelineSubtitle(day: DaySummary, roster: RosterDay[], t: T = (vi, p) => translate('vi', vi, p), method?: string | null) {
  const n = roster.filter((r) => r.workDate === day.workDate && r.dayType === 'Làm').length
  const parts = [`${t(day.weekday)} ${ddmm(day.workDate)}`, t('{n} người đi làm', { n }),
    t('{h} giờ công', { h: fmt((day.regularHours ?? 0) + (day.trainingHours ?? 0) + (day.nsoHours ?? 0)) }), method === 'cpch' ? `CPCH ${fmt(day.cpch, 2)}` : `TCPH ${fmt(day.tcph, 2)}`]
  if (day.hoursWithoutManager) parts.push(t('{n} giờ không có quản lý', { n: day.hoursWithoutManager }))
  if (day.missingStaffHours) parts.push(t('thiếu {n} giờ-người', { n: day.missingStaffHours }))
  if (day.estLaborCost != null)
    parts.push(t('chi phí NS ước tính {v}', { v: t('{v} tr', { v: fmt(day.estLaborCost / 1e6, 1) }) })
      + (day.estLaborCostPct == null ? '' : ` (${fmt(day.estLaborCostPct, 1)}%)`))
  return parts.join(' · ')
}
