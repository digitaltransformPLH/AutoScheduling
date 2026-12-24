// Week totals above the board: row 1 dự báo / thực tế (TC, số ly, sales) + channel mix; row 2 giờ công and CPCH (lịch / target),
// COL %, số NV / giờ công FT-PT, % giờ dư / thiếu người, giờ thiếu quản lý.
import type { ReactNode } from 'react'
import { Tooltip } from 'antd'
import type { BoardDay, DaySummary, HourCoverage, ScheduleWeek, SlotCoverage } from '../../api/client'
import { ddmmyyyy, fmt, fmtMillion } from '../../lib/format'
import { staffingGap } from '../../lib/rosterBoard'
import type { BoardRow } from './BoardTable'
import { useI18n } from '../../../../shared/i18n/I18nContext'

import { CPCH_MAX, CPCH_MIN } from '../../lib/report'

type Props = { week: ScheduleWeek; days: DaySummary[]; board: BoardDay[]; hourly: HourCoverage[]; slots?: SlotCoverage[]; rows: BoardRow[] }

/** FT / PT theo hình thức làm việc (FT gồm quản lý); gồm Training và người mượn (giờ công tính cho store này).
 *  Giờ NSO không cộng vào đây, có card riêng [DECISION 24-Dec-2026]. */
function byType(rows: BoardRow[]) {
  const x = { ft: { n: 0, h: 0, mgr: 0, nso: 0, support: 0 }, pt: { n: 0, h: 0, mgr: 0, nso: 0, support: 0 } }
  for (const r of rows) {
    const k = r.type === 'FT' ? x.ft : x.pt
    k.n += 1
    if (r.group !== 'nso') k.h += r.weekHours
    if (r.group === 'manager') k.mgr += 1
    if (r.group === 'nso') k.nso += 1
    if (r.group === 'support') k.support += 1
  }
  return x
}

export function BoardSummary({ week, days, board, hourly, slots, rows }: Props) {
  const { t } = useI18n()
  const ty = byType(rows)
  const mix = (k: { mgr: number; nso: number; support: number }) =>
    [k.mgr && t('{n} quản lý', { n: k.mgr }), k.nso && t('{n} NSO', { n: k.nso }), k.support && t('{n} người hỗ trợ', { n: k.support })]
      .filter(Boolean).join(', ')
  const totalH = ty.ft.h + ty.pt.h
  const act = board.some((b) => b.actualTc !== null && b.actualTc !== undefined)
    ? board.reduce((a, b) => a + (b.actualTc ?? 0), 0)
    : null
  const cupsAct = board.some((b) => b.actualCups !== null && b.actualCups !== undefined) ? board.reduce((a, b) => a + (b.actualCups ?? 0), 0) : null
  const salesAct = board.some((b) => b.actualSales !== null && b.actualSales !== undefined) ? board.reduce((a, b) => a + (b.actualSales ?? 0), 0) : null
  const fc = week.forecastTc ?? days.reduce((a, d) => a + (d.forecastTc ?? 0), 0)
  const gap = staffingGap(hourly, slots)
  const noMgr = days.reduce((a, d) => a + (d.hoursWithoutManager ?? 0), 0)
  const cpch = week.demandMethod === 'cpch'
  // forecast TC and cups per channel from the 30-minute slots
  const ch = (slots ?? []).reduce((a, s) => {
    const ti = s.forecastTcInstore ?? 0
    const td = s.forecastTcDelivery ?? 0
    return { tcIn: a.tcIn + ti, tcDel: a.tcDel + td, cupsIn: a.cupsIn + ti * (s.cupPerTcInstore ?? 0), cupsDel: a.cupsDel + td * (s.cupPerTcDelivery ?? 0) }
  }, { tcIn: 0, tcDel: 0, cupsIn: 0, cupsDel: 0 })
  type Card = { label: string; value: ReactNode; tip: ReactNode; sub?: string }
  /** "dự báo / thực tế" (or "lịch / target"): the second number smaller */
  const pair = (a: string, b: string) => <>{a}<span className="rb-sum-alt"> / {b}</span></>
  /** tooltip of a forecast / actual card: both numbers and the gap */
  const fcTip = (what: string, f: string, a: number | null, fv: number | null | undefined, av: string) =>
    <>
      <div>{t('{w} dự báo: {v}', { w: t(what), v: f })}</div>
      <div>{a === null ? t('Chưa có {w} thực tế', { w: t(what) }) : t('{w} thực tế: {v}', { w: t(what), v: av })}</div>
      {a !== null && !!fv && <div>{t('Đạt {p}% dự báo', { p: fmt((a / fv) * 100, 1) })}</div>}
    </>
  const qty: Card[] = [
    { label: 'TC dự báo / thực tế', value: pair(fmt(fc), act === null ? '—' : fmt(act)), tip: fcTip('TC', fmt(fc), act, fc, fmt(act)) },
    { label: 'Số ly dự báo / thực tế', value: pair(fmt(week.forecastCups, 0), cupsAct === null ? '—' : fmt(cupsAct, 0)),
      tip: fcTip('Số ly', fmt(week.forecastCups, 0), cupsAct, week.forecastCups, fmt(cupsAct, 0)) },
    { label: 'Sales dự báo / thực tế', value: pair(fmtMillion(week.estRevenue), salesAct === null ? '—' : fmtMillion(salesAct)),
      tip: <>
        {fcTip('Sales', fmtMillion(week.estRevenue), salesAct, week.estRevenue, fmtMillion(salesAct))}
        <div>{t('Sales dự báo = TC dự báo × giá trị bill bình quân; thực tế = net sau giảm giá, gồm VAT')}</div>
      </> },
    { label: 'Tỉ trọng TC Dine in / Delivery (forecast)', value: ch.tcIn + ch.tcDel > 0 ? `${fmt((ch.tcIn / (ch.tcIn + ch.tcDel)) * 100, 0)}% / ${fmt((ch.tcDel / (ch.tcIn + ch.tcDel)) * 100, 0)}%` : '—',
      tip: t('TC dự báo: Dine in {a} · Delivery {b}', { a: fmt(ch.tcIn), b: fmt(ch.tcDel) }) },
    { label: 'Cup per TC Dine in / Delivery (forecast)', value: ch.tcIn > 0 && ch.tcDel > 0 ? `${fmt(ch.cupsIn / ch.tcIn, 2)} / ${fmt(ch.cupsDel / ch.tcDel, 2)}` : '—',
      tip: t('Số ly ÷ TC dự báo theo kênh (cả tuần)') },
  ]
  // giờ công / CPCH: lịch / target. Regular + Training hours (NSO has its own card, outside CPCH); target = the store's CPCH by ISB,
  // 8-10 = acceptable range for every store (24-Dec-2026), only outside the range is red: cups / 10 .. cups / 8 hours
  const nso = week.nsoHours ?? 0
  const regH = week.laborHours   // the engine already leaves NSO out of LaborHours
  const tMin = cpch && week.forecastCups ? week.forecastCups / CPCH_MAX : null
  const tMax = cpch && week.forecastCups ? week.forecastCups / CPCH_MIN : null
  // no ISB on the schedule -> the range is shown as before
  const own = cpch && week.storeIsb != null && week.cpchTarget ? week.cpchTarget : null
  const ownHours = own && week.forecastCups ? week.forecastCups / own : null
  const hoursOut = regH != null && tMin != null && tMax != null && (regH < tMin - 1e-9 || regH > tMax + 1e-9)
  const hoursCard: Card = cpch
    ? {
        label: 'Giờ công lịch / target',
        value: <><span className={hoursOut ? 'rb-sum-out' : ''}>{fmt(regH, 0)}h</span><span className="rb-sum-alt"> / {ownHours != null ? `${fmt(ownHours, 0)}h` : tMin == null ? '—' : `${fmt(tMin, 0)}–${fmt(tMax, 0)}h`}</span></>,
        sub: ownHours == null ? undefined : t('Khoảng chấp nhận {a}–{b}h', { a: fmt(tMin, 0), b: fmt(tMax, 0) }),
        tip: <>
          <div>{t('Giờ công theo lịch: {h}h (gồm Training, không gồm NSO)', { h: fmt(regH, 0) })}</div>
          <div>{t('Khoảng chấp nhận = số ly dự báo ÷ 10 đến ÷ 8 (CPCH 8–10) = {a}–{b}h', { a: fmt(tMin, 0), b: fmt(tMax, 0) })}</div>
          {ownHours != null && <div>{t('Giờ công target = số ly dự báo ÷ CPCH target {c} = {h}h', { c: fmt(own, 2), h: fmt(ownHours, 0) })}</div>}
        </>,
      }
    : { label: 'Giờ công', value: `${fmt(week.laborHours, 0)}h`, tip: t('Giờ công theo lịch: {h}h (gồm Training, không gồm NSO)', { h: fmt(week.laborHours, 0) }) }
  const inRange = week.weeklyCpch != null && week.weeklyCpch >= CPCH_MIN - 1e-9 && week.weeklyCpch <= CPCH_MAX + 1e-9
  const labor: Card[] = [
    hoursCard,
    { label: 'Giờ công NSO', value: week.isPreview ? '—' : `${fmt(nso, 0)}h`, tip: t('Giờ làm của nhân viên NSO, không tính vào giờ công và CPCH của cửa hàng') },
    ...(cpch ? [{
      label: 'CPCH lịch / target',
      value: <><span className={week.weeklyCpch != null && !inRange ? 'rb-sum-out' : ''}>{fmt(week.weeklyCpch, 2)}</span><span className="rb-sum-alt"> / {own != null ? fmt(own, 2) : `${CPCH_MIN}–${CPCH_MAX}`}</span></>,
      sub: own == null ? undefined : t('Target theo ISB {d} · khoảng chấp nhận {a}–{b}', { d: fmt(week.storeIsb, 2), a: CPCH_MIN, b: CPCH_MAX }),
      tip: <>
        <div>{t('CPCH theo lịch = số ly dự báo ÷ giờ công (không gồm NSO)')}</div>
        <div>{t('Khoảng chấp nhận: CPCH {a}–{b} cho mọi store', { a: fmt(CPCH_MIN, 0), b: fmt(CPCH_MAX, 0) })}</div>
        {week.cpchTarget != null && <div>{t('Engine tính số người cần mỗi slot theo CPCH {c} (ISB {d})', { c: fmt(week.cpchTarget, 2), d: fmt(week.storeIsb, 2) })}</div>}
      </>,
    }] : [{
      label: 'TCPH',
      value: fmt(week.weeklyTcph, 2),
      tip: t('Khung {a}–{b} (target {c})', { a: fmt(week.tcphMin, 2), b: fmt(week.tcphMax, 2), c: fmt(week.tcphTarget, 2) }),
    }]),
    {
      label: 'COL %',
      value: week.estLaborCostPct == null ? '—' : `${fmt(week.estLaborCostPct, 1)}%`,
      tip: week.estLaborCost == null
        ? t('Chưa có đơn giá nhân sự')
        : <>
            <div><b>{t('COL ước tính: {v}', { v: fmtMillion(week.estLaborCost) })}</b>
              {week.estRevenue != null && <> · {t('doanh thu dự báo {v}', { v: fmtMillion(week.estRevenue) })}</>}</div>
            {week.laborHourlyCost != null
              ? <div><b>{t('Đơn giá: {v} đ / giờ công', { v: fmt(week.laborHourlyCost) })}</b>
                  {week.laborRateFrom && <> ({t('áp dụng từ {d}', { d: ddmmyyyy(week.laborRateFrom) })})</>}</div>
              : <div>{t('Store chưa có đơn giá giờ chung (chưa có chấm công): FT tính theo ngày, PT theo giờ')}</div>}
            <div>{t('Chi phí nhân sự ước tính = giờ công theo lịch (gồm phép có lương) × đơn giá giờ của store')}</div>
            {week.estLaborCostPct == null && <div>{t('Chưa có doanh thu dự báo để tính %')}</div>}
          </>,
    },
    {
      label: 'Nhân viên FT / PT',
      value: `${ty.ft.n} / ${ty.pt.n}`,
      tip: <>
        <div>{t('FT {n} người', { n: ty.ft.n })}{mix(ty.ft) && ` (${mix(ty.ft)})`}</div>
        <div>{t('PT {n} người', { n: ty.pt.n })}{mix(ty.pt) && ` (${mix(ty.pt)})`}</div>
        <div>{t('Nhân viên trong lịch tuần, theo hình thức làm việc')}</div>
      </>,
    },
    {
      label: 'Giờ công FT / PT',
      value: `${fmt(ty.ft.h, 0)}h / ${fmt(ty.pt.h, 0)}h`,
      tip: totalH > 0
        ? t('FT {a}% · PT {b}% giờ làm theo lịch (gồm Training và người hỗ trợ, không gồm NSO và phép)', {
            a: fmt((ty.ft.h / totalH) * 100, 0), b: fmt((ty.pt.h / totalH) * 100, 0) })
        : t('Chưa có giờ làm'),
    },
    { label: '% giờ dư người', value: gap.overPct === null ? '—' : `${fmt(gap.overPct * 100, 1)}%`, tip: t('{h} giờ-người xếp vượt số cần', { h: fmt(gap.overHours) }) },
    { label: '% giờ thiếu người', value: week.isPreview || gap.underPct === null ? '—' : `${fmt(gap.underPct * 100, 1)}%`, tip: t('{h} giờ-người còn thiếu so với số cần', { h: fmt(gap.underHours) }) },
    { label: 'Giờ thiếu quản lý', value: week.isPreview ? '—' : `${fmt(noMgr)}h`, tip: t('Số giờ mở cửa không có quản lý (MOD) trong ca') },
  ]
  return (
    <>
      {[qty, labor].map((row, k) => (
        <div key={k} className="rb-summary" style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}>
          {row.map((x) => (
            <Tooltip key={x.label} title={x.tip}>
              <div className="rb-sum"><label>{t(x.label)}</label><b>{x.value}</b>{x.sub && <small>{x.sub}</small>}</div>
            </Tooltip>
          ))}
        </div>
      ))}
    </>
  )
}
