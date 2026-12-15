import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Segmented, Select } from 'antd'
import { useMemo, useRef, useState } from 'react'
import { ApiError, getApiBase } from '../../shared/api/http'
import { PageLoading } from '../../shared/components/PageLoading'
import { useI18n } from '../../shared/i18n/I18nContext'
import { useStores } from '../scheduling/api/hooks'
import './backtest.css'

type Item = { storeCode: string; weekStart: string; sourceFile?: string | null; createdAt: string; createdBy?: string | null }
type Plan = { code: string; name: string }
type WeekSum = { wh: number; gap: number; over: number; cpch: number | null; tcph: number | null; cover: number | null }
// [Xếp (peak of the hour), Cần (null before opening), WH, CPCH, TCPH]
type Cell = [number, number | null, number, number | null, number | null]
type DayTot = { wh: number; cpch: number | null; tcph: number | null; gap: number; over: number; cover: number | null; people: number }
type Row = { tc: number; cup: number; p: Record<string, Cell> }
type Day = { name: string; tc: number; cup: number; hours: (Row & { h: number })[]; slots?: (Row & { m: number })[]; tot: Record<string, DayTot> }
type Payload = { store: string; week: string; target: number; plans: Plan[]; week_sum: Record<string, WeekSum>; days: Day[]; notes: string[] }

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${getApiBase()}/backtest${path}`, { credentials: 'include', headers: { Accept: 'application/json' } })
  if (!res.ok) {
    let msg = res.statusText
    try {
      msg = (await res.json()).message ?? msg
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, res.status)
  }
  return res.json() as Promise<T>
}

async function uploadPalexy(store: string, week: string, file: File): Promise<void> {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch(`${getApiBase()}/backtest/${encodeURIComponent(store)}/${week}`, { method: 'POST', credentials: 'include', body: fd })
  if (!res.ok) {
    let msg = res.statusText
    try {
      msg = (await res.json()).message ?? msg
    } catch {
      /* not JSON */
    }
    throw new ApiError(msg, res.status)
  }
}

const num = (v: number | null | undefined, dp = 1) => (v == null ? '—' : v.toFixed(dp).replace('.', ',').replace(/,0+$/, ''))
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

export function BacktestPage() {
  const { t } = useI18n()
  const [key, setKey] = useState<string | null>(null)
  const [day, setDay] = useState(0)
  const [half, setHalf] = useState(false)   // 30-minute rows instead of hourly
  const qc = useQueryClient()
  const stores = useStores()
  const fileRef = useRef<HTMLInputElement>(null)
  const [upStore, setUpStore] = useState<string | undefined>()
  const [upWeek, setUpWeek] = useState('')
  const [busy, setBusy] = useState(false)
  const [upError, setUpError] = useState<string | null>(null)
  const mondayOk = upWeek !== '' && new Date(`${upWeek}T00:00:00`).getDay() === 1
  const onFile = async (f: File | undefined) => {
    if (!f || !upStore || !mondayOk) return
    setBusy(true)
    setUpError(null)
    try {
      await uploadPalexy(upStore, upWeek, f)
      await qc.invalidateQueries({ queryKey: ['backtest'] })
      setKey(`${upStore}|${upWeek}`)
      setDay(0)
    } catch (e) {
      setUpError((e as Error).message)
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  const list = useQuery({ queryKey: ['backtest', 'list'], queryFn: () => getJson<Item[]>('') })
  const sel = key ?? (list.data?.[0] ? `${list.data[0].storeCode}|${list.data[0].weekStart}` : null)
  const detail = useQuery({
    queryKey: ['backtest', 'detail', sel],
    queryFn: () => { const [s, w] = (sel as string).split('|'); return getJson<Payload>(`/${s}/${w.slice(0, 10)}`) },
    enabled: !!sel,
  })
  const p = detail.data
  const item = useMemo(() => list.data?.find((i) => `${i.storeCode}|${i.weekStart}` === sel), [list.data, sel])

  const best = (vals: (number | null)[], mode: 'min' | 'max' | 'cpch') => {
    const v = vals.map((x) => x ?? NaN)
    const dist = (x: number) => (mode === 'cpch' ? Math.abs(x - (p?.target ?? 10)) : x)
    const m = mode === 'max' ? Math.max(...v.filter((x) => !isNaN(x))) : Math.min(...v.filter((x) => !isNaN(x)).map(dist))
    return v.map((x) => (!isNaN(x) && (mode === 'max' ? x === m : dist(x) === m) ? ' best' : ''))
  }

  if (list.isLoading) return <PageLoading />
  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">{t('Backtest')}</div>
          <h1 className="action-title">{t('So sánh 3 cách xếp: Palexy / theo target / đủ người, chấm theo số ly thực tế')}</h1>
          <div className="sub">{t('Chỉ Administrator xem được. Kết quả do lệnh compare3 ghi vào hệ thống (Admin gửi file lịch Palexy).')}</div>
        </div>
        <Select
          style={{ minWidth: 280 }}
          value={sel}
          onChange={(v) => { setKey(v); setDay(0) }}
          placeholder={t('Chọn store - tuần')}
          options={(list.data ?? []).map((i) => ({ value: `${i.storeCode}|${i.weekStart}`, label: `${i.storeCode} · ${t('Tuần')} ${ddmm(i.weekStart)}` }))}
        />
      </div>
      <div className="card" style={{ marginBottom: 12 }}>
        <h3>{t('Tải lịch Palexy')}</h3>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <Select
            showSearch
            style={{ minWidth: 260 }}
            placeholder={t('Chọn store')}
            value={upStore}
            onChange={setUpStore}
            disabled={busy}
            optionFilterProp="label"
            options={(stores.data ?? []).map((x) => ({ value: x.storeCode, label: `${x.storeCode} · ${x.storeName}` }))}
          />
          <input type="date" value={upWeek} onChange={(e) => setUpWeek(e.target.value)} disabled={busy} style={{ height: 32, padding: '0 8px' }} />
          <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          <Button type="primary" loading={busy} disabled={!upStore || !mondayOk} onClick={() => fileRef.current?.click()}>
            {busy ? t('Đang so sánh (20–40 giây)…') : t('Chọn file Excel Palexy và so sánh')}
          </Button>
        </div>
        <div className="bt-note">{t('Chọn store và ngày thứ Hai của tuần, rồi chọn file lịch Palexy (.xlsx). Cần có số ly thực tế đủ 7 ngày của tuần đó. Chạy lại cùng store-tuần sẽ thay kết quả cũ.')}</div>
        {upWeek !== '' && !mondayOk && <Alert type="warning" showIcon message={t('Tuần phải bắt đầu từ thứ Hai.')} />}
        {upError && <Alert type="error" showIcon style={{ marginTop: 6 }} message={upError} />}
      </div>
      {list.error && <Alert type="error" showIcon message={(list.error as Error).message} />}
      {!list.error && (list.data?.length ?? 0) === 0 && <Alert type="info" showIcon message={t('Chưa có kết quả back-test nào.')} />}
      {detail.isLoading && sel && <PageLoading />}
      {detail.error && <Alert type="error" showIcon message={(detail.error as Error).message} />}
      {p && (
        <>
          <div className="bt-note">
            {item?.sourceFile && <>{t('File Palexy')}: {item.sourceFile} · </>}{item?.createdBy} · {item?.createdAt?.replace('T', ' ').slice(0, 16)} · {t('Target CPCH')} {num(p.target)}
          </div>
          <div className="card" style={{ marginBottom: 12 }}>
            <h3>{t('Tóm tắt cả tuần')}</h3>
            <table className="bt-tbl narrow">
              <thead><tr><th>{t('Chỉ số')}</th>{p.plans.map((pl) => <th key={pl.code}>{t(pl.name)}</th>)}</tr></thead>
              <tbody>
                {([
                  ['Giờ công (h)', 'wh', 1, 'min'], ['CPCH tuần (cần 9,5–10,5)', 'cpch', 2, 'cpch'], ['TCPH tuần (TC ÷ giờ công)', 'tcph', 2, 'max'],
                  ['Thiếu người (h)', 'gap', 1, 'min'], ['Dư người (h)', 'over', 1, 'min'], ['Độ phủ nhu cầu (%)', 'cover', 1, 'max'],
                ] as [string, keyof WeekSum, number, 'min' | 'max' | 'cpch'][]).map(([label, f, dp, mode]) => {
                  const vals = p.plans.map((pl) => p.week_sum[pl.code][f])
                  const cls = best(vals, mode)
                  return <tr key={f}><td className="l">{t(label)}</td>{vals.map((v, i) => <td key={i} className={cls[i].trim()}>{num(v, dp)}</td>)}</tr>
                })}
              </tbody>
            </table>
            <h3 style={{ marginTop: 14 }}>{t('Theo ngày (thiếu / dư giờ · độ phủ)')}</h3>
            <table className="bt-tbl narrow">
              <thead>
                <tr><th>{t('Ngày')}</th>{p.plans.map((pl) => <th key={pl.code} colSpan={3} className="g">{t(pl.name)}</th>)}</tr>
                <tr><th className="s" />{p.plans.map((pl) => (<><th key={pl.code + 'a'} className="s g">{t('Thiếu')}</th><th key={pl.code + 'b'} className="s">{t('Dư')}</th><th key={pl.code + 'c'} className="s">{t('Phủ %')}</th></>))}</tr>
              </thead>
              <tbody>
                {p.days.map((d) => (
                  <tr key={d.name}><td className="l">{d.name}</td>{p.plans.map((pl) => { const x = d.tot[pl.code]; return (<><td key={pl.code + 'a'} className="g">{num(x.gap)}</td><td key={pl.code + 'b'}>{num(x.over)}</td><td key={pl.code + 'c'}>{num(x.cover)}</td></>) })}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card">
            <h3>{t('Chi tiết theo giờ')}</h3>
            <div className="bt-days">
              {p.days.map((d, i) => <Button key={d.name} type={i === day ? 'primary' : 'default'} onClick={() => setDay(i)}>{d.name}</Button>)}
              <Segmented value={half ? '30' : '60'} onChange={(v) => setHalf(v === '30')} options={[{ label: t('Theo giờ'), value: '60' }, { label: t('Theo 30 phút'), value: '30' }]} style={{ marginLeft: 12 }} />
            </div>
            {half && !p.days[day].slots ? (
              <Alert type="info" showIcon message={t('Kết quả này chưa có số liệu 30 phút: chạy lại so sánh để có.')} />
            ) : (
              <DayTable p={p} d={p.days[day]} half={half} />
            )}
          </div>
        </>
      )}
    </main>
  )
}

function DayTable({ p, d, half }: { p: Payload; d: Day; half: boolean }) {
  const { t } = useI18n()
  return (
    <table className="bt-tbl">
      <thead>
        <tr><th rowSpan={2}>{half ? t('Slot') : t('Giờ')}</th><th rowSpan={2}>TC</th><th rowSpan={2}>Cup</th>{p.plans.map((pl) => <th key={pl.code} colSpan={4} className="g">{t(pl.name)}</th>)}</tr>
        <tr>{p.plans.map((pl) => (<><th key={pl.code + 'a'} className="s g">{t('Xếp/Cần')}</th><th key={pl.code + 'b'} className="s">WH</th><th key={pl.code + 'c'} className="s">CPCH</th><th key={pl.code + 'd'} className="s">TCPH</th></>))}</tr>
      </thead>
      <tbody>
        {(half ? (d.slots ?? []).map((r) => ({ ...r, key: r.m, label: `${String(Math.floor(r.m / 60)).padStart(2, '0')}:${r.m % 60 === 0 ? '00' : '30'}` }))
          : d.hours.map((r) => ({ ...r, key: r.h, label: `${String(r.h).padStart(2, '0')}:00` })))
          .filter((r) => r.tc || r.cup || p.plans.some((pl) => r.p[pl.code][0])).map((r) => (
          <tr key={r.key}>
            <td className="h">{r.label}</td><td>{r.tc || '—'}</td><td>{r.cup || '—'}</td>
            {p.plans.map((pl) => {
              const [x, n, wh, c, tp] = r.p[pl.code]
              const cl = n == null ? '' : x > n ? 'over' : x < n ? 'under' : ''
              return (<><td key={pl.code + 'a'} className={`g ${cl}`}>{n == null ? x : `${x}/${n}`}</td><td key={pl.code + 'b'}>{num(wh)}</td><td key={pl.code + 'c'}>{num(c, 2)}</td><td key={pl.code + 'd'}>{num(tp, 2)}</td></>)
            })}
          </tr>
        ))}
        <tr className="tot">
          <td className="h">{t('Tổng')}</td><td>{d.tc}</td><td>{d.cup}</td>
          {p.plans.map((pl) => { const x = d.tot[pl.code]; return (<><td key={pl.code + 'a'} className="g">{x.people} {t('người')}</td><td key={pl.code + 'b'}>{num(x.wh)}</td><td key={pl.code + 'c'}>{num(x.cpch, 2)}</td><td key={pl.code + 'd'}>{num(x.tcph, 2)}</td></>) })}
        </tr>
        <tr>
          <td className="h">{t('Thiếu / dư (h)')}</td><td colSpan={2} />
          {p.plans.map((pl) => { const x = d.tot[pl.code]; return <td key={pl.code} colSpan={4} className="g" style={{ textAlign: 'center' }}>{t('thiếu')} <b className="under">{num(x.gap)}</b> · {t('dư')} <b className="over">{num(x.over)}</b> · {t('phủ')} {num(x.cover)}%</td> })}
        </tr>
      </tbody>
    </table>
  )
}
