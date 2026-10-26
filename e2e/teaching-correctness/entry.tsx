import { createRoot } from 'react-dom/client'
import OrganizationLearnerDetailPage from '../../apps/web/src/features/organization-account/ui/OrganizationLearnerDetailPage'
import { UnsavedChangesProvider } from '../../apps/web/src/components/navigation/UnsavedChangesProvider'
createRoot(document.getElementById('root')!).render(<UnsavedChangesProvider><OrganizationLearnerDetailPage /></UnsavedChangesProvider>)
