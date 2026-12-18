// "Chỉnh ca" dialog (like Palexy): set start / end (or pick a shift used this week), note, delete -> OFF.
// "Lưu tạm" only keeps the change in the page (draft); the Roster page sends every draft together on "Xác nhận",
// where the server checks all rules (H01-H17, skill, staff, TCPH) before writing to the DB.
import { DeleteOutlined, RollbackOutlined, SaveOutlined } from '@ant-design/icons'
import { Alert, Button, Input, Modal, Space, TimePicker, Tooltip } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import type { EditReason, RosterDay, ShiftEditRequest } from '../../api/client'
import { EditReasonSelect, reasonMissing } from './EditReasonSelect'
import { ddmm, fmt, toMin } from '../../lib/format'
import { spanHours } from '../../lib/rosterBoard'
import type { BoardRow } from './BoardTable'
import { useI18n } from '../../../../shared/i18n/I18nContext'

type T = ReturnType<typeof useI18n>['t']

type Props = {
  open: boolean
  onClose: () => void
  row: BoardRow | null
  date: string | null
  weekday?: string
  opening?: string | null
  closing?: string | null
  presets: { start: string; end: string; n: number }[]
  canEdit: boolean
  /** the week shows "Lịch cũ": editing waits for "Cập nhật lịch" (not a permission problem) */
  stale?: boolean
  /** keep the change as a draft (not saved to the DB yet) */
  onDraft: (req: ShiftEditRequest) => void
  /** drop the draft of this cell (back to the saved shift) */
  onDiscard: () => void
  hasDraft: boolean
  /** why this day cannot be edited at all (e.g. day already passed) */
  lockedReason?: string | null
  /** reasons for a manual edit (one is required) and the draft of this cell, if any (keeps its reason) */
  reasons: EditReason[]
  draft?: ShiftEditRequest
}

const LOCKED: Record<string, string> = {
  'Nghỉ phép': 'Nhân viên nghỉ phép ngày này: sửa ở màn Availability (đăng ký nghỉ phép).',
  'Hoạt động': 'Nhân viên có hoạt động ngoài quầy (training / công tác / họp) cả ngày: sửa ở trang Nhân viên → tab Hoạt động.',
  'Đi hỗ trợ': 'Nhân viên đi hỗ trợ store khác ngày này: sửa ở màn Secondment.',
  'Ở store gốc': 'Nhân viên mượn làm ở store gốc ngày này.',
}

const MAX_SHIFT_H = 8
const tm = (v?: string | null) => (v ? dayjs(`2000-01-01T${v}`) : null)

/** Quick checks while typing (the full rule check runs on "Xác nhận"). */
function hints(t: T, row: BoardRow, s: string | null, e: string | null, hours: number, opening?: string | null, closing?: string | null) {
  const out: string[] = []
  if (!s || !e) return out
  const fixed = row.type === 'FT' || row.group === 'manager'
  if (hours > MAX_SHIFT_H) out.push(t('Ca {h}h vượt tối đa {max}h.', { h: fmt(hours, 1), max: MAX_SHIFT_H }))
  if (fixed && hours !== 8 && hours <= MAX_SHIFT_H) out.push(t('FT / quản lý phải làm đúng 8h.'))
  if (!fixed && (hours < 4 || !Number.isInteger(hours))) out.push(t('PT phải làm 4–8 giờ chẵn.'))
  if (opening && closing) {
    const o = toMin(opening)
    const c = toMin(closing) || 24 * 60
    const a = toMin(s)
    let b = toMin(e)
    if (b <= a) b += 24 * 60
    // 30' setup before opening / clean-up after closing are allowed
    if (c > o && (a < o - 30 || b > c + 30)) out.push(t('Ca nằm ngoài giờ mở cửa {open}–{close}.', { open: opening, close: closing }))
  }
  return out
}

export function ShiftEditModal({ open, onClose, row, date, weekday, opening, closing, presets, canEdit, stale, onDraft, onDiscard, hasDraft,
  lockedReason, reasons, draft }: Props) {
  const { t } = useI18n()
  const day: RosterDay | undefined = row && date ? row.days[date] : undefined
  const isWork = day?.dayType === 'Làm'
  const locked = lockedReason
    ?? (day ? LOCKED[day.dayType] ?? (day.offReason === 'Store đóng cửa' ? 'Store đóng cửa ngày này.' : null) : null)
  const [start, setStart] = useState<Dayjs | null>(null)
  const [end, setEnd] = useState<Dayjs | null>(null)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setStart(tm(isWork ? day?.startTime : presets[0]?.start ?? '08:00'))
    setEnd(tm(isWork ? day?.endTime : presets[0]?.end ?? '16:00'))
    setNote(day?.isManual ? day.note ?? '' : '')
    setReason(draft?.reasonCode ?? null)
  }, [open, day, isWork, presets, draft])

  const s = start?.format('HH:mm') ?? null
  const e = end?.format('HH:mm') ?? null
  const hours = spanHours(s, e)
  const changed = !isWork || s !== day?.startTime || e !== day?.endTime || (note || '') !== ((day?.isManual && day.note) || '')
    || (reason ?? null) !== (draft?.reasonCode ?? null)
  const missing = reasonMissing({ reasonCode: reason, note }, reasons)
  const valid = !!s && !!e && hours >= 1 && hours <= 12 && !missing
  const warn = row && !locked ? hints(t, row, s, e, hours, opening, closing) : []

  // bar across the opening hours: where the shift sits in the day
  const bar = useMemo(() => {
    const o = opening ? toMin(opening) : 6 * 60
    const c = closing ? toMin(closing) : 23 * 60
    const span = Math.max(60, c - o)
    if (!s || !e) return null
    const a = Math.max(0, toMin(s) - o)
    let b = toMin(e) - o
    if (b <= a) b += 24 * 60
    return { left: (a / span) * 100, width: Math.min(100 - (a / span) * 100, ((b - a) / span) * 100), o, c }
  }, [s, e, opening, closing])

  const keep = (action: 'set' | 'off') => {
    if (!row || !date) return
    onDraft({ employeeId: row.id, workDate: date, action, startTime: action === 'set' ? s : null, endTime: action === 'set' ? e : null,
      note: note || null, reasonCode: reason })
    onClose()
  }

  if (!row || !date) return null
  return (
    <Modal open={open} onCancel={onClose} width={620} destroyOnHidden
      title={<span>{t('Chỉnh ca của')} <b>{row.name}</b> · {weekday} {ddmm(date)}</span>}
      footer={
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <Space>
            {isWork && canEdit && !locked && (
              <Tooltip title={missing ? t('Chọn lý do sửa trước') : undefined}>
                <Button danger icon={<DeleteOutlined />} disabled={!!missing} onClick={() => keep('off')}>{t('Xóa ca')}</Button>
              </Tooltip>
            )}
            {hasDraft && (
              <Tooltip title={t('Bỏ thay đổi chưa lưu của ô này, trở về ca đang lưu')}>
                <Button icon={<RollbackOutlined />} onClick={() => { onDiscard(); onClose() }}>{t('Bỏ thay đổi')}</Button>
              </Tooltip>
            )}
          </Space>
          <Space>
            <Button onClick={onClose}>{t('Đóng')}</Button>
            {canEdit && !locked && (
              <Button type="primary" icon={<SaveOutlined />} disabled={!valid || !changed} onClick={() => keep('set')}>
                {isWork ? t('Lưu tạm') : t('Thêm ca (tạm)')}
              </Button>
            )}
          </Space>
        </Space>
      }>
      <div className="rb-edit">
        <div className="rb-edit-meta">
          {row.position} · {row.type}{row.laborGroup !== 'Regular' ? ` · ${row.laborGroup}` : ''} · {t('mã {id}', { id: row.id })}
          {day && (
            <span className="rb-edit-now">
              {day.isDraft ? t('Đang sửa (chưa lưu)') : t('Hiện tại')}: {isWork ? `${day.startTime} - ${day.endTime}${day.shiftCode ? ` (${t('mã {id}', { id: day.shiftCode })})` : ''}` : t(day.offReason ?? day.dayType)}
            </span>
          )}
        </div>
        {locked && <Alert type="info" showIcon message={t(locked)} />}
        {!canEdit && stale && <Alert type="warning" showIcon message={t('Lịch cũ: bấm "Cập nhật lịch" trên trang trước, rồi mới sửa ca.')} />}
        {!canEdit && !stale && <Alert type="warning" showIcon message={t('Tài khoản chưa có quyền sửa lịch (Action.Publish.Schedule).')} />}
        {!locked && (
          <>
            <div className="rb-edit-times">
              <div className="field"><label>{t('Bắt đầu')}</label>
                <TimePicker value={start} onChange={setStart} format="HH:mm" minuteStep={30} needConfirm={false} disabled={!canEdit} allowClear={false} />
              </div>
              <span className="rb-edit-dash">–</span>
              <div className="field"><label>{t('Kết thúc')}</label>
                <TimePicker value={end} onChange={setEnd} format="HH:mm" minuteStep={30} needConfirm={false} disabled={!canEdit} allowClear={false} />
              </div>
              <div className={`rb-edit-dur ${hours > MAX_SHIFT_H ? 'warn' : ''}`}><b>{fmt(hours, 1)}h</b>
                <span>{hours < 1 || hours > 12 ? t('ca phải 1–12h') : t('giờ công')}</span></div>
            </div>
            {presets.length > 0 && canEdit && (
              <div className="rb-edit-presets">
                <span>{t('Ca đang dùng trong tuần:')}</span>
                {presets.slice(0, 10).map((p) => (
                  <Tooltip key={`${p.start}-${p.end}`} title={t('{n} ca trong tuần', { n: p.n })}>
                    <button type="button" className={`rb-preset ${s === p.start && e === p.end ? 'on' : ''}`}
                      onClick={() => { setStart(tm(p.start)); setEnd(tm(p.end)) }}>{p.start} - {p.end}</button>
                  </Tooltip>
                ))}
              </div>
            )}
            {bar && (
              <div className="rb-edit-bar">
                <div className="rb-edit-track"><div className="rb-edit-fill" style={{ left: `${bar.left}%`, width: `${bar.width}%` }} /></div>
                <div className="rb-edit-axis"><span>{opening ?? '06:00'}</span><span>{t('Giờ mở cửa')}</span><span>{closing ?? '23:00'}</span></div>
              </div>
            )}
            {warn.length > 0 && canEdit && (
              <Alert type="warning" showIcon style={{ marginTop: 10 }} message={t('Ca này đang vi phạm ràng buộc')}
                description={<ul style={{ paddingLeft: 18, margin: 0 }}>{warn.map((w) => <li key={w}>{w}</li>)}</ul>} />
            )}
            <div className="field" style={{ marginTop: 10 }}>
              <label>{t('Lý do sửa')} <span className="req">*</span></label>
              <EditReasonSelect value={reason} onChange={setReason} reasons={reasons} disabled={!canEdit} style={{ width: '100%' }}
                status={missing === 'reason' && changed ? 'error' : undefined} />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>{t('Ghi chú')}{missing === 'note' && <span className="req"> * {t('bắt buộc với lý do này')}</span>}</label>
              <Input.TextArea value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={200} showCount rows={2} disabled={!canEdit}
                placeholder={t('vd: đổi ca theo yêu cầu nhân viên')} />
            </div>
          </>
        )}
        {day?.isManual && !day.isDraft && (
          <div className="rb-edit-foot">{t('Sửa tay bởi {by}', { by: day.editedBy ?? '?' })}{day.editedAt ? ` ${t('lúc {time} {date}', { time: day.editedAt.slice(11, 16), date: ddmm(day.editedAt.slice(0, 10)) })}` : ''}</div>
        )}
        <div className="rb-edit-foot">
          {t('"Lưu tạm" chỉ giữ thay đổi trên trang. Sửa xong các ca, bấm')} <b>{t('Xác nhận')}</b> {t('để kiểm tra ràng buộc (giờ ca, mở / đóng cửa, quản lý, số người tối thiểu, kỹ năng, TCPH, giờ công tuần…) rồi lưu xuống hệ thống một lần.')}
        </div>
      </div>
    </Modal>
  )
}
