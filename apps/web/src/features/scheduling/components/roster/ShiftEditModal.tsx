// "Chỉnh ca" dialog (like Palexy): set start / end (or pick a shift used this week), note, delete -> OFF.
// Saving writes the stored roster directly (no engine re-run); coverage, TCPH and warnings are recomputed server side.
import { DeleteOutlined, SaveOutlined } from '@ant-design/icons'
import { Alert, Button, Input, Modal, Popconfirm, Space, TimePicker, Tooltip, message, notification } from 'antd'
import dayjs, { type Dayjs } from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import type { RosterDay } from '../../api/client'
import { useEditShift } from '../../api/hooks'
import { ddmm, fmt, toMin } from '../../lib/format'
import { spanHours } from '../../lib/rosterBoard'
import type { BoardRow } from './BoardTable'

type Props = {
  open: boolean
  onClose: () => void
  store: string
  week: string
  row: BoardRow | null
  date: string | null
  weekday?: string
  opening?: string | null
  closing?: string | null
  presets: { start: string; end: string; n: number }[]
  canEdit: boolean
}

const LOCKED: Record<string, string> = {
  'Nghỉ phép': 'Nhân viên nghỉ phép ngày này: sửa ở màn Availability (đăng ký nghỉ phép).',
  'Đi hỗ trợ': 'Nhân viên đi hỗ trợ store khác ngày này: sửa ở màn Secondment.',
  'Ở store gốc': 'Nhân viên mượn làm ở store gốc ngày này.',
}

const t = (v?: string | null) => (v ? dayjs(`2000-01-01T${v}`) : null)

export function ShiftEditModal({ open, onClose, store, week, row, date, weekday, opening, closing, presets, canEdit }: Props) {
  const day: RosterDay | undefined = row && date ? row.days[date] : undefined
  const isWork = day?.dayType === 'Làm'
  const locked = day ? LOCKED[day.dayType] ?? (day.offReason === 'Store đóng cửa' ? 'Store đóng cửa ngày này.' : null) : null
  const [start, setStart] = useState<Dayjs | null>(null)
  const [end, setEnd] = useState<Dayjs | null>(null)
  const [note, setNote] = useState('')
  const edit = useEditShift(store, week)

  useEffect(() => {
    if (!open) return
    setStart(t(isWork ? day?.startTime : presets[0]?.start ?? '08:00'))
    setEnd(t(isWork ? day?.endTime : presets[0]?.end ?? '16:00'))
    setNote(day?.isManual ? day.note ?? '' : '')
  }, [open, day, isWork, presets])

  const s = start?.format('HH:mm') ?? null
  const e = end?.format('HH:mm') ?? null
  const hours = spanHours(s, e)
  const changed = !isWork || s !== day?.startTime || e !== day?.endTime || (note || '') !== ((day?.isManual && day.note) || '')
  const valid = !!s && !!e && hours >= 1 && hours <= 12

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

  const submit = (action: 'set' | 'off') => {
    if (!row || !date) return
    edit.mutate({ employeeId: row.id, workDate: date, action, startTime: s, endTime: e, note: note || null }, {
      onSuccess: (r) => {
        message.success(r.message)
        if (r.warnings?.length) {
          notification.warning({ message: 'Lưu ý sau khi sửa ca', description: <ul style={{ paddingLeft: 18, margin: 0 }}>{r.warnings.map((w) => <li key={w}>{w}</li>)}</ul>, duration: 10 })
        }
        onClose()
      },
      onError: (err) => message.error((err as Error).message),
    })
  }

  if (!row || !date) return null
  return (
    <Modal open={open} onCancel={onClose} width={620} destroyOnHidden maskClosable={!edit.isPending}
      title={<span>Chỉnh ca của <b>{row.name}</b> · {weekday} {ddmm(date)}</span>}
      footer={
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <span>
            {isWork && canEdit && !locked && (
              <Popconfirm title="Xóa ca này?" description="Ngày này thành OFF (lý do: Chỉnh tay)." okText="Xóa" cancelText="Không"
                okButtonProps={{ danger: true }} onConfirm={() => submit('off')}>
                <Button danger icon={<DeleteOutlined />} disabled={edit.isPending}>Xóa ca</Button>
              </Popconfirm>
            )}
          </span>
          <Space>
            <Button onClick={onClose} disabled={edit.isPending}>Đóng</Button>
            {canEdit && !locked && (
              <Button type="primary" icon={<SaveOutlined />} loading={edit.isPending} disabled={!valid || !changed} onClick={() => submit('set')}>
                {edit.isPending ? 'Đang tính lại lịch…' : isWork ? 'Lưu' : 'Thêm ca'}
              </Button>
            )}
          </Space>
        </Space>
      }>
      <div className="rb-edit">
        <div className="rb-edit-meta">
          {row.position} · {row.type}{row.laborGroup !== 'Regular' ? ` · ${row.laborGroup}` : ''} · mã {row.id}
          {day && (
            <span className="rb-edit-now">
              Hiện tại: {isWork ? `${day.startTime} - ${day.endTime}${day.shiftCode ? ` (mã ${day.shiftCode})` : ''}` : day.offReason ?? day.dayType}
            </span>
          )}
        </div>
        {locked && <Alert type="info" showIcon message={locked} />}
        {!canEdit && <Alert type="warning" showIcon message="Tài khoản chưa có quyền sửa lịch (Action.Publish.Schedule)." />}
        {!locked && (
          <>
            <div className="rb-edit-times">
              <div className="field"><label>Bắt đầu</label>
                <TimePicker value={start} onChange={setStart} format="HH:mm" minuteStep={15} needConfirm={false} disabled={!canEdit} allowClear={false} />
              </div>
              <span className="rb-edit-dash">–</span>
              <div className="field"><label>Kết thúc</label>
                <TimePicker value={end} onChange={setEnd} format="HH:mm" minuteStep={15} needConfirm={false} disabled={!canEdit} allowClear={false} />
              </div>
              <div className="rb-edit-dur"><b>{fmt(hours, 1)}h</b><span>{hours < 1 || hours > 12 ? 'ca phải 1–12h' : 'giờ công'}</span></div>
            </div>
            {presets.length > 0 && canEdit && (
              <div className="rb-edit-presets">
                <span>Ca đang dùng trong tuần:</span>
                {presets.slice(0, 10).map((p) => (
                  <Tooltip key={`${p.start}-${p.end}`} title={`${p.n} ca trong tuần`}>
                    <button type="button" className={`rb-preset ${s === p.start && e === p.end ? 'on' : ''}`}
                      onClick={() => { setStart(t(p.start)); setEnd(t(p.end)) }}>{p.start} - {p.end}</button>
                  </Tooltip>
                ))}
              </div>
            )}
            {bar && (
              <div className="rb-edit-bar">
                <div className="rb-edit-track"><div className="rb-edit-fill" style={{ left: `${bar.left}%`, width: `${bar.width}%` }} /></div>
                <div className="rb-edit-axis"><span>{opening ?? '06:00'}</span><span>Giờ mở cửa</span><span>{closing ?? '23:00'}</span></div>
              </div>
            )}
            <div className="field" style={{ marginTop: 10 }}>
              <label>Ghi chú</label>
              <Input.TextArea value={note} onChange={(ev) => setNote(ev.target.value)} maxLength={200} showCount rows={2} disabled={!canEdit}
                placeholder="vd: đổi ca theo yêu cầu nhân viên" />
            </div>
          </>
        )}
        {day?.isManual && (
          <div className="rb-edit-foot">Sửa tay bởi {day.editedBy ?? '?'}{day.editedAt ? ` lúc ${day.editedAt.slice(11, 16)} ${ddmm(day.editedAt.slice(0, 10))}` : ''}</div>
        )}
        <div className="rb-edit-foot">
          Lưu sẽ cập nhật thẳng lịch trong hệ thống (không chạy lại engine): số người theo giờ, TCPH, giờ công và cảnh báo được tính lại.
          Bấm "Tạo lại lịch" sẽ thay toàn bộ lịch, kể cả ca sửa tay.
        </div>
      </div>
    </Modal>
  )
}
