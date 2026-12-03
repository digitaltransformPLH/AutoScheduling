import type { PermissionDto } from '../../shared/api/types'
import { PermissionCodes } from '../../shared/api/types'
import { useI18n } from '../../shared/i18n/I18nContext'

type Props = {
  permissions: PermissionDto[]
  checkedIds: Set<number>
  onToggle: (id: number, on: boolean) => void
  onSelectAll: () => void
  onClearAll: () => void
}

/** Permission groups = sidebar menus (the API already returns them in this order and hides obsolete ones). */
const GROUPS: { title: string; codes: string[] }[] = [
  {
    title: 'Xếp lịch',
    codes: [PermissionCodes.PlanningOverviewView, PermissionCodes.PublishSchedule],
  },
  { title: 'Báo cáo', codes: [PermissionCodes.PlanningAnalysisView] },
  {
    title: 'Dữ liệu đầu vào',
    codes: [
      PermissionCodes.EmployeeView,
      PermissionCodes.EmployeeManage,
      PermissionCodes.EmployeeAvailabilityView,
      PermissionCodes.EmployeeAvailabilityManage,
      PermissionCodes.StoreConfigView,
      PermissionCodes.StoreConfigManage,
    ],
  },
  {
    title: 'Tổ chức',
    codes: [PermissionCodes.StoreView, PermissionCodes.StoreManage, PermissionCodes.AmOmManage],
  },
  { title: 'Quản trị hệ thống', codes: [PermissionCodes.UserManage, PermissionCodes.RoleManage] },
]

export function RolePermissionGrid({
  permissions,
  checkedIds,
  onToggle,
  onSelectAll,
  onClearAll,
}: Props) {
  const { t } = useI18n()
  const byCode = new Map(permissions.map((p) => [p.code.toLowerCase(), p]))
  const grouped = new Set<number>()
  const groups = GROUPS.map((g) => {
    const items = g.codes.flatMap((c) => byCode.get(c.toLowerCase()) ?? [])
    items.forEach((p) => grouped.add(p.id))
    return { title: g.title, items }
  })
  const others = permissions.filter((p) => !grouped.has(p.id))
  if (others.length) groups.push({ title: 'Khác', items: others })

  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button type="button" className="btn" onClick={onSelectAll}>
          {t('Chọn tất cả')}
        </button>
        <button type="button" className="btn" onClick={onClearAll}>
          {t('Bỏ chọn tất cả')}
        </button>
      </div>
      {groups
        .filter((g) => g.items.length)
        .map((g) => (
          <section key={g.title} className="pl-perm-group">
            <h4>{t(g.title)}</h4>
            <div className="pl-perm-grid">
              {g.items.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={checkedIds.has(p.id)}
                    onChange={(e) => onToggle(p.id, e.target.checked)}
                  />
                  <span>
                    <strong>{t(p.name)}</strong>
                    <br />
                    <small style={{ color: 'var(--muted)' }}>{p.code}</small>
                  </span>
                </label>
              ))}
            </div>
          </section>
        ))}
    </>
  )
}
