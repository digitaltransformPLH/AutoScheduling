// "Báo cáo khác" tab of the Báo cáo page: lịch làm việc theo kỳ lương, đánh giá ngân sách, xu hướng chung
// (store + week of the page; was the "Báo cáo" button of Lịch làm việc until 18-Dec-2026).
import { Empty, Spin, Tabs } from 'antd'
import { useState } from 'react'
import { useOverview, useWeeklyTrend } from '../../api/hooks'
import { addDays } from '../../lib/format'
import { BudgetReport } from './BudgetReport'
import { PayrollReport } from './PayrollReport'
import { TrendReport } from './TrendReport'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type ReportKey = 'payroll' | 'budget' | 'trend'

export function OtherReports({ store, week }: { store: string; week: string }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<ReportKey>('payroll')
  const ov = useOverview(store, week)
  // only the "Xu hướng chung" tab needs the weekly trend and last week's days
  const onTrend = tab === 'trend'
  const trend = useWeeklyTrend(onTrend ? store : null, onTrend ? week : null)
  const prev = useOverview(onTrend ? store : null, onTrend ? addDays(week, -7) : null)
  const prevOv = prev.data && prev.data.week.weekStart === addDays(week, -7) ? prev.data : undefined
  const data = ov.data && ov.data.week.weekStart === week && ov.data.week.status === 'Nháp' ? ov.data : undefined
  if (ov.isLoading) return <Spin />
  if (!data) return <Empty description={t('Chưa có lịch cho store-tuần này')} />
  return (
    <Tabs activeKey={tab} onChange={(k) => setTab(k as ReportKey)} items={[
      { key: 'payroll', label: t('Lịch làm việc theo kỳ lương'), children: <PayrollReport store={store} week={week} /> },
      { key: 'budget', label: t('Đánh giá ngân sách'), children: <BudgetReport store={store} ov={data} /> },
      { key: 'trend', label: t('Xu hướng chung'), children: trend.isLoading ? <Spin /> : <TrendReport ov={data} trend={trend.data} prev={prevOv} /> },
    ]} />
  )
}
