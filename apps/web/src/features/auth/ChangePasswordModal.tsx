// "Đổi mật khẩu" (header): the signed-in user changes their own password; the current one is required.
import { Alert, Form, Input, Modal } from 'antd'
import { useState } from 'react'
import { useI18n } from '../../shared/i18n/I18nContext'
import { changePassword } from './api'

type Values = { currentPassword: string; newPassword: string; confirm: string }

export function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const [form] = Form.useForm<Values>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const close = () => {
    form.resetFields()
    setError('')
    setDone(false)
    onClose()
  }

  const submit = async (v: Values) => {
    setSaving(true)
    setError('')
    try {
      await changePassword({ currentPassword: v.currentPassword, newPassword: v.newPassword })
      setDone(true)
      form.resetFields()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} title={t('Đổi mật khẩu')} onCancel={close} okText={done ? t('Đóng') : t('Lưu')} cancelText={t('Đóng')}
      onOk={() => (done ? close() : form.submit())} confirmLoading={saving} cancelButtonProps={{ style: done ? { display: 'none' } : undefined }}
      destroyOnHidden>
      {done ? (
        <Alert type="success" showIcon message={t('Đã đổi mật khẩu.')} />
      ) : (
        <Form form={form} layout="vertical" onFinish={submit} requiredMark={false}>
          <Form.Item name="currentPassword" label={t('Mật khẩu hiện tại')} rules={[{ required: true, message: t('Nhập mật khẩu hiện tại.') }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="newPassword" label={t('Mật khẩu mới')} extra={t('Ít nhất 8 ký tự, gồm cả chữ và số.')}
            rules={[{
              validator: (_, v: string) => (v && v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v)
                ? Promise.resolve() : Promise.reject(new Error(t('Ít nhất 8 ký tự, gồm cả chữ và số.')))),
            }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="confirm" label={t('Nhập lại mật khẩu mới')} dependencies={['newPassword']}
            rules={[({ getFieldValue }) => ({
              validator: (_, v: string) => (v && v === getFieldValue('newPassword')
                ? Promise.resolve() : Promise.reject(new Error(t('Mật khẩu nhập lại không khớp.')))),
            })]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          {error && <Alert type="error" showIcon message={error} />}
        </Form>
      )}
    </Modal>
  )
}
