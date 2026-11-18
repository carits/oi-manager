import { createContext, useContext, useSyncExternalStore, type AnchorHTMLAttributes } from 'react'

export const ReferenceHarnessContext = createContext({
  sessionKey: 'personal:tester',
  user: { userId: 'tester', accountRole: 'user' },
  pathname: '/personal/training-sessions',
})
export function useAuth() { return useContext(ReferenceHarnessContext) }
export function usePathname() { return useContext(ReferenceHarnessContext).pathname }
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...props} /> }

export async function getMyOrganizations() { return {memberships:[{status:'active',Organization:{id:42,name:'验收学校'}}]} }

function subscribeNavigation(update: () => void) {
  window.addEventListener('popstate', update)
  return () => window.removeEventListener('popstate', update)
}
export function useSearchParams() {
  return new URLSearchParams(useSyncExternalStore(subscribeNavigation, () => window.location.search))
}
export const useParams = () => ({})
function navigate(href: string, replace: boolean) {
  if (replace) window.history.replaceState(null, '', href)
  else window.history.pushState(null, '', href)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
export function useRouter() {
  return { push: (href: string) => navigate(href, false), replace: (href: string) => navigate(href, true),
    back: () => window.history.back() }
}
