import { QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '../features/auth/AuthContext'
import { I18nProvider } from '../shared/i18n/I18nContext'
import { AppRouter } from './router'
import { queryClient } from './queryClient'

export default function App() {
  return (
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </QueryClientProvider>
    </I18nProvider>
  )
}
