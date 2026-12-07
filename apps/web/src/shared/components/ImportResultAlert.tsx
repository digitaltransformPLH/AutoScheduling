// Result of an Excel import on the data-input pages (same block as "Nhập bảng kỹ năng" on Kỹ năng nhân viên).
import { Alert } from 'antd'

export type ImportResult = {
  created: number
  updated?: number
  failed: number
  errors: { row: number; plantCode?: string | null; message: string }[]
}

export function ImportResultAlert({ result, onClose, extra }: { result: ImportResult; onClose: () => void; extra?: string }) {
  const parts = [`thêm ${result.created}`, ...(result.updated === undefined ? [] : [`cập nhật ${result.updated}`]), `${result.failed} dòng lỗi`]
  return (
    <Alert closable onClose={onClose} style={{ marginBottom: 14 }} showIcon
      type={result.failed ? (result.created || result.updated ? 'warning' : 'error') : 'success'}
      message={`Import xong: ${parts.join(' · ')}${extra ? ` · ${extra}` : ''}`}
      description={result.errors.length ? (
        <div style={{ maxHeight: 220, overflow: 'auto' }}>
          {result.errors.map((e, i) => (
            <div key={i}>Dòng {e.row}{e.plantCode ? ` (${e.plantCode})` : ''}: {e.message}</div>
          ))}
        </div>
      ) : undefined} />
  )
}

/** save a downloaded blob under its file name */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}
