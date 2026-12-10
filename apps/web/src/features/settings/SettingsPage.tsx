// Chain-wide demand method. Applies to the next "Tạo lịch" only; stored schedules keep their own method.
import { App, Segmented, Table } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../shared/api/http'
import { PageLoading } from '../../shared/components/PageLoading'
import { useI18n } from '../../shared/i18n/I18nContext'

type HistoryItem = { id: number; method: string; changedBy: string; changedAt: string; note?: string | null }
type Setting = { method: string; changedBy?: string | null; changedAt?: string | null; note?: string | null; history: HistoryItem[] }

function stamp(v?: string | null) {
  if (!v) return '—'
  const [d, time] = v.split(' ')
  const [y, m, day] = (d ?? '').split('-')
  return `${day}/${m}/${y}${time ? ` ${time}` : ''}`
}

export function SettingsPage() {
  const { t } = useI18n()
  const { modal, message } = App.useApp()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['settings', 'demand-method'],
    queryFn: () => apiFetch<Setting>('/settings/demand-method'),
  })
  const save = useMutation({
    mutationFn: (method: string) => apiFetch<Setting>('/settings/demand-method', {
      method: 'PUT', body: JSON.stringify({ method }),
    }),
    onSuccess: (data) => {
      qc.setQueryData(['settings', 'demand-method'], data)
      message.success(t('Đã đổi cách tính nhu cầu'))
    },
    onError: (e) => message.error((e as Error).message),
  })
  const current = q.data?.method === 'cpch' ? 'cpch' : 'tcph'
  const pick = (method: string) => {
    if (!q.data || method === current || save.isPending) return
    modal.confirm({
      title: t('Đổi cách tính nhu cầu'),
      content: t('Áp dụng cho các lần Tạo lịch tiếp theo; lịch đã lưu giữ cách tính cũ'),
      okText: t('Đồng ý'),
      cancelText: t('Huỷ'),
      onOk: () => save.mutateAsync(method),
    })
  }
  const cols: ColumnsType<HistoryItem> = [
    { title: t('Lúc'), dataIndex: 'changedAt', width: 160, render: (v: string) => stamp(v) },
    { title: t('Cách tính'), dataIndex: 'method', width: 100, render: (v: string) => (v === 'cpch' ? 'CPCH' : 'TCPH') },
    { title: t('Người đổi'), dataIndex: 'changedBy' },
    { title: t('Ghi chú'), dataIndex: 'note', render: (v: string | null) => v || '—' },
  ]
  return (
    <main className="page">
      <div className="head">
        <div>
          <div className="kicker">{t('Cài đặt hệ thống')}</div>
          <h1 className="action-title">{t('Cách tính nhu cầu')}</h1>
          <div className="sub">{t('CPCH xếp theo số ly. TCPH xếp theo số bill. Chỉ lần Tạo lịch tiếp theo dùng giá trị này.')}</div>
        </div>
      </div>
      {q.isLoading ? <PageLoading /> : (
        <div className="card" style={{ padding: 16 }}>
          <Segmented value={current} disabled={save.isPending} onChange={(v) => pick(String(v))}
            options={[{ label: 'CPCH', value: 'cpch' }, { label: 'TCPH', value: 'tcph' }]} />
          <div className="sub" style={{ marginTop: 12 }}>
            {t('Đổi lần cuối: {who} lúc {when}', { who: q.data?.changedBy || '—', when: stamp(q.data?.changedAt) })}
          </div>
          <Table<HistoryItem> style={{ marginTop: 16 }} size="small" rowKey="id" pagination={false}
            columns={cols} dataSource={q.data?.history ?? []} />
        </div>
      )}
    </main>
  )
}
