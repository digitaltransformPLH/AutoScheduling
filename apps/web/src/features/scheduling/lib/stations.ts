// Same placement as auto_scheduling.validation.skills.assign_station_per_shift.
// ONE station for the whole shift, filled by arrival order: people who start earlier take the higher priority station
// (Cashier > Tea/Coffee Prep > Topping > Presenter > Bread prep > Lobby). Skill only decides who among people starting together.
// A slot with fewer than 2 people gives no station. No chart -> no station. Ties keep the employee id order.
// [DECISION 18-Dec-2026] Managers (not Training) stand at MOD for the whole shift; the six stations go to FT / PT only,
// and one FT / PT next to the MOD holds Cashier (validation.skills.station_plans_for_shifts with mod_ids).
import type { BoardEmployee, RosterDay } from '../api/client'
import { isManagerPos, toMin } from './format'

export const MOD = 'MOD'
/** Python Employee.counts_as_mod: manager position, labor group not Training. */
export const countsAsMod = (r: { position: string; laborGroup: string }) => isManagerPos(r.position) && !/^Training$/i.test(r.laborGroup)

const PRIORITY = ['CASHIER', 'TEA_COFFEE', 'TOPPING', 'PRESENTER', 'BREAD', 'LOBBY'] as const
const EXTRA_ORDER = ['TEA_COFFEE', 'TOPPING', 'CASHIER', 'PRESENTER', 'BREAD', 'LOBBY'] as const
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
  // Shifts still without a station (more than six people on the floor) take the station with the fewest holders at their
  // first slot, ties in EXTRA_ORDER: 7th = Tea/Coffee Prep, 8th = Topping, 9th = Cashier, ... 13th = Tea/Coffee Prep again.
  const holders = new Map<string, Map<string, number>>(PRIORITY.map((s) => [s, new Map<string, number>()]))
  const bump = (s: string, slots: string[]) => {
    const h = holders.get(s)!
    for (const m of slots) h.set(m, (h.get(m) ?? 0) + 1)
  }
  for (const o of order) if (out.has(o.key)) bump(out.get(o.key)!, o.slots)
  for (const o of order) {
    if (out.has(o.key)) continue
    const s = [...EXTRA_ORDER].sort(
      (a, b) => (holders.get(a)!.get(o.slots[0]) ?? 0) - (holders.get(b)!.get(o.slots[0]) ?? 0)
        || EXTRA_ORDER.indexOf(a) - EXTRA_ORDER.indexOf(b),
    )[0]
    out.set(o.key, s)
    bump(s, o.slots)
  }
  // Repair, same as the Python side: "free at the start" ignores that a holder may leave soon. Move a shift to the station that
  // leaves the least cost unheld while it strictly helps; ties go to the higher skill level, then PRIORITY order.
  const nOn = new Map<string, number>()
  for (const o of order) for (const m of o.slots) nOn.set(m, (nOn.get(m) ?? 0) + 1)
  const held = (s: string, m: string) => (holders.get(s)!.get(m) ?? 0) > 0
  // Cashier (100) and one barista (50) are always needed once two people are on the floor; the other stations of the first
  // min(n, 6) of PRIORITY cost their weight. With two people a Topping holder is as good as Tea/Coffee.
  const unheld = (m: string) => {
    const n = nOn.get(m) ?? 0
    if (n < 1) return 0
    let pen = 0
    if (!held('CASHIER', m)) pen += 100
    if (n < 2) return pen
    const barista = held('TEA_COFFEE', m) || held('TOPPING', m)
    if (!barista) pen += 50
    for (const st of PRIORITY.slice(1, Math.min(n, PRIORITY.length))) {
      if (!held(st, m) && !((st === 'TEA_COFFEE' || st === 'TOPPING') && n === 2 && barista)) pen += WEIGHT[st]
    }
    return pen
  }
  const shift = (slots: string[], a: string, b: string) => {
    for (const m of slots) {
      holders.get(a)!.set(m, (holders.get(a)!.get(m) ?? 0) - 1)
      holders.get(b)!.set(m, (holders.get(b)!.get(m) ?? 0) + 1)
    }
  }
  for (let pass = 0; pass < 10; pass++) {
    let moved = false
    for (const o of order) {
      const cur = out.get(o.key)!
      const before = o.slots.reduce((a, m) => a + unheld(m), 0)
      let best: { gain: number; level: number; st: string } | null = null
      for (const st of PRIORITY) {
        if (st === cur) continue
        shift(o.slots, cur, st)
        const gain = before - o.slots.reduce((a, m) => a + unheld(m), 0)
        shift(o.slots, st, cur)
        if (gain <= 0) continue
        const level = levels.get(o.key.split('|')[0])?.[st] ?? 1
        if (!best || gain > best.gain || (gain === best.gain && level > best.level)) best = { gain, level, st }
      }
      if (best) {
        shift(o.slots, cur, best.st)
        out.set(o.key, best.st)
        moved = true
      }
    }
    if (!moved) break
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
  const mods = new Set(roster.filter((r) => r.dayType === 'Làm' && countsAsMod(r)).map((r) => `${r.employeeId}|${r.workDate}`))
  const shiftSlots = new Map<string, string[]>()
  const modKeys = new Set<string>()
  for (const [slot, people] of present) {
    if (people.length < 2) continue
    for (const k of people) {
      if (mods.has(k)) modKeys.add(k)
      else shiftSlots.set(k, [...(shiftSlots.get(k) ?? []), slot])
    }
  }
  const starts = new Map<string, number>()
  for (const r of roster) {
    if (r.dayType === 'Làm' && r.startTime) starts.set(`${r.employeeId}|${r.workDate}`, toMin(r.startTime))
  }
  const out = assignStationPerShift(shiftSlots, levels, starts)
  for (const k of modKeys) out.set(k, MOD)
  return out
}
