// Store + week selectors shared by the pages (state on the URL), plus "Tạo lịch" (engine run) and File 2 export.
import { DownloadOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Button, Modal, Select, Space, Tooltip, message } from 'antd'
import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import { fileUrl } from '../api/client'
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

export function StoreWeekPicker({ showActions = true, showWeek = true, readyOnly = true, extra }: Props) {
  const [{ store, week }, setFilters] = useUrlFilters()
  const { t, lang } = useI18n()
  const { hasPermission } = useAuth()
  const canRun = hasPermission(PermissionCodes.PublishSchedule)
  const stores = useStores(readyOnly)
  const schedules = useSchedules(showWeek ? store : null)
  const fweeks = useForecastWeeks()
  const runs = useRuns(store, showActions && canRun)
  const start = useStartRun()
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
      if (r.status === 'done') message.success(t('Đã xếp lịch store {store} ({a})', { store: r.storeCode, a: r.assessment ?? '' }))
      else message.error(t('Xếp lịch thất bại: {m}', { m: r.message ?? '' }))
      lastRunId.current = null
    }
  }, [runs.data, t])

  const current = schedules.data?.find((s) => s.weekStart === week)
  const first = firstPlanningWeek()
  const pastWeek = !!week && !backTest && week < first
  const hasSchedule = !!current
  const run = () => {
    if (!store || !week) return
    const manual = current?.manualEdits ?? 0
    if (manual > 0) {
      Modal.confirm({
        title: t('Tạo lại lịch sẽ thay toàn bộ lịch tuần này'),
        content: t('Tuần này có {n} ngày đã sửa ca bằng tay; các chỉnh sửa này sẽ mất sau khi engine tạo lại lịch.', { n: manual }),
        okText: t('Vẫn tạo lại'),
        okButtonProps: { danger: true },
        cancelText: t('Không'),
        onOk: startRun,
      })
      return
    }
    startRun()
  }
  const startRun = () => {
    if (!store || !week) return
    start.mutate({ storeCode: store, weekStart: week }, {
      onSuccess: (r) => { lastRunId.current = r.data.runId; message.info(t('Đang xếp lịch store {store}…', { store })) },
      onError: (e) => message.error(String((e as Error).message)),
    })
  }

  return (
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
              <Tooltip title={pastWeek
                ? t('Không tạo lịch cho tuần đã qua hoặc tuần hiện tại. Chỉ tạo lịch từ tuần {d} trở đi.', { d: `${ddmm(first)}/${first.slice(0, 4)}` })
                : t('Chạy engine cho store-tuần này (lịch cũ sẽ bị thay)')}>
                <Button type="primary" icon={<ThunderboltOutlined />} loading={!!active || start.isPending} onClick={run}
                  disabled={!store || !week || pastWeek}>
                  {active ? t('Đang xếp lịch…') : hasSchedule ? t('Tạo lại lịch') : t('Tạo lịch')}
                </Button>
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
  )
}
