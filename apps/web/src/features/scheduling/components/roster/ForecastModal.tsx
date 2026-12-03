// "Sự kiện & Dự báo": forecast vs actual TC per day (ECharts) + events (holiday / double day) and weather of the week.
import { Modal } from 'antd'
import ReactECharts from 'echarts-for-react'
import type { BoardDay, DaySummary } from '../../api/client'
import { ddmm, fmt } from '../../lib/format'
import { eventLabel, weatherInfo } from '../../lib/rosterBoard'
import { fontFamily, plh } from '../../theme/tokens'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type Props = { open: boolean; onClose: () => void; dates: string[]; weekdays: Record<string, string>; days: Record<string, DaySummary>; board: Record<string, BoardDay> }

export function ForecastModal({ open, onClose, dates, weekdays, days, board }: Props) {
  const { t } = useI18n()
  const fc = dates.map((d) => days[d]?.forecastTc ?? null)
  const act = dates.map((d) => board[d]?.actualTc ?? null)
  const evs = dates.map((d) => eventLabel(board[d]?.dayType, board[d]?.eventKey))
  const option = {
    textStyle: { fontFamily },
    grid: { left: 48, right: 24, top: 36, bottom: 48 },
    legend: { top: 0, textStyle: { color: plh.muted } },
    tooltip: { trigger: 'axis' },
    xAxis: {
      type: 'category',
      data: dates.map((d, i) => `${t(weekdays[d])}\n${ddmm(d)}${evs[i] ? `\n${t(evs[i]!.label)}` : ''}`),
      axisTick: { show: false },
      axisLabel: { color: plh.text, fontWeight: 600 },
    },
    yAxis: { type: 'value', name: t('TC (bill)'), nameTextStyle: { color: plh.muted }, splitLine: { lineStyle: { color: plh.warm } } },
    series: [
      {
        name: t('TC dự báo'), type: 'bar', barWidth: '45%',
        data: fc.map((v, i) => ({ value: v, itemStyle: { color: evs[i] ? plh.barPeak : plh.bar, borderRadius: [4, 4, 0, 0] } })),
        label: { show: true, position: 'top', color: plh.dkgreen, fontWeight: 700 },
      },
      { name: t('TC thực tế'), type: 'line', data: act, symbolSize: 8, lineStyle: { color: plh.rust, width: 2 }, itemStyle: { color: plh.rust } },
    ],
  }
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={900} title={t('Sự kiện & Dự báo')} destroyOnHidden>
      <ReactECharts option={option} style={{ height: 300 }} notMerge />
      <table className="kt" style={{ marginTop: 12 }}>
        <thead><tr><th>{t('Ngày')}</th><th>{t('Sự kiện')}</th><th>{t('Thời tiết')}</th><th style={{ textAlign: 'right' }}>{t('TC dự báo')}</th>
          <th style={{ textAlign: 'right' }}>{t('TC thực tế')}</th></tr></thead>
        <tbody>
          {dates.map((d, i) => {
            const b = board[d]
            const wx = weatherInfo(b?.weatherCode)
            return (
              <tr key={d}>
                <td>{t(weekdays[d])} {ddmm(d)}</td>
                <td>{evs[i] ? <span className={`rb-evchip ${evs[i]!.tone}`}>{t(evs[i]!.label)}</span> : <span className="rb-off">{t('Ngày thường')}</span>}</td>
                <td>{wx ? `${wx.icon} ${t(wx.label)} · ${fmt(b?.tempMin, 0)}–${fmt(b?.tempMax, 0)}°C · ${fmt(b?.precipMm, 1)} mm` : '—'}</td>
                <td style={{ textAlign: 'right' }}>{fmt(fc[i])}</td>
                <td style={{ textAlign: 'right' }}>{act[i] === null ? '—' : fmt(act[i])}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="card-sub" style={{ marginTop: 8 }}>
        {t('Sự kiện lấy từ forecast (holiday / double day đã nằm trong dự báo của Giang) · thời tiết: Open-Meteo theo tỉnh/thành của store.')}
      </div>
    </Modal>
  )
}
