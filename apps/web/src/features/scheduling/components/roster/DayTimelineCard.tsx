// "Ai làm lúc nào" popup for one day (opened from a day header of Roster tuần): forecast TC per hour + one bar per employee.
import { Fragment, useState } from 'react'
import { Button, Modal, Popconfirm } from 'antd'
import type { BoardEmployee, BoardPromotion, DaySummary, HourCoverage, RosterDay, ScheduleWeek, SlotCoverage } from '../../api/client'
import { DayTabs, Timeline, timelineSubtitle, type TimelineEdit } from '../overview/Timeline'
import { plh } from '../../theme/tokens'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = {
  week: ScheduleWeek
  days: DaySummary[]
  day: DaySummary
  roster: RosterDay[]
  hourly: HourCoverage[]
  slots?: SlotCoverage[]
  skills?: BoardEmployee[]
  promotions?: BoardPromotion[]
  onSelect: (date: string) => void
  onClose: () => void
  edit?: TimelineEdit
  draftCount?: number
  onConfirm?: () => void
  onDiscard?: () => void
}

const GROUP_EDGE: [string, string][] = [
  ['Manager', '#035F1D'], ['FT', '#185FA5'], ['PT', '#B4561F'], ['NSO Training', '#5F5E5A'], ['Hỗ trợ', '#534AB7'],
]

export function DayTimelineCard({ week, days, day, roster, hourly, slots = [], skills = [], promotions = [], onSelect, onClose, edit, draftCount = 0, onConfirm, onDiscard }: Props) {
  const { t } = useI18n()
  return (
    <Modal open onCancel={onClose} footer={null} width="min(1900px, 98vw)" style={{ top: 12 }} centered destroyOnHidden
      title={<div><div className="card-title">{t('Ai làm lúc nào')}</div><div className="card-sub">{timelineSubtitle(day, roster, t, week.demandMethod)}</div></div>}>
    <section className="timeline-card">
      <div className="card-head">
        <DayTabs days={days} selected={day.workDate} onSelect={onSelect} />
      </div>
      <div className="legend" style={{ marginBottom: 10 }}>
        {GROUP_EDGE.map(([label, color]) => <span key={label}><i style={{ background: color }} />{t(label)}</span>)}
        <span><i style={{ background: plh.rust, width: 2 }} />{t('Giờ mở / đóng cửa')}</span>
        <span><i style={{ background: '#C9DDB0' }} />{t('Cột TC')}</span>
        <span><i style={{ background: '#F2C48A' }} />{t('Cột ly')}</span>
        <span><i style={{ background: plh.green }} />{t('Dine in')}</span>
        <span><i style={{ background: '#185FA5' }} />{t('Delivery')}</span>
      </div>
      <PromoBar promos={promotions.filter((p) => p.workDate === day.workDate)} />
      {draftCount > 0 && (
        <div className="rb-draftbar" style={{ margin: '0 0 10px' }}>
          <span><b>{t('{n} ca đã sửa tạm, chưa lưu.', { n: draftCount })}</b> {t('Số xếp / cần và CPCH được tính lại sau khi lưu.')}</span>
          <span className="rb-draftbar-actions">
            {onDiscard && (
              <Popconfirm title={t('Xóa {n} thay đổi chưa lưu?', { n: draftCount })} description={t('Lịch trở về như đang lưu.')} okText={t('Xóa')} onConfirm={onDiscard}>
                <Button danger>{t('Hủy thay đổi')}</Button>
              </Popconfirm>
            )}
            {onConfirm && <Button type="primary" onClick={onConfirm}>{t('Xác nhận')}</Button>}
          </span>
        </div>
      )}
      <Timeline week={week} day={day} roster={roster} hourly={hourly} slots={slots} skills={skills} edit={edit} />
    </section>
    </Modal>
  )
}

// Columns of the promotion matrix: POS order types per column (own channels 60 / 70 / 80 / 81 share one column)
const PROMO_COLS: { key: string; label: string; types: string[]; group: '1P' | '3P' }[] = [
  { key: 'dine', label: 'Dine in', types: ['10'], group: '1P' },
  { key: 'app', label: 'App / Web', types: ['60', '70', '80', '81'], group: '1P' },
  { key: 'grab', label: 'Grab', types: ['20'], group: '3P' },
  { key: 'be', label: 'Be', types: ['21'], group: '3P' },
  { key: 'zalo', label: 'Zalo', types: ['22'], group: '3P' },
  { key: 'xanh', label: 'Xanh', types: ['23'], group: '3P' },
  { key: 'shopee', label: 'Shopee', types: ['30'], group: '3P' },
]

// Hidden: bill-threshold discounts (HĐ từ ...), loyalty / birthday offers, lucky draws, NSO / RENO gift-with-bill.
const HIDDEN = /birthday|\bvip\b|diamond|member|h[đd]\s*(t[ưu]|\d)|cho\s*h[đd]|v[òo]ng\s*quay|nso|reno|bill|huy\s*hi[ệe]u|ly\s*s[ứu]/i
// Gift / merchandise bundled with a drink (bottle, keychain, plush ...): shown as "Quà kèm nước"
const MERCH = /m[óo]c\s*kh[óo]a|quai\s*x[áa]ch|b[ìi]nh\b|g[ấa]u\s*b[ôo]ng|t[úu]i\b|\bpin\b|nh[ựu]a|[ấa]m\s*s[ứu]|tea\s*master|\bcb\s*\d+k/i

/** "[Grab] ..." / "D187_GF_Croissant+TS_FB" / "GF - Mua 1 Tặng 1 - 12/12" -> the offer itself, without channel, code and date. */
function cleanName(d: string): string {
  let s = d.replace(/^\[[^\]]+\]\s*/, '')
  s = s.replace(/^[A-Z]{1,3}\d{2,4}[_\s-]+/, '')
  s = s.replace(/^(GF|SPF|SF|Grab|Be|Zalo|Xanh|Dine-?in|Website|PL Rewards?)[_\s-]+/i, '')
  s = s.replace(/\s*-\s*\d{1,2}([/-]\d{1,2})*(\/\d{1,2})?\s*$/, '')       // trailing date " - 12-13/12"
  s = s.replace(/_\d{1,2}$/, '')                                          // variant number "_1" (not the "1" of "Mua 2 Tặng 1")
  return s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Group by what the offer does (from the SAGE-built detail), falling back to the name: buy-get, merchandise with drink, combo, % off, fixed price. */
function kindOf(n: string, detail?: string): string {
  const d = detail ?? ''
  if (/^Mua\s+\d+\s+ly\s+tặng\s+[1-9]/i.test(d) || /mua\s*\d\s*t[ặa]ng\s*\d|bogo|1\s*\+\s*1/i.test(n)) return 'bogo'
  if (MERCH.test(n)) return 'gift'
  if (/^Combo/i.test(d) || /combo/i.test(n)) return 'combo'
  if (/giảm\s*[\d.]+%|gi[ảa]m|%|off/i.test(d + ' ' + n) && !/đồng giá/i.test(d)) return 'sale'
  return 'price'
}
const KIND_LABEL: Record<string, string> = { bogo: 'Mua tặng', gift: 'Merchandise kèm nước', combo: 'Combo', sale: 'Giảm giá', price: 'Giảm giá món' }

/** Drink & bakery promotions of the day as a matrix: one row per offer, one column per channel. */
function PromoBar({ promos }: { promos: BoardPromotion[] }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [openKinds, setOpenKinds] = useState<Set<string>>(new Set())
  const foods = promos.filter((p) => p.kind === 'campaign' && !HIDDEN.test(p.description))
  const rows = new Map<string, { name: string; kind: string; cols: Set<string>; details: Set<string> }>()
  for (const p of foods) {
    const name = cleanName(p.description)
    if (!name) continue
    const key = name.toLowerCase()
    const row = rows.get(key) ?? { name, kind: kindOf(name, p.detail), cols: new Set<string>(), details: new Set<string>() }
    if (p.detail) row.details.add(p.detail)
    const col = PROMO_COLS.find((c) => c.types.includes(p.orderType))
    if (col) row.cols.add(col.key)
    rows.set(key, row)
  }
  const list = [...rows.values()].sort((a, b) => Object.keys(KIND_LABEL).indexOf(a.kind) - Object.keys(KIND_LABEL).indexOf(b.kind) || a.name.localeCompare(b.name))
  const count = (g: '1P' | '3P') => PROMO_COLS.filter((c) => c.group === g).reduce((n, c) => n + list.filter((r) => r.cols.has(c.key)).length, 0)
  const n = (key: string) => list.filter((r) => r.cols.has(key)).length
  return (
    <div className="tl-promo tl-promo-list">
      <div className="tl-pm-head">
        <b>{t('Promotion nước & bánh')}</b>
        {list.length === 0
          ? <span className="tl-pm-none">{t('Không có chương trình khuyến mãi nước / bánh (theo SAGE).')}</span>
          : (
            <>
              <span className="tl-pm-grp">1P <b>{count('1P')}</b></span>
              {PROMO_COLS.filter((c) => c.group === '1P').map((c) => <span key={c.key} className={`tl-pm-chip p1${n(c.key) ? '' : ' zero'}`}>{c.label} <b>{n(c.key)}</b></span>)}
              <span className="tl-pm-grp">3P <b>{count('3P')}</b></span>
              {PROMO_COLS.filter((c) => c.group === '3P').map((c) => <span key={c.key} className={`tl-pm-chip p3${n(c.key) ? '' : ' zero'}`}>{c.label} <b>{n(c.key)}</b></span>)}
              <Button className="tl-pm-more" size="small" onClick={() => setOpen(!open)}>{open ? t('Ẩn chi tiết') : t('Chi tiết chương trình')}</Button>
            </>
          )}
      </div>
      {open && list.length > 0 && (
        <table className="tl-pm">
          <thead>
            <tr>
              <th>{t('Chương trình')}</th>
              {PROMO_COLS.map((c) => <th key={c.key} className={c.group === '3P' ? 'p3' : 'p1'}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {Object.keys(KIND_LABEL).filter((k) => list.some((r) => r.kind === k)).map((k) => {
              const rowsK = list.filter((r) => r.kind === k)
              const isOpen = openKinds.has(k)
              const toggle = () => setOpenKinds((s) => { const n2 = new Set(s); if (n2.has(k)) n2.delete(k); else n2.add(k); return n2 })
              return (
                <Fragment key={k}>
                  <tr className="tl-pm-kind" onClick={toggle}>
                    <td><span className="tl-pm-caret">{isOpen ? '▾' : '▸'}</span> <b>{t(KIND_LABEL[k])}</b> <span className="tl-pm-cnt">{rowsK.length}</span></td>
                    {PROMO_COLS.map((c) => { const m = rowsK.filter((r) => r.cols.has(c.key)).length; return <td key={c.key} className={m ? (c.group === '3P' ? 'on p3' : 'on p1') : ''}>{m || ''}</td> })}
                  </tr>
                  {isOpen && rowsK.map((r) => (
                    <tr key={r.name} className="tl-pm-item">
                      <td><b>{r.name}</b>{[...r.details].slice(0, 2).map((d) => <div key={d} className="tl-pm-d">{d}</div>)}{r.details.size > 2 && <div className="tl-pm-d">{t('+{n} biến thể khác', { n: r.details.size - 2 })}</div>}</td>
                      {PROMO_COLS.map((c) => <td key={c.key} className={r.cols.has(c.key) ? (c.group === '3P' ? 'on p3' : 'on p1') : ''}>{r.cols.has(c.key) ? '●' : ''}</td>)}
                    </tr>
                  ))}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
