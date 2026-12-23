// Báo cáo khu vực: add up the per-store sums of GET /area (same rules as the store report, lib/report.ts) over segments and stores.
// CPCH and COL % of a group only use the stores that have hours / a cost: the page always says how many stores that is.
import type { AreaAgg, AreaStoreRow } from '../api/client'
import { type Agg, CPCH_MAX, CPCH_MIN, colShown } from './report'

const COUNTS = ['days', 'costDays', 'salesDays', 'sellDays', 'sapDays', 'estAttDays', 'estSchDays', 'actualDays', 'forecastDays', 'hourDays'] as const
const SUMS = ['tc', 'cups', 'sales', 'forecastTc', 'forecastCups', 'forecastSales', 'actTc', 'actCups', 'actSales', 'hours', 'targetMin', 'targetMax',
  'cpchHours', 'hourCups', 'cost', 'costSales'] as const
const COL_KEYS = new Set<string>(['costDays', 'salesDays', 'sapDays', 'estAttDays', 'estSchDays', 'cost', 'costSales'])

function toAgg(x: AreaAgg): Agg {
  const n = (v: number | null | undefined) => v ?? null
  return {
    days: x.days, costDays: x.costDays, salesDays: x.salesDays, sellDays: x.sellDays, sapDays: x.sapDays, estAttDays: x.estAttDays, estSchDays: x.estSchDays,
    actualDays: x.actualDays, forecastDays: x.forecastDays, hourDays: x.attDays + x.schDays,
    tc: n(x.tc), cups: n(x.cups), sales: n(x.sales), forecastTc: n(x.forecastTc), forecastCups: n(x.forecastCups), forecastSales: n(x.forecastSales),
    actTc: null, actCups: null, actSales: null, hours: n(x.hours),
    source: x.attDays && x.schDays ? 'mixed' : x.attDays ? 'attendance' : x.schDays ? 'schedule' : null,
    targetMin: x.cups == null ? null : x.cups / CPCH_MAX, targetMax: x.cups == null ? null : x.cups / CPCH_MIN,
    cpchHours: n(x.cpchHours), hourCups: n(x.hourCups), cost: n(x.cost), costSales: n(x.costSales),
  }
}

/** acrossStores: a store whose own COL % cannot be shown (cost on less than half of its days) stays out of the group's COL %. */
function merge(list: Agg[], acrossStores: boolean): Agg {
  const r = Object.fromEntries([...COUNTS.map((k) => [k, 0]), ...SUMS.map((k) => [k, null])]) as unknown as Agg
  const src = new Set<string>()
  for (const a of list) {
    const col = !acrossStores || colShown(a) !== null
    for (const k of COUNTS) if (col || !COL_KEYS.has(k)) r[k] += a[k]
    for (const k of SUMS) {
      const v = a[k]
      if (v !== null && (col || !COL_KEYS.has(k))) r[k] = (r[k] ?? 0) + v
    }
    if (a.source) src.add(a.source)
  }
  r.source = src.size > 1 || src.has('mixed') ? 'mixed' : ((src.values().next().value as Agg['source']) ?? null)
  return r
}

export type StoreAgg = { row: AreaStoreRow; a: Agg; act: Agg | null; lastActual: string | null; segments: Agg[]; scheduled: boolean; status: string; weeksDone: number }

/** One store over the whole period; refWeek = the week whose schedule counts for "Lịch đã xếp". */
export function storeAgg(row: AreaStoreRow, refWeek: string): StoreAgg {
  const segments = (row.forecast ?? row.mix ?? []).map(toAgg)
  const actual = row.actual ?? row.mix ?? []
  const ok = row.weeks.filter((w) => w.status !== 'Không xếp được')
  const ref = row.weeks.find((w) => w.weekStart === refWeek)
  return {
    row, segments, a: merge(segments, false), act: row.actual ? merge(row.actual.map(toAgg), false) : null,
    lastActual: actual.map((x) => x.lastActual).filter((x): x is string => !!x).sort().pop() ?? null,
    scheduled: ok.some((w) => w.weekStart === refWeek), status: ref?.status ?? 'Chưa xếp', weeksDone: ok.length,
  }
}

export type GroupAgg = { a: Agg; act: Agg | null; stores: StoreAgg[]; scheduled: number; missing: StoreAgg[]; hourStores: number; colStores: number }

export function groupAgg(stores: StoreAgg[]): GroupAgg {
  const missing = stores.filter((s) => !s.scheduled)
  return {
    a: merge(stores.map((s) => s.a), true), act: stores[0]?.act ? merge(stores.map((s) => s.act as Agg), true) : null, stores,
    scheduled: stores.length - missing.length, missing,
    hourStores: stores.filter((s) => s.a.cpchHours !== null).length, colStores: stores.filter((s) => colShown(s.a) !== null).length,
  }
}

/** The group per segment (chart points). */
export const segmentAggs = (stores: StoreAgg[], n: number) => Array.from({ length: n }, (_, i) => merge(stores.map((s) => s.segments[i]), true))
