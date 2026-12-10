// Same placement as auto_scheduling.validation.skills.assign_station_per_shift.
// ONE station for the whole shift, filled by arrival order: people who start earlier take the higher priority station
// (Cashier > Tea/Coffee Prep > Topping > Presenter > Bread prep > Lobby). Skill only decides who among people starting together.
// A slot with fewer than 2 people gives no station. No chart -> no station. Ties keep the employee id order.
import type { BoardEmployee, RosterDay } from '../api/client'
import { toMin } from './format'

const PRIORITY = ['CASHIER', 'TEA_COFFEE', 'TOPPING', 'PRESENTER', 'BREAD', 'LOBBY'] as const
const WEIGHT: Record<string, number> = Object.fromEntries(PRIORITY.map((s, i) => [s, PRIORITY.length - i]))
const DAY = 1440
const SLOT = 30

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d + n)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`
}

function permutations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]]
  const out: T[][] = []
  items.forEach((it, i) => {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)]
    for (const tail of permutations(rest, k - 1)) out.push([it, ...tail])
  })
  return out
}

/** A slot is "calendar date|minute of day"; ISO date + zero padded minute sort chronologically as strings. */
const slotKey = (date: string, minute: number) => `${date}|${String(minute).padStart(4, '0')}`

function assignStationPerShift(
  shifts: Map<string, string[]>,
  levels: Map<string, Record<string, number>>,
  starts: Map<string, number>,
): Map<string, string> {
  // arrival = the shift's real start (pre-open time counts as earlier), as sortable text
  const arrival = (key: string, slots: string[]) =>
    starts.has(key) ? `${key.split('|')[1]}|${String(starts.get(key)).padStart(4, '0')}` : slots[0]
  const order = [...shifts.entries()]
    .filter(([, sl]) => sl.length)
    .map(([key, sl]) => ({ key, slots: [...sl].sort(), at: arrival(key, [...sl].sort()) }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const covered = new Map<string, Set<string>>(PRIORITY.map((s) => [s, new Set<string>()]))
  const out = new Map<string, string>()
  let i = 0
  while (i < order.length) {
    let j = i
    while (j < order.length && order[j].at === order[i].at) j++
    const group = order.slice(i, j)
    i = j
    const t0 = group[0].slots[0]
    const free: string[] = PRIORITY.filter((s) => !covered.get(s)!.has(t0))
    let picks: string[] = free.slice(0, group.length)
    if (picks.length < group.length) {
      // nobody free at the start: stations by how many of the shift's slots stay uncovered (most first), priority on a tie
      const span = (s: string) => group[0].slots.filter((m) => !covered.get(s)!.has(m)).length
      const rest = (PRIORITY as readonly string[]).filter((s) => !picks.includes(s))
        .sort((a, b) => span(b) - span(a) || PRIORITY.indexOf(a as never) - PRIORITY.indexOf(b as never))
        .filter((s) => span(s) > 0)
      picks = [...picks, ...rest.slice(0, group.length - picks.length)]
    }
    if (!picks.length) continue
    const people = group.slice(0, picks.length)
    let best: { score: number; perm: string[] } | null = null
    for (const perm of permutations(picks, Math.min(picks.length, people.length))) {
      let score = 0
      perm.forEach((s, k) => {
        score += WEIGHT[s] * (levels.get(people[k].key.split('|')[0])?.[s] ?? 1)
      })
      if (!best || score > best.score) best = { score, perm }
    }
    best!.perm.forEach((s, k) => {
      out.set(people[k].key, s)
      for (const m of people[k].slots) covered.get(s)!.add(m)
    })
  }
  return out
}

/** employeeId|workDate -> station code of the whole shift ("CASHIER"). Empty when the store has no chart. */
export function shiftStationPlans(
  roster: RosterDay[],
  skills: BoardEmployee[] | undefined,
  store: string,
  opening?: string | null,
  closing?: string | null,
): Map<string, string> {
  const levels = new Map<string, Record<string, number>>()
  for (const e of skills ?? []) {
    const row: Record<string, number> = {}
    const put = (code: string, v?: number | null) => { if (v != null) row[code] = v }
    put('TEA_COFFEE', e.teaCoffee)
    put('TOPPING', e.topping)
    put('BREAD', e.bread)
    put('CASHIER', e.cashier)
    put('LOBBY', e.lobby)
    put('PRESENTER', e.presenter)
    if (Object.keys(row).length) levels.set(e.employeeId, row)
  }
  const own = new Set(roster.filter((r) => !r.homeStore || r.homeStore === store).map((r) => r.employeeId))
  let chart = false
  for (const id of own) if (levels.has(id)) chart = true
  if (!chart) return new Map()

  const openMin = toMin(opening || '07:00')
  let closeMin = toMin(closing || '22:00')
  if (closeMin <= openMin) closeMin += DAY
  const ops = new Set<number>()
  for (let m = Math.ceil(openMin / SLOT) * SLOT; m < Math.floor(closeMin / SLOT) * SLOT; m += SLOT) ops.add(m % DAY)

  // who stands on each slot, then the slots of every shift that has at least 2 people with it
  const present = new Map<string, string[]>()
  for (const r of roster) {
    if (r.dayType !== 'Làm' || !r.startTime || !r.endTime) continue
    const start = toMin(r.startTime)
    let end = toMin(r.endTime)
    if (end <= start) end += DAY
    for (let m = Math.ceil(start / SLOT) * SLOT; m <= end - SLOT; m += SLOT) {
      const mod = ((m % DAY) + DAY) % DAY
      if (!ops.has(mod)) continue
      const key = slotKey(addDays(r.workDate, Math.floor(m / DAY)), mod)
      const list = present.get(key) ?? []
      list.push(`${r.employeeId}|${r.workDate}`)
      present.set(key, list)
    }
  }
  const shiftSlots = new Map<string, string[]>()
  for (const [slot, people] of present) {
    if (people.length < 2) continue
    for (const k of people) shiftSlots.set(k, [...(shiftSlots.get(k) ?? []), slot])
  }
  const starts = new Map<string, number>()
  for (const r of roster) {
    if (r.dayType === 'Làm' && r.startTime) starts.set(`${r.employeeId}|${r.workDate}`, toMin(r.startTime))
  }
  return assignStationPerShift(shiftSlots, levels, starts)
}
