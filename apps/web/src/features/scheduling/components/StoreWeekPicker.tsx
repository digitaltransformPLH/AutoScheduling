// Store + week selectors shared by the pages (state on the URL), plus "Tạo lịch" (engine run) and File 2 export.
import { DownloadOutlined, SwapOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, App, Button, Progress, Select, Space, Spin, Tooltip } from 'antd'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { fileUrl, type PlanPriority } from '../api/client'
import { PriorityCompareModal } from './PriorityCompareModal'
import { useAuth } from '../../auth/AuthContext'
import { PermissionCodes } from '../../../shared/api/types'
import { useI18n } from '../../../shared/i18n/I18nContext'
import { useForecastWeeks, useMeta, useRuns, useSchedules, useStartRun, useStores } from '../api/hooks'
import { addDays, ddmm, isoWeek } from '../lib/format'
import { useUrlFilters } from '../lib/useUrlFilters'

type Props = {
  showActions?: boolean; showWeek?: boolean; readyOnly?: boolean
  /** more buttons after "Download lịch làm việc" (e.g. "Báo cáo" of the Lịch làm việc page) */
  extra?: ReactNode
}

/** Monday after the current week, Vietnam time (SPEC 8.4: only later weeks can be scheduled; the API refuses the others). */
function firstPlanningWeek(now = new Date()) {
  const vn = new Date(now.getTime() + 7 * 3600_000)                       // UTC+7, read with getUTC*
  const day = (vn.getUTCDay() + 6) % 7
  const monday = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() - day + 7)
  return new Date(monday).toISOString().slice(0, 10)
}

// every store of the user's scope (04-Dec-2026: was ready stores only); a store missing inputs cannot run the engine
export function StoreWeekPicker({ showActions = true, showWeek = true, readyOnly = false, extra }: Props) {
  const [{ store, week }, setFilters] = useUrlFilters()
  const { t, lang } = useI18n()
  const { message, modal } = App.useApp()
  const { hasPermission } = useAuth()
  const canRun = hasPermission(PermissionCodes.PublishSchedule)
  const stores = useStores(readyOnly)
  const schedules = useSchedules(showWeek ? store : null)
  const fweeks = useForecastWeeks()
  const runs = useRuns(store, showActions && canRun)
  const start = useStartRun()
  const [compareOpen, setCompareOpen] = useState(false)
  const backTest = useMeta().data?.backTest ?? false

  // default store / week: first ready store the user may see (also when the URL names a store outside their list),
  // its latest scheduled week (else latest forecast week)
  useEffect(() => {
    if (!stores.data?.length) return
    if (!store || !stores.data.some((s) => s.storeCode === store)) setFilters({ store: stores.data[0].storeCode })
  }, [store, stores.data, setFilters])
  useEffect(() => {
    if (showWeek && store && !week && schedules.data && fweeks.data) {
      const w = schedules.data[0]?.weekStart ?? fweeks.data[0]?.weekStart
      if (w) setFilters({ week: w })
    }
  }, [store, week, schedules.data, fweeks.data, setFilters, showWeek])

  const weekOptions = useMemo(() => {
    const done = new Map((schedules.data ?? []).map((s) => [s.weekStart, s]))
    const all = new Set([...(fweeks.data ?? []).map((f) => f.weekStart), ...done.keys()])
    return [...all].sort().reverse().map((w) => {
      const s = done.get(w)
      return {
        value: w,
        label: `${t('Tuần {n}', { n: isoWeek(w) })} · ${ddmm(w)} – ${ddmm(addDays(w, 6))}${s ? '' : ` · ${t('chưa có lịch')}`}`,
      }
    })
  }, [schedules.data, fweeks.data, t])

  const active = runs.data?.find((r) => r.storeCode === store && r.weekStart === week && (r.status === 'queued' || r.status === 'running'))
  const lastRunId = useRef<number | null>(null)
  useEffect(() => {
    // tell the user when the run started from this page finishes
    const r = runs.data?.find((x) => x.runId === lastRunId.current)
    if (r && (r.status === 'done' || r.status === 'failed')) {
      if (r.status === 'done') message.success(t('Hoàn thành'))
      else message.error(t('Xếp lịch thất bại: {m}', { m: r.message ?? '' }))
      lastRunId.current = null
    }
  }, [runs.data, t, message])

  // "Đang tạo lịch" banner: seconds since the run was seen queued / running (or since the click)
  const working = !!active || start.isPending
  const [since, setSince] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!working) { setSince(null); return }
    setSince((s) => s ?? Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [working])
  const elapsed = since ? Math.max(0, Math.round((now - since) / 1000)) : 0

  const current = schedules.data?.find((s) => s.weekStart === week)
  const first = firstPlanningWeek()
  const pastWeek = !!week && !backTest && week < first
  const hasSchedule = !!current
  // inputs the engine needs (same rule as sched.vw_store_list.ReadyToSchedule, plus the forecast)
  const storeItem = stores.data?.find((s) => s.storeCode === store)
  const missing = storeItem
    ? [
        !storeItem.tcphTarget && t('TCPH target (Cấu hình cửa hàng)'),
        !storeItem.openingTime && t('giờ mở cửa'),
        !storeItem.employeeCount && t('nhân viên đang làm'),
        !storeItem.hasForecast && t('forecast'),
      ].filter(Boolean)
    : []
  const run = () => {
    if (!store || !week) return
    const manual = current?.manualEdits ?? 0
    const stored = current ? (current.demandMethod === 'cpch' ? 'cpch' : 'tcph') : null
    const other = stored !== null && stored !== 'cpch'
    if (manual > 0 || other) {
      modal.confirm({
        title: other
          ? t('Tạo lại lịch bằng {m} sẽ thay lịch {old}', { m: 'CPCH', old: 'TCPH' })
          : t('Tạo lại lịch sẽ thay toàn bộ lịch tuần này'),
        content: [
          other ? t('Mỗi store-tuần chỉ giữ một lịch. Lịch {old} đang lưu sẽ bị thay.', { old: 'TCPH' }) : '',
          manual > 0 ? t('Tuần này có {n} ngày đã sửa ca bằng tay; các chỉnh sửa này sẽ mất sau khi engine tạo lại lịch.', { n: manual }) : '',
        ].filter(Boolean).join(' '),
        okText: t('Vẫn tạo lại'),
        okButtonProps: { danger: true },
        cancelText: t('Không'),
        onOk: () => startRun(),
      })
      return
    }
    startRun()
  }
  // from the comparison dialog: plan with the chosen way (replaces the stored schedule)
  const useWay = (p: PlanPriority, keepBoth = true) => {
    const manual = current?.manualEdits ?? 0
    const go = () => { setCompareOpen(false); startRun(p, keepBoth) }
    if (manual > 0) {
      modal.confirm({
        title: t('Tạo lại lịch sẽ thay toàn bộ lịch tuần này'),
        content: t('Tuần này có {n} ngày đã sửa ca bằng tay; các chỉnh sửa này sẽ mất sau khi engine tạo lại lịch.', { n: manual }),
        okText: t('Vẫn tạo lại'), okButtonProps: { danger: true }, cancelText: t('Không'), onOk: go,
      })
      return
    }
    go()
  }
  const startRun = (priority?: PlanPriority, keepBoth?: boolean) => {
    if (!store || !week) return
    start.mutate({ storeCode: store, weekStart: week, priority, keepBoth }, {
      onSuccess: (r) => { lastRunId.current = r.data.runId; message.info(t('Đang xếp lịch store {store}…', { store })) },
      onError: (e) => message.error(String((e as Error).message)),
    })
  }

  return (
    <>
    <div className="filters">
      <div className="field">
        <label>{lang === 'en' ? 'Store' : 'Cửa hàng'}</label>
        <Select style={{ minWidth: 260 }} value={store ?? undefined} loading={stores.isLoading} showSearch optionFilterProp="label"
          onChange={(v) => setFilters({ store: v }, false)}
          options={(stores.data ?? []).map((s) => ({ value: s.storeCode, label: `${s.storeCode} · ${s.storeName}` }))} />
      </div>
      {showWeek && (
        <div className="field">
          <label>{t('Tuần')}</label>
          <Select style={{ minWidth: 250 }} value={week ?? undefined} onChange={(v) => setFilters({ week: v }, false)} options={weekOptions} />
        </div>
      )}
      {showActions && (
        // same structure as the Select fields (label row + control) so the buttons line up with the selects
        <div className="field">
          <label aria-hidden>&nbsp;</label>
          <Space align="center">
            {canRun && (
              <Tooltip title={missing.length
                ? t('Store chưa đủ dữ liệu để tạo lịch, thiếu: {m}', { m: missing.join(', ') })
                : pastWeek
                ? t('Không tạo lịch cho tuần đã qua hoặc tuần hiện tại. Chỉ tạo lịch từ tuần {d} trở đi.', { d: `${ddmm(first)}/${first.slice(0, 4)}` })
                : t('Chạy engine cho store-tuần này (lịch cũ sẽ bị thay)')}>
                <Button type="primary" icon={<ThunderboltOutlined />} loading={!!active || start.isPending} onClick={run}
                  disabled={!store || !week || pastWeek || missing.length > 0}>
                  {active ? t('Đang xếp lịch…') : hasSchedule ? t('Tạo lại lịch {m}', { m: 'CPCH' }) : t('Tạo lịch {m}', { m: 'CPCH' })}
                </Button>
              </Tooltip>
            )}
            {canRun && (
              <Tooltip title={t('Xếp thử 2 cách (theo target / đảm bảo đủ người) trong bộ nhớ và so sánh giờ công, CPCH, thiếu / dư người')}>
                <Button icon={<SwapOutlined />} disabled={!store || !week || missing.length > 0 || !!active || start.isPending}
                  onClick={() => setCompareOpen(true)}>{t('So sánh 2 cách xếp')}</Button>
              </Tooltip>
            )}
            {/* a <button> (not href/<a>) so it lines up with "Tạo lại lịch" */}
            <Button icon={<DownloadOutlined />} disabled={!hasSchedule}
              onClick={() => { window.location.href = fileUrl(`/schedules/${store}/${week}/file2`) }}>
              {t('Download lịch làm việc')}
            </Button>
            {extra}
          </Space>
        </div>
      )}
    </div>
    {showActions && working && (
      <Alert
        className="run-banner"
        type="info"
        showIcon
        icon={<Spin size="small" />}
        message={t('Đang tạo lịch store {store} · tuần {w} …', { store: store ?? '', w: week ? `${ddmm(week)} – ${ddmm(addDays(week, 6))}` : '' })}
        description={
          <>
            <div>{t('Engine đang xếp ca, thường mất 10–30 giây ({s} giây). Lịch tự cập nhật khi xong, bạn có thể ở lại trang này.', { s: elapsed })}</div>
            <Progress percent={Math.min(95, Math.round((elapsed / 30) * 100))} status="active" showInfo={false} size="small" />
          </>
        }
      />
    )}
    {showActions && canRun && (
      <PriorityCompareModal open={compareOpen} store={store ?? null} week={week ?? null} hasSchedule={hasSchedule}
        current={current?.demandMethod === 'cpch' ? (current.planPriority ?? 'coverage') : null}
        manualEdits={current?.manualEdits ?? 0}
        busy={start.isPending} onClose={() => setCompareOpen(false)} onUse={useWay} />
    )}
    </>
  )
}
