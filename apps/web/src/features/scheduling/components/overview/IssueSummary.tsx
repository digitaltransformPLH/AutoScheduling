// "Cần xử lý": engine issues of the week grouped by kind (Vietnamese label, count, days), plus stale / manual-edit notes.
import { Tag } from 'antd'
import { Link } from 'react-router-dom'
import type { Issue, Overview } from '../../api/client'
import { ddmm } from '../../lib/format'

const LABELS: Record<string, string> = {
  INVALID_MANAGER_COVERAGE: 'Giờ không có quản lý (MOD)',
  FIXED_EMPLOYEE_MULTIPLE_FORCED_OFF_DAYS: 'FT / quản lý bị OFF nhiều ngày do lịch bận',
  STAFF_GAP_NO_AVAILABLE_STAFF: 'Thiếu người, không còn PT rảnh để xếp',
  COVERAGE_SACRIFICED_FOR_TCPH_BAND: 'Để trống giờ thiếu người để giữ TCPH trong khung',
  TCPH_OUT_OF_BAND: 'TCPH ngày nằm ngoài khung target',
  SKILL_GAP: 'Quầy bắt buộc chưa có nhân viên mức 3',
  STORE_HOURS_NOT_ON_HOUR: 'Giờ mở / đóng cửa không tròn giờ',
  GAP_WINDOW: 'Khung giờ thiếu người, nên thêm ca PT',
  OVERSTAFF: 'Thừa giờ công so với dự báo',
  PT_FAIRNESS: 'Giờ làm giữa các PT chênh lệch nhiều',
  SHORT_PT_SHIFTS: 'Nhiều ca PT ngắn (≤ 4h)',
}
const ORDER: Record<string, number> = { Lỗi: 0, 'Cảnh báo': 1, 'Gợi ý': 2 }
const TONE: Record<string, string> = { Lỗi: 'red', 'Cảnh báo': 'gold', 'Gợi ý': 'default' }

export function IssueSummary({ ov, rosterLink }: { ov: Overview; rosterLink: string }) {
  const groups = new Map<string, { severity: string; label: string; items: Issue[] }>()
  for (const i of ov.issues) {
    const code = i.issueCode ?? i.message
    const g = groups.get(`${i.severity}|${code}`) ?? { severity: i.severity, label: LABELS[i.issueCode ?? ''] ?? i.issueCode ?? i.message, items: [] }
    g.items.push(i)
    groups.set(`${i.severity}|${code}`, g)
  }
  const list = [...groups.values()].sort((a, b) => (ORDER[a.severity] ?? 9) - (ORDER[b.severity] ?? 9) || b.items.length - a.items.length)
  const w = ov.week
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">Cần xử lý</div>
          <div className="card-sub">Lỗi / cảnh báo / gợi ý của engine theo loại · chi tiết từng giờ ở Lịch làm việc</div>
        </div>
        <Link to={rosterLink}>Xem lịch làm việc →</Link>
      </div>
      <div className="issue-list">
        {w.isStale && <div className="issue-row"><Tag color="red">Lịch cũ</Tag><span>Lịch đi hỗ trợ đổi sau khi tạo lịch, cần chạy lại</span></div>}
        {!!w.manualEdits && <div className="issue-row"><Tag>Sửa tay</Tag><span>{w.manualEdits} ca đã sửa tay (mất nếu tạo lại lịch)</span></div>}
        {list.map((g) => {
          const days = [...new Set(g.items.map((i) => i.workDate).filter(Boolean) as string[])].sort()
          return (
            <div key={`${g.severity}${g.label}`} className="issue-row" title={g.items.slice(0, 5).map((i) => i.message).join('\n')}>
              <Tag color={TONE[g.severity]}>{g.severity}</Tag>
              <span>{g.label}</span>
              <b>{g.items.length}</b>
              <small>{days.length ? days.map(ddmm).join(', ') : ''}</small>
            </div>
          )
        })}
        {!list.length && !w.isStale && <div className="issue-row"><Tag color="green">Ổn</Tag><span>Engine không báo vấn đề nào</span></div>}
      </div>
    </div>
  )
}
