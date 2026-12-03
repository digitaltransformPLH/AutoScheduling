// "Báo cáo" of the Lịch làm việc page: lịch làm việc theo kỳ lương, đánh giá ngân sách, xu hướng chung (store + week of the page).
import { Modal, Spin, Tabs } from 'antd'
import type { Overview } from '../../api/client'
import { useOverview, useWeeklyTrend } from '../../api/hooks'
import { addDays, ddmm, isoWeek } from '../../lib/format'
import { BudgetReport } from './BudgetReport'
import { PayrollReport } from './PayrollReport'
import { TrendReport } from './TrendReport'
import { useI18n } from '../../../../shared/i18n/I18nContext'

export type ReportKey = 'payroll' | 'budget' | 'trend'

type Props = { open: boolean; tab: ReportKey; onTab: (k: ReportKey) => void; onClose: () => void; store: string; ov: Overview }

export function ReportsModal({ open, tab, onTab, onClose, store, ov }: Props) {
  const { t } = useI18n()
  const week = ov.week.weekStart
  // only the "Xu hướng chung" tab needs the weekly trend and last week's days
  const onTrend = open && tab === 'trend'
  const trend = useWeeklyTrend(onTrend ? store : null, onTrend ? week : null)
  const prev = useOverview(onTrend ? store : null, onTrend ? addDays(week, -7) : null)
  const prevOv = prev.data && prev.data.week.weekStart === addDays(week, -7) ? prev.data : undefined
  return (
    <Modal open={open} onCancel={onClose} footer={null} width="min(1280px, 96vw)" destroyOnHidden className="rp-modal"
      title={<span>{t('Báo cáo')} · Store {store}{ov.week.storeName ? ` · ${ov.week.storeName}` : ''} · {t('Tuần {n}', { n: isoWeek(week) })} ({ddmm(week)} – {ddmm(addDays(week, 6))})</span>}>
      <Tabs activeKey={tab} onChange={(k) => onTab(k as ReportKey)} items={[
        { key: 'payroll', label: t('Lịch làm việc theo kỳ lương'), children: <PayrollReport store={store} week={week} /> },
        { key: 'budget', label: t('Đánh giá ngân sách'), children: <BudgetReport store={store} ov={ov} /> },
        { key: 'trend', label: t('Xu hướng chung'), children: trend.isLoading ? <Spin /> : <TrendReport ov={ov} trend={trend.data} prev={prevOv} /> },
      ]} />
    </Modal>
  )
}
