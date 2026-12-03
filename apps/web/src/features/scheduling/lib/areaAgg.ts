// Totals of a group of stores (OM / AM / area) for the area report.
// Ratios are recomputed from sums (never averages of the stores' ratios); TCPH / target / coverage use scheduled stores only.
import type { AreaStoreRow } from '../api/client'

export type Agg = {
  stores: number
  scheduled: number
  stale: number
  failed: number
  none: number
  forecastTc: number | null
  actualTc: number | null
  /** every store of the group has 7 days of actual bills */
  actualFull: boolean
  laborHours: number | null
  nsoHours: number | null
  alHours: number | null
  targetHoursMin: number | null
  targetHoursMax: number | null
  tcph: number | null
  actualTcph: number | null
  tcphTarget: number | null
  tcphMin: number | null
  tcphMax: number | null
  /** scheduled stores with weekly TCPH inside the band */
  inBand: number
  staffCoveragePct: number | null
  managerCoveragePct: number | null
  skillCoveragePct: number | null
  missingStaffHours: number
  /** open hour slots with fewer staff than needed */
  staffGapSlots: number
  hoursWithoutManager: number
  estLaborCost: number | null
  estLaborCostPct: number | null
  errors: number
  warnings: number
  /** stores without a usable schedule in the selected week */
  notScheduled: number
}

const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0)

export function aggregate(rows: AreaStoreRow[], bandPct: number): Agg {
  const done = rows.filter((r) => r.laborHours != null)
  const withFc = rows.filter((r) => r.forecastTc != null)
  const withAct = rows.filter((r) => r.actualTc != null)
  const labor = sum(done.map((r) => r.laborHours))
  const fcDone = sum(done.map((r) => r.forecastTc))
  const tgt = done.filter((r) => r.tcphTarget)
  const need = sum(tgt.map((r) => (r.forecastTc ?? 0) / r.tcphTarget!))
  const tcphTarget = need > 0 ? sum(tgt.map((r) => r.forecastTc)) / need : null
  const needed = sum(done.map((r) => r.neededStaffHours))
  const missing = sum(done.map((r) => r.missingStaffHours))
  const slots = sum(done.map((r) => r.slots))
  const noMgr = sum(done.map((r) => r.hoursWithoutManager))
  const skill = done.filter((r) => r.skillCoveragePct != null && r.slots > 0)
  const skillSlots = sum(skill.map((r) => r.slots))
  const cost = done.filter((r) => r.estLaborCost != null)
  const rev = sum(cost.map((r) => r.estRevenue))
  const actFullSched = done.length > 0 && done.every((r) => r.actualTc != null && r.actualDays >= 7)
  return {
    stores: rows.length,
    scheduled: rows.filter((r) => r.status === 'Có lịch').length,
    stale: rows.filter((r) => r.status === 'Lịch cũ').length,
    failed: rows.filter((r) => r.status === 'Không xếp được').length,
    none: rows.filter((r) => r.status === 'Chưa có lịch').length,
    notScheduled: rows.filter((r) => r.status === 'Chưa có lịch' || r.status === 'Không xếp được').length,
    forecastTc: withFc.length ? sum(withFc.map((r) => r.forecastTc)) : null,
    actualTc: withAct.length ? sum(withAct.map((r) => r.actualTc)) : null,
    actualFull: rows.length > 0 && rows.every((r) => r.actualTc != null && r.actualDays >= 7),
    laborHours: done.length ? labor : null,
    nsoHours: done.length ? sum(done.map((r) => r.nsoHours)) : null,
    alHours: done.length ? sum(done.map((r) => r.alHours)) : null,
    targetHoursMin: done.length ? sum(done.map((r) => r.targetHoursMin)) : null,
    targetHoursMax: done.length ? sum(done.map((r) => r.targetHoursMax)) : null,
    tcph: labor > 0 ? fcDone / labor : null,
    actualTcph: actFullSched && labor > 0 ? sum(done.map((r) => r.actualTc)) / labor : null,
    tcphTarget,
    tcphMin: tcphTarget == null ? null : tcphTarget * (1 - bandPct),
    tcphMax: tcphTarget == null ? null : tcphTarget * (1 + bandPct),
    inBand: done.filter((r) => r.tcphInTarget).length,
    staffCoveragePct: needed > 0 ? (100 * (needed - missing)) / needed : null,
    managerCoveragePct: slots > 0 ? (100 * (slots - noMgr)) / slots : null,
    skillCoveragePct: skillSlots > 0 ? sum(skill.map((r) => r.skillCoveragePct! * r.slots)) / skillSlots : null,
    missingStaffHours: missing,
    staffGapSlots: sum(done.map((r) => r.staffGapSlots ?? 0)),
    hoursWithoutManager: noMgr,
    estLaborCost: cost.length ? sum(cost.map((r) => r.estLaborCost)) : null,
    estLaborCostPct: cost.length && rev > 0 ? (100 * sum(cost.map((r) => r.estLaborCost))) / rev : null,
    errors: sum(rows.map((r) => r.errorCount)),
    warnings: sum(rows.map((r) => r.warningCount)),
  }
}

/** One store as a group of one (same columns as OM / AM rows). */
export const storeAgg = (r: AreaStoreRow, bandPct: number) => aggregate([r], bandPct)
