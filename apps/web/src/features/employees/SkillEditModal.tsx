// Kỹ năng of one employee (Proficiency Chart: level 1-3 for the 6 stations + Ngày được đánh giá), from the Nhân viên page.
import { useMutation } from '@tanstack/react-query'
import { App, DatePicker, Form, Modal, Select } from 'antd'
import dayjs from 'dayjs'
import { useEffect } from 'react'
import type { EmployeeListItemDto } from '../../shared/api/types'
import { STATIONS, type UpdateProficiency, updateProficiency } from '../scheduling/api/proficiency'

export function SkillEditModal({ employee, onClose, onSaved }: {
  employee: EmployeeListItemDto | null
  onClose: () => void
  onSaved: () => void
}) {
  const { message } = App.useApp()
  const [form] = Form.useForm()

  useEffect(() => {
    if (!employee) return
    form.setFieldsValue({
      ...Object.fromEntries(STATIONS.map((s) => [s.key, employee[s.key] ?? null])),
      assessedOn: employee.skillAssessedOn ? dayjs(employee.skillAssessedOn) : null,
    })
  }, [employee, form])

  const save = useMutation({
    mutationFn: (body: UpdateProficiency) => updateProficiency(employee!.id, body),
    onSuccess: () => {
      message.success('Đã lưu kỹ năng')
      onSaved()
      onClose()
    },
    onError: (e) => message.error((e as Error).message),
  })

  const submit = async () => {
    const v = await form.validateFields()
    save.mutate({
      ...Object.fromEntries(STATIONS.map((s) => [s.key, v[s.key] ?? null])),
      assessedOn: v.assessedOn ? (v.assessedOn as dayjs.Dayjs).format('YYYY-MM-DD') : null,
    })
  }

  return (
    <Modal open={!!employee} title={employee ? `Kỹ năng · ${employee.fullName}` : ''} onCancel={onClose}
      onOk={submit} okText="Lưu" cancelText="Hủy" confirmLoading={save.isPending} destroyOnHidden>
      <div className="input-hint" style={{ marginBottom: 10 }}>Mức 1–3 cho 6 quầy (3 = đạt ISB mức 3) · để trống = chưa đánh giá</div>
      <Form form={form} layout="vertical">
        {STATIONS.map((s) => (
          <Form.Item key={s.key} name={s.key} label={s.label} style={{ marginBottom: 10 }}>
            <Select allowClear placeholder="Chưa đánh giá" options={[1, 2, 3].map((n) => ({ value: n, label: `Mức ${n}` }))} />
          </Form.Item>
        ))}
        <Form.Item name="assessedOn" label="Ngày được đánh giá">
          <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
