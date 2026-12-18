// "Báo cáo pilot" (18-Dec-2026, Quản trị hệ thống, Administrator only): follow the pilot stores week by week
// (forecast vs actual, hours, COL %, SM edits and their reasons). See components/reports/PilotReport.tsx.
import { PilotReport } from '../components/reports/PilotReport'
import { addDays } from '../lib/format'
import { useI18n } from '../../../shared/i18n/I18nContext'

const localIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function PilotPage() {
  const { t } = useI18n()
  const today = localIso()
  const thisMonday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
  return (
    <main className="page page-wide">
      <div className="card rp-card">
        <h3 className="pl-title">{t('Báo cáo pilot')}</h3>
        <PilotReport thisMonday={thisMonday} t={t} />
      </div>
    </main>
  )
}
