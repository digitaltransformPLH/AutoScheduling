// "Cập nhật lịch": busy / leave / secondment / employee data changed after the schedule was created. The server keeps the
// stored roster (manual shifts, FT weekly OFF, days not affected) and re-plans only the days with changes, from today on.
// This modal shows the dry run (changed shifts + rule check) and saves it.
import { CheckCircleFilled, CloseCircleFilled, WarningFilled } from '@ant-design/icons'
import { Alert, Button, Collapse, Modal, Space, Spin, Table, Tag } from 'antd'
import type { ScheduleChange, ShiftEditBatchResult } from '../../api/client'
import { ddmm } from '../../lib/format'
import { useI18n } from '../../../../shared/i18n/I18nContext'
import { Summary, ViolationTable } from './ConfirmEditsModal'

type Props = {
  open: boolean
  onClose: () => void
  /** yyyy-MM-dd → Vietnamese weekday ("T2" …) */
  weekdays: Record<string, string>
  /** the week shows "Lịch cũ": saving with no changed shift still clears the warning */
  stale?: boolean
  checking: boolean
  saving: boolean
  result: ShiftEditBatchResult | null
  error?: string | null
  onSave: () => void
}

const ERR = 'Lỗi'

export function UpdateScheduleModal({ open, onClose, weekdays, stale, checking, saving, result, error, onSave }: Props) {
  const { t } = useI18n()
  const fresh = result?.violations.filter((v) => v.isNew) ?? []
  const old = result?.violations.filter((v) => !v.isNew) ?? []
  const errs = fresh.filter((v) => v.severity === ERR).length
  const warns = fresh.length - errs
  const changes = [...(result?.changes ?? [])].sort((a, b) =>
    a.workDate.localeCompare(b.workDate) || a.employeeName.localeCompare(b.employeeName))
  const day = (d: string) => `${t(weekdays[d] ?? '')} ${ddmm(d)}`.trim()
  const nothing = !!result && changes.length === 0
  return (
    <Modal open={open} onCancel={saving ? undefined : onClose} width={900} maskClosable={false} destroyOnHidden
      title={t('Cập nhật lịch')}
      footer={
        <Space>
          <Button onClick={onClose} disabled={saving}>{t('Hủy')}</Button>
          <Button type="primary" danger={errs > 0} loading={saving} disabled={checking || !result || (nothing && !stale)} onClick={onSave}>
            {errs > 0 ? t('Vẫn lưu ({n} lỗi)', { n: errs }) : nothing ? t('Xác nhận lịch đã khớp') : t('Lưu cập nhật')}
          </Button>
        </Space>
      }>
      <div style={{ color: 'var(--muted)', fontSize: 12.5, marginBottom: 10 }}>
        {t('Giữ các ca đã sửa tay, OFF tuần của FT và những ngày không bị ảnh hưởng; chỉ xếp lại ngày có thay đổi lịch bận / đi hỗ trợ / nhân viên, từ hôm nay trở đi. Nhân viên mới được xếp từ ngày mai (không có OFF tuần trong tuần vào làm).')}
      </div>
      {checking ? (
        <div className="ce-loading"><Spin /> <span>{t('Đang tính các ca cần thay đổi…')}</span></div>
      ) : error ? (
        <Alert type="error" showIcon message={t('Không cập nhật được lịch')} description={error} />
      ) : result && (
        <div className="ce-body">
          {nothing ? (
            <Alert type="success" showIcon icon={<CheckCircleFilled />} message={t('Không có ca nào cần thay đổi')} description={result.message} />
          ) : errs > 0 ? (
            <Alert type="error" showIcon icon={<CloseCircleFilled />}
              message={warns ? t('Cập nhật tạo ra {e} lỗi và {w} cảnh báo mới', { e: errs, w: warns }) : t('Cập nhật tạo ra {e} lỗi mới', { e: errs })}
              description={result.message} />
          ) : warns > 0 ? (
            <Alert type="warning" showIcon icon={<WarningFilled />} message={t('Không có lỗi mới, {n} cảnh báo mới', { n: warns })} description={result.message} />
          ) : (
            <Alert type="success" showIcon icon={<CheckCircleFilled />} message={t('Không có vi phạm mới so với lịch đang lưu')} description={result.message} />
          )}
          {result.resolved > 0 && <div className="ce-resolved">✓ {t('Cập nhật xử lý được {n} vi phạm của lịch cũ.', { n: result.resolved })}</div>}

          <Summary before={result.before} after={result.after} />

          {(result.affectedDays?.length ?? 0) > 0 && (
            <div>
              <span style={{ fontWeight: 700, marginInlineEnd: 6 }}>{t('Ngày được xếp lại')}:</span>
              {result.affectedDays!.map((d) => <Tag key={d} color="blue">{day(d)}</Tag>)}
            </div>
          )}

          {changes.length > 0 && (
            <>
              <h4 className="ce-h">{t('Các ca thay đổi ({n})', { n: changes.length })}</h4>
              <Table<ScheduleChange> size="small" pagination={false} dataSource={changes} scroll={{ y: 300 }}
                rowKey={(c) => `${c.employeeId}-${c.workDate}`}
                columns={[
                  { title: t('Ngày'), dataIndex: 'workDate', width: 90, render: (d: string) => day(d) },
                  { title: t('Nhân viên'), dataIndex: 'employeeName', width: 190, render: (n: string) => <b>{n}</b> },
                  { title: t('Ca cũ → Ca mới'), key: 'shift', width: 230,
                    render: (_, c) => <span><span className="from">{c.oldValue}</span> → <span className="to">{c.newValue}</span></span> },
                  { title: t('Lý do'), dataIndex: 'reason', render: (r: string) => r },
                ]} />
            </>
          )}

          {fresh.length > 0 && (
            <>
              <h4 className="ce-h">{t('Vi phạm mới do cập nhật ({n})', { n: fresh.length })}</h4>
              <ViolationTable rows={fresh} />
            </>
          )}

          {old.length > 0 && (
            <Collapse size="small" ghost className="ce-collapse" items={[
              { key: 'old', label: t('Vi phạm đã có từ trước, không do cập nhật ({n})', { n: old.length }), children: <ViolationTable rows={old} /> },
            ]} />
          )}
        </div>
      )}
    </Modal>
  )
}
