// Roster tuần, laid out like Palexy "Lịch làm việc": week navigation, sticky per-day KPI header (TC dự báo / thực tế, TCPH,
// giờ công, thời tiết, sự kiện), employees grouped Manager / FT / PT / NSO Training / Hỗ trợ, then hour x day TCPH.
import { LeftOutlined, RightOutlined, WarningOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Tooltip } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import type { BoardDay, DaySummary } from '../api/client'
import { useOverview, useRosterBoard } from '../api/hooks'
import { BoardSummary } from '../components/roster/BoardSummary'
import { type BoardRow, BoardTable } from '../components/roster/BoardTable'
import { DayTimelineCard } from '../components/roster/DayTimelineCard'
import { EmployeeDrawer } from '../components/roster/EmployeeDrawer'
import { ForecastModal } from '../components/roster/ForecastModal'
import { HourlyTcphTable } from '../components/roster/HourlyTcphTable'
import { ShiftEditModal } from '../components/roster/ShiftEditModal'
import { StoreWeekPicker } from '../components/StoreWeekPicker'
import { addDays, ddmm, fmt, isoWeek } from '../lib/format'
import { groupOf } from '../lib/rosterBoard'
import { useUrlFilters } from '../lib/useUrlFilters'
import { useAuth } from '../../auth/AuthContext'
import { ApiError } from '../../../shared/api/http'
import { PermissionCodes } from '../../../shared/api/types'
import { PageLoading } from '../../../shared/components/PageLoading'

const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function RosterPage() {
  const [{ store, week }, setFilters] = useUrlFilters()
  const ov = useOverview(store, week)
  const boardQ = useRosterBoard(store, week)
  // placeholder data belongs to the previous store-week: do not show its weather / actual TC / skills here
  const board = { ...boardQ, data: boardQ.isPlaceholderData ? undefined : boardQ.data }
  const [fcOpen, setFcOpen] = useState(false)
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [editTarget, setEditTarget] = useState<{ id: string; date: string } | null>(null)
  const [tlDay, setTlDay] = useState<string | null>(null)
  useEffect(() => { setTlDay(null) }, [store, week])
  const { hasPermission } = useAuth()
  const canEditShift = hasPermission(PermissionCodes.PublishSchedule)
  const canEditEmployee = hasPermission(PermissionCodes.EmployeeManage)
  const today = localIso()
  const thisMonday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))

  const view = useMemo(() => {
    // only the selected store-week: while the store changes the URL has no week for a moment and the query keeps
    // the previous store's data as placeholder
    if (!ov.data || !store || ov.data.week.storeCode !== store || ov.data.week.weekStart !== week) return null
    const weekdays: Record<string, string> = {}
    const map = new Map<string, BoardRow>()
    const skills = new Map((board.data?.employees ?? []).map((e) => [e.employeeId, e]))
    for (const r of [...ov.data.roster].sort((a, b) => a.sortOrder - b.sortOrder)) {
      weekdays[r.workDate] = r.weekday
      const row = map.get(r.employeeId) ?? {
        id: r.employeeId, name: r.employeeName, position: r.position, type: r.employmentType, laborGroup: r.laborGroup,
        home: r.homeStore ?? null, group: groupOf(r, store), days: {}, weekHours: 0, weekDays: 0, skill: skills.get(r.employeeId),
      }
      row.days[r.workDate] = r
      if (r.dayType === 'Làm') row.weekHours += r.hours
      if (r.dayType === 'Làm' || r.dayType === 'Đi hỗ trợ') row.weekDays += 1
      map.set(r.employeeId, row)
    }
    for (const d of ov.data.days) weekdays[d.workDate] = d.weekday
    const dates = Array.from({ length: 7 }, (_, i) => addDays(ov.data!.week.weekStart, i))
    const daySummary: Record<string, DaySummary> = Object.fromEntries(ov.data.days.map((d) => [d.workDate, d]))
    const boardDays: Record<string, BoardDay> = Object.fromEntries((board.data?.days ?? []).map((d) => [d.workDate, d]))
    // shift times used this week (quick picks in the edit dialog), most used first
    const used = new Map<string, { start: string; end: string; n: number }>()
    for (const r of ov.data.roster) {
      if (r.dayType !== 'Làm' || !r.startTime || !r.endTime) continue
      const k = `${r.startTime}-${r.endTime}`
      used.set(k, { start: r.startTime, end: r.endTime, n: (used.get(k)?.n ?? 0) + 1 })
    }
    const presets = [...used.values()].sort((a, b) => b.n - a.n || a.start.localeCompare(b.start))
    return { rows: [...map.values()], dates, weekdays, daySummary, boardDays, presets }
  }, [ov.data, board.data, store, week])

  const go = (n: number) => week && setFilters({ week: addDays(week, n) }, false)
  const w = ov.data?.week

  return (
    <main className="page page-wide">
      <div className="head">
        <div>
          <div className="kicker">Roster tuần{store ? ` · Store ${store}${w?.storeName ? ` · ${w.storeName}` : ''}` : ''}</div>
          <div className="rb-weeknav">
            <Button type="text" icon={<LeftOutlined />} onClick={() => go(-7)} disabled={!week} aria-label="Tuần trước" />
            <div className="rb-weeknav-label">
              <b>{week ? `Tuần ${isoWeek(week)}` : 'Roster tuần'}</b>
              {week && <span>{ddmm(week)} – {ddmm(addDays(week, 6))}/{addDays(week, 6).slice(0, 4)}</span>}
            </div>
            <Button type="text" icon={<RightOutlined />} onClick={() => go(7)} disabled={!week} aria-label="Tuần sau" />
            <Button size="small" shape="round" onClick={() => setFilters({ week: thisMonday }, false)} disabled={week === thisMonday}>Tuần này</Button>
          </div>
        </div>
        <StoreWeekPicker />
      </div>

      {ov.isLoading || !week || (!view && ov.isFetching) ? <PageLoading /> : !ov.data || !view || !w ? (
        <div className="card"><Empty description="Chưa có lịch cho store-tuần này" /></div>
      ) : (
        <>
          <div className={`rb-banner ${w.isStale ? 'warn' : 'plain'}`}>
            {w.isStale && <WarningOutlined />}
            {w.isStale && <span>Lịch cũ, cần chạy lại: điều động của tuần đã đổi sau khi tạo lịch.</span>}
            <span className="rb-legend">
              <span className="rb-chip sh-am mini">Ca sáng (trước 10h)</span>
              <span className="rb-chip sh-mid mini">Ca giữa (10–14h)</span>
              <span className="rb-chip sh-pm mini">Ca tối (từ 14h)</span>
              <span className="rb-chip sh-away mini">Đi hỗ trợ</span>
              <Tooltip title="Thiếu nhân viên level 3 ở quầy bắt buộc (Proficiency)"><span><i className="rb-gap static" />Thiếu skill</span></Tooltip>
            </span>
          </div>
          {boardQ.isError && (
            <Alert type="warning" showIcon style={{ marginBottom: 10 }}
              message="Chưa tải được thời tiết / TC thực tế / skill cho tuần này."
              description={boardQ.error instanceof ApiError && boardQ.error.status === 404
                ? 'API đang chạy chưa có endpoint /board (bản cũ): khởi động lại API bản mới.'
                : String((boardQ.error as Error)?.message ?? '')} />
          )}

          <div className="card rb-card">
            <BoardTable store={store!} week={w} dates={view.dates} weekdays={view.weekdays} daySummary={view.daySummary}
              board={view.boardDays} hourly={ov.data.hourly} rows={view.rows} periodStart={board.data?.periodStart}
              periodEnd={board.data?.periodEnd} prevWeek={board.data?.prevWeek} today={today} onOpenForecast={() => setFcOpen(true)}
              onEmployeeClick={(r) => setDrawerId(r.id)} onCellClick={(r, d) => setEditTarget({ id: r.id, date: d })}
              onDayClick={setTlDay} selectedDay={tlDay} />
          </div>

          {tlDay && view.daySummary[tlDay] && (
            <DayTimelineCard week={w} days={ov.data.days} day={view.daySummary[tlDay]} roster={ov.data.roster} hourly={ov.data.hourly}
              onSelect={setTlDay} onClose={() => setTlDay(null)} />
          )}

          <BoardSummary week={w} days={ov.data.days} board={board.data?.days ?? []} hourly={ov.data.hourly} />

          <HourlyTcphTable week={w} dates={view.dates} weekdays={view.weekdays} hourly={ov.data.hourly}
            actualHourly={board.data?.actualHourly ?? []} daySummary={view.daySummary} board={view.boardDays} today={today} />

          <div className="foot">
            <span>Giờ tuần / ngày công · kỳ lương 26–25 theo các lịch đã tạo của store · Mức = level cao nhất trong 6 quầy (Proficiency)
              · ✎ = ca sửa tay{w.manualEdits ? ` (${w.manualEdits} ngày)` : ''}</span>
            <span>TCPH tuần {fmt(w.weeklyTcph, 2)} · target {fmt(w.tcphTarget, 2)}</span>
          </div>

          <ForecastModal open={fcOpen} onClose={() => setFcOpen(false)} dates={view.dates} weekdays={view.weekdays}
            days={view.daySummary} board={view.boardDays} />

          <EmployeeDrawer open={!!drawerId} onClose={() => setDrawerId(null)} row={view.rows.find((r) => r.id === drawerId) ?? null}
            store={store!} week={w.weekStart} availabilityWeek={w.availabilityWeek} weekdays={view.weekdays}
            canEditEmployee={canEditEmployee} onEditShift={(d) => drawerId && setEditTarget({ id: drawerId, date: d })} />

          <ShiftEditModal open={!!editTarget} onClose={() => setEditTarget(null)} store={store!} week={w.weekStart}
            row={view.rows.find((r) => r.id === editTarget?.id) ?? null} date={editTarget?.date ?? null}
            weekday={editTarget ? view.weekdays[editTarget.date] : undefined} opening={w.openingTime} closing={w.closingTime}
            presets={view.presets} canEdit={canEditShift && !w.isStale} />
        </>
      )}
    </main>
  )
}
