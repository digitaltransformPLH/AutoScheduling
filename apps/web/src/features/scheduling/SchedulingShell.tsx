import { App, ConfigProvider } from 'antd'
import type { ReactNode } from 'react'
import { antdTheme } from './theme/tokens'
import './scheduling.css'

export function SchedulingShell({ children }: { children: ReactNode }) {
  return (
    <ConfigProvider theme={antdTheme}>
      {/* App = context for message / modal hooks (App.useApp): the static antd 5 API does not render with React 19 */}
      <App component={false}>
        <div className="scheduling-root">{children}</div>
      </App>
    </ConfigProvider>
  )
}