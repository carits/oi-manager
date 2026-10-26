import { createRoot } from 'react-dom/client'
import { IdentityChooser } from '../../apps/web/src/features/workspace/ui/IdentityChooser'
import { AssignmentWorkspace } from '../../apps/web/src/features/assignment/ui/AssignmentWorkspace'
import { ToastProvider } from '../../apps/web/src/components/ui/Toast'
import { UnsavedChangesProvider } from '../../apps/web/src/components/navigation/UnsavedChangesProvider'
import { user } from './fixtures'
import '../../apps/web/src/styles/globals.css'
import './fixture.css'
createRoot(document.getElementById('root')!).render(window.location.pathname === '/identity'
  ? <IdentityChooser user={user} />
  : <ToastProvider><UnsavedChangesProvider><div className="fixture"><AssignmentWorkspace /></div></UnsavedChangesProvider></ToastProvider>)
