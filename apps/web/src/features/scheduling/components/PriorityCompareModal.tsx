// "So sánh 2 cách xếp": cùng tính theo CPCH, xếp theo target (band CPCH, ít giờ công) và xếp đảm bảo đủ người.
// Cả hai tính trong bộ nhớ khi mở hộp thoại; chỉ khi bấm "Dùng cách này" mới tạo lịch (thay lịch đang lưu).
import { Alert, App, Button, Modal, Spin, Table, Tag } from 'antd'
import { useEffect } from 'react'
import { fmt } from '../lib/format'
import { useI18n } from '../../../shared/i18n/I18nContext'
import { useComparePriorities, useSwitchVersion, useVersions } from '../api/hooks'
import type { PlanPriority, PriorityVariant } from '../api/client'
import { addDays } from '../lib/format'
import { PriorityHourlyCompare } from './PriorityHourlyCompare'

type Props = {
  open: boolean
  store: string | null
  week: string | null
  /** cách xếp của lịch đang lưu (null = chưa có lịch / lịch cũ) */
  current?: PlanPriority | null
  hasSchedule: boolean
  /** số ngày đã sửa ca tay của lịch đang dùng (chuyển bản sẽ cất cả ca sửa tay) */
  manualEdits?: number
  busy: boolean
  onClose: () => void
  /** tạo lịch theo cách đã chọn và giữ cả 2 bản */
  onUse: (p: PlanPriority, keepBoth?: boolean) => void
}

const NAME: Record<PlanPriority, string> = { target: 'Xếp theo target', coverage: 'Xếp đảm bảo đủ người' }
const WEEKDAY = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật']
const HINT: Record<PlanPriority, string> = {
  target: 'CPCH cả tuần nằm trong band của target, ít giờ công hơn; chấp nhận thiếu người ở một số slot.',
  coverage: 'Đủ người ở mọi slot theo số cần; giờ công cao hơn, CPCH thường thấp hơn band.',
}

export function PriorityCompareModal({ open, store, week, current, hasSchedule, manualEdits = 0, busy, onClose, onUse }: Props) {
  const { t } = useI18n()
  const { message, modal } = App.useApp()
  const cmp = useComparePriorities(store, week)
  const versions = useVersions(store, week, open)
  const sw = useSwitchVersion(store, week)
  const parked = versions.data?.parked ?? null
  const saved = !!parked && !!versions.data?.active
  // đã có 2 bản được giữ → so sánh luôn 2 bản đó; chưa có thì xếp thử trong bộ nhớ
  useEffect(() => {
    if (open && store && week && !versions.isLoading && !saved) cmp.mutate()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per opening / store-week
  }, [open, store, week, versions.isLoading, saved])

  const vs = saved ? [versions.data!.active, parked!] : cmp.data?.ok ? cmp.data.variants : []
  const active: PlanPriority | null = saved ? versions.data!.activeKey : current ?? null
  const by = (k: PlanPriority) => vs.find((v) => v.key === k)
  const a = by('target')
  const b = by('coverage')
  const diff = a && b ? a.scheduledHours - b.scheduledHours : null
  const doSwitch = () => {
    const go = () => sw.mutate(undefined, {
      onSuccess: (r) => { if (r.saved) message.success(r.message ?? t('Đã chuyển bản lịch')); onClose() },
      onError: (e) => message.error(String((e as Error).message)),
    })
    if (manualEdits > 0) {
      modal.confirm({
        title: t('Chuyển bản lịch'),
        content: t('Bản đang dùng có {n} ngày sửa ca tay: các chỉnh sửa này được cất cùng bản đó, chuyển lại sau vẫn còn.', { n: manualEdits }),
        okText: t('Chuyển'), cancelText: t('Không'), onOk: go,
      })
      return
    }
    go()
  }

  const rows: { label: string; tip?: string; get: (v: PriorityVariant) => string; good?: (v: PriorityVariant) => boolean | null }[] = [
    { label: 'Giờ công xếp', get: (v) => `${fmt(v.scheduledHours, 0)}h` },
    { label: 'CPCH cả tuần', tip: 'Số ly ÷ giờ công Regular. Band = target × [0,95; 1,05]',
      get: (v) => `${fmt(v.weeklyCpch, 2)}${v.cpchBandMin != null ? `  (band ${fmt(v.cpchBandMin, 2)}–${fmt(v.cpchBandMax, 2)})` : ''}`, good: (v) => v.cpchInBand ?? null },
    { label: 'Đủ người theo số cần', get: (v) => `${fmt(v.coveragePct, 1)}%` },
    { label: 'Giờ thiếu người', tip: 'Giờ-người xếp ít hơn số cần', get: (v) => `${fmt(v.underHours, 1)}h (${fmt(v.underPct ?? 0, 1)}%)` },
    { label: 'Giờ dư người', tip: 'Giờ-người xếp vượt số cần', get: (v) => `${fmt(v.overHours, 1)}h (${fmt(v.overPct ?? 0, 1)}%)` },
    { label: 'Có quản lý trong ca', get: (v) => `${fmt(v.managerCoveragePct, 1)}%` },
    { label: 'Lỗi / cảnh báo', get: (v) => `${v.errors} / ${v.warnings}` },
    { label: 'Đánh giá', get: (v) => v.statusLabel },
  ]

  const card = (k: PlanPriority, v?: PriorityVariant) => (
    <div className="pc-col" key={k}>
      <div className="pc-head">
        <b>{t(NAME[k])}</b>
        {active === k && hasSchedule && <Tag color="green" style={{ marginInlineStart: 8 }}>{t('Đang dùng')}</Tag>}
        <div className="pc-hint">{t(HINT[k])}</div>
      </div>
      {v && (
        <table className="pc-kpi">
          <tbody>
            {rows.map((r) => {
              const g = r.good?.(v)
              return (
                <tr key={r.label} title={r.tip ? t(r.tip) : undefined}>
                  <td>{t(r.label)}</td>
                  <td className={g === true ? 'ok' : g === false ? 'bad' : ''}>{r.get(v)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {saved ? (
        <Button type="primary" block loading={sw.isPending} disabled={!v || active === k} onClick={doSwitch}>
          {active === k ? t('Đang dùng bản này') : t('Chuyển sang bản này')}
        </Button>
      ) : (
        <Button type={k === 'target' ? 'primary' : 'default'} block loading={busy} disabled={!v || active === k && hasSchedule}
          onClick={() => onUse(k, true)}>
          {hasSchedule ? t('Dùng cách này & giữ cả 2 bản (thay lịch đang lưu)') : t('Dùng cách này & giữ cả 2 bản')}
        </Button>
      )}
    </div>
  )

  const dayRows = a && b
    ? a.days.map((d, i) => ({ date: d.date, a: d, b: b.days[i] }))
    : []

  return (
    <Modal open={open} onCancel={onClose} footer={null} width={980} title={t('So sánh 2 cách xếp (cùng tính theo CPCH)')} destroyOnClose>
      {saved && (
        <Alert type="success" showIcon style={{ marginBottom: 12 }}
          message={t('Đang giữ cả 2 bản lịch (bản kia cất lúc {at}). Bấm "Chuyển sang bản này" để đổi bản đang dùng.', { at: versions.data?.parkedAt ?? '' })}
          action={<Button size="small" loading={busy} onClick={() => onUse(active ?? 'coverage', true)}>{t('Xếp lại cả 2 bản')}</Button>} />
      )}
      {!saved && cmp.isPending && <div className="pc-loading"><Spin /> <span>{t('Đang xếp thử 2 cách trong bộ nhớ (khoảng 1–2 phút)…')}</span></div>}
      {!saved && cmp.isError && <Alert type="error" showIcon message={String((cmp.error as Error).message)} />}
      {!saved && cmp.data && !cmp.data.ok && <Alert type="warning" showIcon message={cmp.data.message ?? t('Không so sánh được')} />}
      {vs.length === 2 && (
        <>
          {diff !== null && (
            <Alert type="info" showIcon style={{ marginBottom: 12 }}
              message={t('Xếp theo target {d} giờ công so với xếp đảm bảo đủ người ({p}%).', {
                d: `${diff <= 0 ? '−' : '+'}${fmt(Math.abs(diff), 0)}h`,
                p: fmt((diff / (b?.scheduledHours || 1)) * 100, 1),
              })} />
          )}
          <div className="pc-grid">{card('target', a)}{card('coverage', b)}</div>
          <div className="pc-days-title">{t('Theo ngày')}</div>
          <Table size="small" pagination={false} rowKey="date" dataSource={dayRows}
            columns={[
              { title: t('Ngày'), dataIndex: 'date', render: (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7) },
              { title: `${t(NAME.target)} · ${t('giờ công')}`, render: (_: unknown, r) => `${fmt(r.a.scheduledHours, 1)}h` },
              { title: 'CPCH', render: (_: unknown, r) => fmt(r.a.cpch, 2) },
              { title: t('Thiếu / dư (h)'), render: (_: unknown, r) => `${fmt(r.a.underHours, 1)} / ${fmt(r.a.overHours, 1)}` },
              { title: `${t(NAME.coverage)} · ${t('giờ công')}`, render: (_: unknown, r) => `${fmt(r.b.scheduledHours, 1)}h` },
              { title: 'CPCH', render: (_: unknown, r) => fmt(r.b.cpch, 2) },
              { title: t('Thiếu / dư (h)'), render: (_: unknown, r) => `${fmt(r.b.underHours, 1)} / ${fmt(r.b.overHours, 1)}` },
            ]} />
          {a && b && week && (
            <PriorityHourlyCompare a={a} b={b} dates={Array.from({ length: 7 }, (_, i) => addDays(week, i))}
              weekdays={Object.fromEntries(Array.from({ length: 7 }, (_, i) => [addDays(week, i), WEEKDAY[i]]))} />
          )}
        </>
      )}
    </Modal>
  )
}
