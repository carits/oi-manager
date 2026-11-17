import { createRoot } from 'react-dom/client'
import PlatformAdmissionsPage from '../../apps/web/src/app/platform-admin/platform-admissions/page'
import { ProblemAdmissionHistoryPanel } from '../../apps/web/src/features/problem/ui/ProblemAdmissionHistoryPanel'
import { ToastProvider } from '../../apps/web/src/components/ui/Toast'
import { UnsavedChangesProvider } from '../../apps/web/src/components/navigation/UnsavedChangesProvider'
import '../../apps/web/src/styles/globals.css'

createRoot(document.getElementById('root')!).render(<ToastProvider><UnsavedChangesProvider>
  {location.pathname === '/applicant' ? <ProblemAdmissionHistoryPanel problemId={79} /> : <PlatformAdmissionsPage />}
</UnsavedChangesProvider></ToastProvider>)
