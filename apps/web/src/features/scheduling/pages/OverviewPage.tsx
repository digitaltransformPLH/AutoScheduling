// Tổng quan tuần (cho SM): KPI, ngày thường / cuối tuần / holiday / double day, TC dự báo và giờ công theo ngày,
// dự báo vs thực tế, việc cần xử lý, xu hướng + bảng số theo tuần (vẫn hiện khi tuần chưa có lịch).
// Chi tiết theo giờ / theo người nằm ở trang Roster tuần.
import { Alert } from 'antd'
import { PageLoading } from '../../../shared/components/PageLoading'
import { useOverview, useRosterBoard, useWeeklyTrend } from '../api/hooks'
import { DailyChart } from '../components/overview/DailyChart'
import { ForecastVsActual } from '../components/overview/ForecastVsActual'
import { IssueSummary } from '../components/overview/IssueSummary'
import { DayTypeSummary, KpiTiles } from '../components/overview/KpiTiles'
import { WeekTable } from '../components/overview/WeekTable'
import { WeeklyTrends } from '../components/overview/WeeklyTrends'
import { StoreWeekPicker } from '../components/StoreWeekPicker'
import { addDays, ddmm, isoWeek } from '../lib/format'
import { useUrlFilters } from '../lib/useUrlFilters'
import { plh } from '../theme/tokens'

export function OverviewPage() {
  const [{ store, week }] = useUrlFilters()
  const ov = useOverview(store, week)
  const boardQ = useRosterBoard(store, week)
  const trend = useWeeklyTrend(store, week)
  const data = ov.data && ov.data.week.storeCode === store && ov.data.week.weekStart === week ? ov.data : undefined
  const board = boardQ.isPlaceholderData ? undefined : boardQ.data
  const notFound = (ov.error as { status?: number } | null)?.status === 404
  const w = data?.week
  const special = (board?.days ?? []).some((d) => d.dayType && d.dayType !== 'NORMAL')

  return (
    <main className="page">
      <div className="head ov-head">
        <div>
          <h1 className="action-title">{store ? `${store}${w?.storeName ? ` · ${w.storeName}` : ''}` : 'Chọn cửa hàng'}</h1>
          {week && <div className="sub">Tuần {isoWeek(week)} · {ddmm(week)} – {ddmm(addDays(week, 6))}/{addDays(week, 6).slice(0, 4)}</div>}
        </div>
        <StoreWeekPicker />
      </div>
      {ov.isLoading || (!!week && !data && ov.isFetching) ? (
        <PageLoading />
      ) : (
        <>
          {!!ov.error && !notFound && <Alert type="error" showIcon message="Không tải được dữ liệu" description={String((ov.error as Error).message)} />}
          {notFound && <div className="card empty" style={{ marginBottom: 14 }}>Chưa có lịch cho store-tuần này. Bấm <b>Tạo lịch</b> để chạy engine (khoảng 5–20 giây).</div>}
          {notFound && week && (
            <>
              <WeeklyTrends data={trend.data} loading={trend.isLoading} week={week} />
              <WeekTable data={trend.data} week={week} title="Số liệu theo tuần" fileName={`so-lieu-tuan_${store}_${week}`} />
            </>
          )}
          {w?.isStale && (
            <Alert type="warning" showIcon style={{ marginBottom: 14 }} message="Lịch cũ, cần chạy lại"
              description={`Điều động nhân viên của tuần này đã thay đổi lúc ${w.staleChangedAt} (sau khi tạo lịch lúc ${w.createdAt}). Bấm "Tạo lại lịch" để cập nhật.`} />
          )}
          {data && w && w.status !== 'Nháp' && (
            <Alert type="error" showIcon style={{ marginBottom: 14 }} message="Không xếp được lịch"
              description={data.issues.filter((i) => i.severity === 'Lỗi').map((i) => i.message).join(' · ')} />
          )}
          {data && w && w.status === 'Nháp' && (
            <>
              <KpiTiles ov={data} />
              <section className="row mid">
                <div className="card">
                  <div className="card-head">
                    <div>
                      <div className="card-title">{special ? 'Ngày thường · cuối tuần · ngày đặc biệt' : 'Ngày thường vs cuối tuần'}</div>
                      <div className="card-sub">Bình quân mỗi ngày{special ? ' · holiday / double day tính riêng, không gộp vào WD / WK' : ''}</div>
                    </div>
                  </div>
                  <DayTypeSummary ov={data} board={board?.days} />
                </div>
                <div className="card">
                  <div className="card-head">
                    <div><div className="card-title">TC dự báo và giờ công theo ngày</div><div className="card-sub">Giờ công nằm trong vùng xanh thì TCPH đạt target</div></div>
                    <div className="legend">
                      <span><i style={{ background: plh.bar }} />TC dự báo</span><span><i style={{ background: plh.green }} />Giờ công (Reg + Train)</span>
                      <span><i style={{ background: plh.tintGreen, border: '1px solid #b9cf8a' }} />Vùng target giờ công</span>
                    </div>
                  </div>
                  <DailyChart days={data.days} />
                </div>
              </section>
              <section className="row two">
                <ForecastVsActual ov={data} board={board?.days} />
                <IssueSummary ov={data} rosterLink={`/scheduling/roster?store=${store}&week=${week}`} />
              </section>
              <WeeklyTrends data={trend.data} loading={trend.isLoading} week={w.weekStart} tcphMin={w.tcphMin} tcphMax={w.tcphMax}
                tcphTarget={w.tcphTarget} />
              <WeekTable data={trend.data} week={w.weekStart} title="Số liệu theo tuần" fileName={`so-lieu-tuan_${store}_${week}`} />
            </>
          )}
        </>
      )}
    </main>
  )
}
