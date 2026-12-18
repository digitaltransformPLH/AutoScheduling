// Roster tuần, laid out like Palexy "Lịch làm việc": week navigation, sticky per-day KPI header (TC dự báo / thực tế, TCPH,
// giờ công, thời tiết, sự kiện), employees grouped Manager / FT / PT / NSO Training / Hỗ trợ, then hour x day TCPH.
import { CheckOutlined, DeleteOutlined, EditOutlined, InfoCircleOutlined, LeftOutlined, RightOutlined, SyncOutlined, WarningOutlined } from '@ant-design/icons'
import { Alert, App, Button, Empty, Popconfirm, Tooltip } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import type { BoardDay, DaySummary, RosterDay, ShiftEditBatchResult, ShiftEditRequest } from '../api/client'
import { useEditReasons, useEditShifts, useOverview, useRosterBoard, useUpdateSchedule } from '../api/hooks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { listScheduleEdits } from '../../approvals/api'
import { BoardSummary } from '../components/roster/BoardSummary'
import { type BoardRow, BoardTable } from '../components/roster/BoardTable'
import { ConfirmEditsModal, type DraftChange } from '../components/roster/ConfirmEditsModal'
import { DayTimelineCard } from '../components/roster/DayTimelineCard'
import { EmployeeDrawer } from '../components/roster/EmployeeDrawer'
import { ForecastModal } from '../components/roster/ForecastModal'
import { HourlyTcphTable } from '../components/roster/HourlyTcphTable'
import { UpdateScheduleModal } from '../components/roster/UpdateScheduleModal'
import { ShiftEditModal } from '../components/roster/ShiftEditModal'
import { StoreWeekPicker } from '../components/StoreWeekPicker'
import { addDays, ddmm, isoWeek } from '../lib/format'
import { groupOf, spanHours } from '../lib/rosterBoard'
import { useUrlFilters } from '../lib/useUrlFilters'
import { useAuth } from '../../auth/AuthContext'
import { ApiError } from '../../../shared/api/http'
import { PermissionCodes } from '../../../shared/api/types'
import { PageLoading } from '../../../shared/components/PageLoading'
import { useI18n } from '../../../shared/i18n/I18nContext'

const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const draftKey = (id: string, date: string) => `${id}|${date}`
const dayLabel = (t: (vi: string) => string, d?: RosterDay) =>
  (!d ? '—' : d.dayType === 'Làm' ? `${d.startTime} - ${d.endTime}` : t(d.offReason ?? d.dayType))

/** Saved roster day + draft edit -> what the board shows (marked isDraft). */
function withDraft(d: RosterDay, x: ShiftEditRequest): RosterDay {
  const base = { ...d, isManual: true, isDraft: true, note: x.note ?? null, shiftCode: null, shiftRole: null, skillNote: null, skillGapSlots: null, stationPlan: null }
  return x.action === 'set'
    ? { ...base, dayType: 'Làm', startTime: x.startTime, endTime: x.endTime, hours: spanHours(x.startTime ?? null, x.endTime ?? null), offReason: null }
    : { ...base, dayType: 'OFF', startTime: null, endTime: null, hours: 0, offReason: 'Chỉnh tay' }
}

/** Draft that gives back the saved day = no change. */
function sameAsSaved(d: RosterDay | undefined, x: ShiftEditRequest) {
  if (!d) return false
  const note = (x.note ?? '') === ((d.isManual && d.note) || '')
  return x.action === 'set'
    ? d.dayType === 'Làm' && d.startTime === x.startTime && d.endTime === x.endTime && note
    : d.dayType !== 'Làm'
}

export function RosterPage() {
  const { t } = useI18n()
  const { message } = App.useApp()
  const [{ store, week }, setFilters] = useUrlFilters()
  const ov = useOverview(store, week)
  const boardQ = useRosterBoard(store, week)
  // placeholder data belongs to the previous store-week: do not show its weather / actual TC / skills here
  const board = { ...boardQ, data: boardQ.isPlaceholderData ? undefined : boardQ.data }
  const [fcOpen, setFcOpen] = useState(false)
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const [editTarget, setEditTarget] = useState<{ id: string; date: string } | null>(null)
  const [tlDay, setTlDay] = useState<string | null>(null)
  // draft shift edits (not in the DB yet), sent together on "Xác nhận"
  const [drafts, setDrafts] = useState<Map<string, ShiftEditRequest>>(new Map())
  const [confirm, setConfirm] = useState<{ result: ShiftEditBatchResult | null; error: string | null } | null>(null)
  const edits = useEditShifts(store, week)
  const reasonsQ = useEditReasons()
  const reasons = reasonsQ.data ?? []
  const updater = useUpdateSchedule(store, week)
  const [updateOpen, setUpdateOpen] = useState(false)
  useEffect(() => { setTlDay(null); setDrafts(new Map()); setConfirm(null) }, [store, week])
  useEffect(() => {
    if (!drafts.size) return
    const warn = (ev: BeforeUnloadEvent) => { ev.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [drafts.size])
  const { hasPermission } = useAuth()
  const qc = useQueryClient()
  const canEditShift = hasPermission(PermissionCodes.PublishSchedule)
  // AM / OM (Báo cáo khu vực) save directly; a SM's edits outside the TCPH band wait for them
  const isEditApprover = hasPermission(PermissionCodes.PlanningAnalysisView)
  const pendingQ = useQuery({
    queryKey: ['approvals', 'edits', 'week', store, week],
    queryFn: () => listScheduleEdits({ status: 'Pending', store: store!, week: week! }),
    enabled: !!store && !!week && canEditShift,
  })
  const pending = pendingQ.data?.[0]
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
    for (const saved of [...ov.data.roster].sort((a, b) => a.sortOrder - b.sortOrder)) {
      const x = drafts.get(draftKey(saved.employeeId, saved.workDate))
      const r = x ? withDraft(saved, x) : saved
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
    const saved = new Map(ov.data.roster.map((r) => [draftKey(r.employeeId, r.workDate), r]))
    return { rows: [...map.values()], dates, weekdays, daySummary, boardDays, presets, saved }
  }, [ov.data, board.data, store, week, drafts])

  const go = (n: number) => {
    if (!week) return
    if (drafts.size && !window.confirm(t('Có {n} ca sửa tạm chưa lưu. Chuyển tuần sẽ bỏ các thay đổi này?', { n: drafts.size }))) return
    setFilters({ week: addDays(week, n) }, false)
  }
  const w = ov.data?.week
  // "Cập nhật lịch": a schedule of this week or later, user who may edit shifts
  // week without a schedule: everything but the shifts is shown, nothing can be edited until "Tạo lịch"
  const preview = !!w?.isPreview
  const canUpdate = canEditShift && !!w && !preview && !!view && addDays(w.weekStart, 6) >= today
  const openUpdate = () => {
    if (drafts.size) {
      message.warning(t('Lưu hoặc xóa {n} ca sửa tạm trước khi cập nhật lịch.', { n: drafts.size }))
      return
    }
    setUpdateOpen(true)
    updater.reset()
    updater.mutate(true)
  }

  const putDraft = (x: ShiftEditRequest) => setDrafts((prev) => {
    const next = new Map(prev)
    const k = draftKey(x.employeeId, x.workDate)
    if (sameAsSaved(view?.saved.get(k), x)) next.delete(k)
    else next.set(k, x)
    return next
  })
  // drag & drop: today and later days, working / OFF / not-scheduled ("Không xếp ca" = OFF do đã đủ người) days;
  // not leave / secondment / home store / store closed
  const canDrag = (r: BoardRow, d: string) => {
    const day = r.days[d]
    return canEditShift && !!w && !preview && !w.isStale && d >= today && !!day && ['Làm', 'OFF', 'Không xếp ca'].includes(day.dayType)
      && day.offReason !== 'Store đóng cửa'
  }
  // drop a shift block on another cell: target has a shift -> swap the two shifts; else move (source becomes OFF)
  const moveShift = (from: { id: string; date: string }, to: { id: string; date: string }) => {
    const src = view?.rows.find((r) => r.id === from.id)
    const dst = view?.rows.find((r) => r.id === to.id)
    const a = src?.days[from.date]
    const b = dst?.days[to.date]
    if (!src || !dst || !a || !b || a.dayType !== 'Làm') return
    const swap = b.dayType === 'Làm'
    const group = `${draftKey(from.id, from.date)}>${draftKey(to.id, to.date)}`   // one reason for both days
    putDraft({ employeeId: to.id, workDate: to.date, action: 'set', startTime: a.startTime, endTime: a.endTime, note: null, group })
    putDraft(swap
      ? { employeeId: from.id, workDate: from.date, action: 'set', startTime: b.startTime, endTime: b.endTime, note: null, group }
      : { employeeId: from.id, workDate: from.date, action: 'off', note: null, group })
    const at = (n: string, d: string) => `${n} ${t(view?.weekdays[d] ?? '')} ${ddmm(d)}`
    message.info(swap
      ? t('Đã đổi ca (tạm): {a} ⇄ {b}', { a: at(src.name, from.date), b: at(dst.name, to.date) })
      : t('Đã chuyển ca {start}-{end} (tạm): {a} → {b}',
        { start: a.startTime, end: a.endTime, a: at(src.name, from.date), b: at(dst.name, to.date) }))
  }
  const dropDraft = (id: string, date: string) => setDrafts((prev) => {
    const next = new Map(prev)
    next.delete(draftKey(id, date))
    return next
  })
  const changes: DraftChange[] = [...drafts.entries()].map(([k, x]) => {
    const s = view?.saved.get(k)
    return { key: k, name: s?.employeeName ?? x.employeeId, date: x.workDate, weekday: view?.weekdays[x.workDate] ? t(view.weekdays[x.workDate]) : undefined,
      from: dayLabel(t, s), to: x.action === 'set' ? `${x.startTime} - ${x.endTime}` : t('OFF (Chỉnh tay)'),
      reasonCode: x.reasonCode, note: x.note, group: x.group }
  }).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))

  const check = (list: ShiftEditRequest[] = [...drafts.values()]) => {
    setConfirm({ result: null, error: null })
    edits.mutate({ edits: list, dryRun: true }, {
      onSuccess: (r) => setConfirm({ result: r, error: null }),
      onError: (err) => setConfirm({ result: null, error: (err as Error).message }),
    })
  }
  const clearDrafts = () => {
    setDrafts(new Map())
    setConfirm(null)
    message.info(t('Đã xóa các thay đổi chưa lưu'))
  }
  // remove one change inside the confirm dialog: the rest is checked again (or the dialog closes when nothing is left)
  const removeChange = (keys: string[]) => {
    const next = new Map(drafts)
    for (const k of keys) next.delete(k)
    setDrafts(next)
    if (next.size) check([...next.values()])
    else setConfirm(null)
  }
  // reason of one change, or of both days of a drag & drop (same group): does not change the rules, so no new check
  const setReason = (k: string, reasonCode: string, note?: string | null) => setDrafts((prev) => {
    const x = prev.get(k)
    if (!x) return prev
    const next = new Map(prev)
    for (const [key, y] of prev) {
      if (key === k || (x.group && y.group === x.group)) next.set(key, { ...y, reasonCode, note: note ?? y.note ?? null })
    }
    return next
  })
  const save = () => {
    edits.mutate({ edits: [...drafts.values()], dryRun: false }, {
      onSuccess: (r) => {
        if (r.pendingApproval) {
          message.warning({ content: r.message, duration: 8 })
          void qc.invalidateQueries({ queryKey: ['approvals'] })
        } else message.success(r.message)
        setDrafts(new Map())
        setConfirm(null)
      },
      onError: (err) => message.error((err as Error).message),
    })
  }

  return (
    <main className="page page-wide">
      <div className="head">
        <div>
          <div className="kicker">{t('Lịch làm việc')}{store ? ` · Store ${store}` : ''}{w && w.demandMethod !== 'cpch' ? ' · TCPH' : ''}</div>
          <div className="rb-weeknav">
            <Button type="text" icon={<LeftOutlined />} onClick={() => go(-7)} disabled={!week} aria-label={t('Tuần trước')} />
            <div className="rb-weeknav-label">
              <b>{week ? t('Tuần {n}', { n: isoWeek(week) }) : t('Lịch làm việc')}</b>
              {week && <span>{ddmm(week)} – {ddmm(addDays(week, 6))}/{addDays(week, 6).slice(0, 4)}</span>}
            </div>
            <Button type="text" icon={<RightOutlined />} onClick={() => go(7)} disabled={!week} aria-label={t('Tuần sau')} />
            <Button size="small" shape="round" onClick={() => setFilters({ week: thisMonday }, false)} disabled={week === thisMonday}>{t('Tuần này')}</Button>
          </div>
        </div>
        <StoreWeekPicker extra={
          <>
          {canUpdate && (
            <Tooltip title={t('Lịch bận / đi hỗ trợ / nhân viên đổi sau khi tạo lịch: giữ các ca đã sửa tay và những ngày không bị ảnh hưởng, chỉ xếp lại ngày có thay đổi (từ hôm nay)')}>
              <Button icon={<SyncOutlined />} onClick={openUpdate}>{t('Cập nhật lịch')}</Button>
            </Tooltip>
          )}
          </>
        } />
      </div>

      {ov.isLoading || !week || (!view && ov.isFetching) ? <PageLoading /> : !ov.data || !view || !w ? (
        <div className="card"><Empty description={t('Chưa có lịch cho store-tuần này')} /></div>
      ) : (
        <>
          <BoardSummary week={w} days={ov.data.days} board={board.data?.days ?? []} hourly={ov.data.hourly} slots={ov.data.slots} rows={view.rows} />

          {pending && (
            <Alert type="warning" showIcon style={{ marginBottom: 10 }}
              message={pending.demandMethod === 'cpch'
                ? t('{n} ca sửa tay đang chờ AM duyệt (CPCH tuần sau khi sửa {a}, ngoài band {lo} – {hi})', {
                  n: pending.editCount, a: pending.cpchAfter?.toFixed(2) ?? '—', lo: pending.cpchMin?.toFixed(2) ?? '—', hi: pending.cpchMax?.toFixed(2) ?? '—' })
                : t('{n} ca sửa tay đang chờ AM duyệt (TCPH tuần sau khi sửa {a}, ngoài band {lo} – {hi})', {
                  n: pending.editCount, a: pending.tcphAfter?.toFixed(2) ?? '—', lo: pending.tcphMin?.toFixed(2) ?? '—', hi: pending.tcphMax?.toFixed(2) ?? '—' })}
              description={<>{t('Gửi bởi {by} lúc {at}. Lịch bên dưới chưa có các ca này.', { by: pending.requestedBy, at: pending.requestedAt })}{' '}
                <Link to="/approvals">{t('Xem ở trang Phê duyệt')}</Link></>} />
          )}
          <div className={`rb-banner ${w.isStale ? 'warn' : 'plain'}`}>
            {preview && (
              <span className="rb-preview">
                <InfoCircleOutlined />
                <b>{t('Chưa có lịch')}</b>
                <span>{t('forecast, số người cần, target và nhân viên đã có sẵn, bấm "Tạo lịch" để xếp ca')}</span>
              </span>
            )}
            {w.isStale && <WarningOutlined />}
            {w.isStale && <span>{t('Lịch cũ, cần cập nhật: lịch không còn khớp lịch bận / đi hỗ trợ / nhân viên.')}</span>}
            {w.isStale && !!w.staleReasons?.length && (
              <Tooltip title={<ul className="rb-stale-list">{w.staleReasons.map((x) => <li key={x}>{x}</li>)}</ul>}>
                <span className="rb-stale-why">{t('{n} thay đổi', { n: w.staleReasons.length })}: {w.staleReasons[0]}{w.staleReasons.length > 1 ? ' …' : ''}</span>
              </Tooltip>
            )}
            {w.isStale && canUpdate && (
              <Button size="small" type="primary" icon={<SyncOutlined />} onClick={openUpdate}>{t('Cập nhật lịch')}</Button>
            )}
            <span className="rb-legend">
              <span className="rb-chip sh-am mini">{t('Ca sáng (trước 10h)')}</span>
              <span className="rb-chip sh-mid mini">{t('Ca giữa (10–14h)')}</span>
              <span className="rb-chip sh-pm mini">{t('Ca tối (từ 14h)')}</span>
              <span className="rb-chip sh-away mini">{t('Đi hỗ trợ')}</span>
              <Tooltip title={t('Thiếu nhân viên mức 3 ở quầy bắt buộc (bảng kỹ năng)')}><span><i className="rb-gap static" />{t('Thiếu kỹ năng')}</span></Tooltip>
              {canEditShift && !preview && !w.isStale && (
                <Tooltip title={t('Kéo block ca sang ô trống / OFF để chuyển ca, sang ô có ca để đổi ca cho nhau. Thay đổi được lưu tạm, bấm Xác nhận để kiểm tra và lưu.')}>
                  <span className="rb-dnd-hint">⇄ {t('Kéo thả để đổi ca')}</span>
                </Tooltip>
              )}
            </span>
          </div>
          {boardQ.isError && (
            <Alert type="warning" showIcon style={{ marginBottom: 10 }}
              message={t('Chưa tải được thời tiết / TC thực tế / kỹ năng cho tuần này.')}
              description={boardQ.error instanceof ApiError && boardQ.error.status === 404
                ? t('API đang chạy chưa có endpoint /board (bản cũ): khởi động lại API bản mới.')
                : String((boardQ.error as Error)?.message ?? '')} />
          )}

          {drafts.size > 0 && (
            <div className="rb-draftbar">
              <EditOutlined />
              <span><b>{t('{n} ca đã sửa tạm, chưa lưu.', { n: drafts.size })}</b> {t(w?.demandMethod === 'cpch' ? 'Số người theo giờ, CPCH và giờ công trên trang được tính lại sau khi lưu.' : 'Số người theo giờ, TCPH và giờ công trên trang được tính lại sau khi lưu.')}</span>
              <span className="rb-draftbar-actions">
                <Popconfirm title={t('Xóa {n} thay đổi chưa lưu?', { n: drafts.size })} description={t('Lịch trở về như đang lưu.')} okText={t('Xóa')}
                  cancelText={t('Không')} okButtonProps={{ danger: true }} onConfirm={clearDrafts}>
                  <Button danger icon={<DeleteOutlined />} disabled={edits.isPending}>{t('Xóa thay đổi chưa lưu')}</Button>
                </Popconfirm>
                <Button type="primary" icon={<CheckOutlined />} loading={edits.isPending && !confirm} onClick={() => check()}>{t('Xác nhận')}</Button>
              </span>
            </div>
          )}

          <div className="card rb-card">
            <BoardTable store={store!} week={w} dates={view.dates} weekdays={view.weekdays} daySummary={view.daySummary}
              board={view.boardDays} hourly={ov.data.hourly} rows={view.rows} periodStart={board.data?.periodStart}
              periodEnd={board.data?.periodEnd} prevWeek={board.data?.prevWeek} today={today} onOpenForecast={() => setFcOpen(true)}
              onEmployeeClick={(r) => setDrawerId(r.id)} onCellClick={(r, d) => { if (!preview) setEditTarget({ id: r.id, date: d }) }}
              canDrag={canDrag} onShiftDrop={moveShift}
              onDayClick={setTlDay} selectedDay={tlDay} />
          </div>

          {tlDay && view.daySummary[tlDay] && (
            <DayTimelineCard week={w} days={ov.data.days} day={view.daySummary[tlDay]} hourly={ov.data.hourly}
              roster={view.rows.flatMap((r) => Object.values(r.days))}
              slots={ov.data.slots ?? []} skills={board.data?.employees} promotions={board.data?.promotions} onSelect={setTlDay} onClose={() => setTlDay(null)}
              draftCount={drafts.size} onConfirm={() => { setTlDay(null); check() }} onDiscard={clearDrafts}
              edit={{
                canEdit: (id, date) => { const row = view.rows.find((x) => x.id === id); return !!row && canDrag(row, date) },
                onSet: (id, date, start, end) => putDraft({ employeeId: id, workDate: date, action: 'set', startTime: start, endTime: end, note: null }),
                onOff: (id, date) => putDraft({ employeeId: id, workDate: date, action: 'off', note: null }),
              }} />
          )}

          <HourlyTcphTable week={w} dates={view.dates} weekdays={view.weekdays} hourly={ov.data.hourly} slotRows={ov.data.slots ?? []} roster={ov.data.roster}
            actualHourly={board.data?.actualHourly ?? []} daySummary={view.daySummary} board={view.boardDays} today={today} />

          <ForecastModal open={fcOpen} onClose={() => setFcOpen(false)} dates={view.dates} weekdays={view.weekdays}
            days={view.daySummary} board={view.boardDays} />

          <EmployeeDrawer open={!!drawerId} onClose={() => setDrawerId(null)} row={view.rows.find((r) => r.id === drawerId) ?? null}
            store={store!} week={w.weekStart} availabilityWeek={w.availabilityWeek} weekdays={view.weekdays}
            canEditEmployee={canEditEmployee} onEditShift={(d) => drawerId && setEditTarget({ id: drawerId, date: d })} />

          <ShiftEditModal open={!!editTarget} onClose={() => setEditTarget(null)}
            row={view.rows.find((r) => r.id === editTarget?.id) ?? null} date={editTarget?.date ?? null}
            weekday={editTarget ? view.weekdays[editTarget.date] : undefined} opening={w.openingTime} closing={w.closingTime}
            presets={view.presets} canEdit={canEditShift && !w.isStale} stale={canEditShift && !!w.isStale} onDraft={putDraft}
            onDiscard={() => editTarget && dropDraft(editTarget.id, editTarget.date)}
            hasDraft={!!editTarget && drafts.has(draftKey(editTarget.id, editTarget.date))}
            reasons={reasons} draft={editTarget ? drafts.get(draftKey(editTarget.id, editTarget.date)) : undefined}
            lockedReason={editTarget && editTarget.date < today
              ? t('Không sửa ca của ngày đã qua. Chỉ sửa từ hôm nay ({d}) trở đi.', { d: ddmm(today) }) : null} />

          <UpdateScheduleModal open={updateOpen} onClose={() => setUpdateOpen(false)} weekdays={view.weekdays} stale={!!w.isStale}
            checking={updater.isPending && !updater.data} saving={updater.isPending && !!updater.data}
            result={updater.data ?? null} error={updater.error ? (updater.error as Error).message : null}
            onSave={() => updater.mutate(false, {
              onSuccess: (r) => { if (r.saved) { message.success(r.message); setUpdateOpen(false) } },
            })} />

          <ConfirmEditsModal open={!!confirm} onClose={() => setConfirm(null)} checking={!!confirm && !confirm.result && !confirm.error}
            saving={edits.isPending && !!confirm?.result} result={confirm?.result ?? null} error={confirm?.error} changes={changes}
            onSave={save} onRemove={removeChange} onClear={clearDrafts} reasons={reasons} onReason={setReason}
            needsApproval={!isEditApprover && needsApproval(confirm?.result ?? null)} />
        </>
      )}
    </main>
  )
}

/** Same rule as the API (ScheduleApprovalService.NeedsApproval): week TCPH after the edits outside the band and not
 * closer to the target than before -> the save becomes a request for an AM / OM. */
function needsApproval(r: ShiftEditBatchResult | null) {
  const a = r?.after
  if (a?.method === 'cpch') {
    if (a.cpch == null || a.cpchMin == null || a.cpchMax == null) return false
    if (a.cpch >= a.cpchMin && a.cpch <= a.cpchMax) return false
    const b = r?.before?.cpch
    if (b != null && a.cpchTarget != null) return Math.abs(a.cpch - a.cpchTarget) > Math.abs(b - a.cpchTarget) + 1e-6
    return true
  }
  if (a?.tcph == null || a.tcphMin == null || a.tcphMax == null) return false
  if (a.tcph >= a.tcphMin && a.tcph <= a.tcphMax) return false
  const b = r?.before?.tcph
  if (b != null && a.tcphTarget != null) return Math.abs(a.tcph - a.tcphTarget) > Math.abs(b - a.tcphTarget) + 1e-6
  return true
}
