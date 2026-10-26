import type { AnchorHTMLAttributes } from 'react'
export const useAuth = () => ({ user: { userId: 319, organizationId: 42, organizationType: 'school', organizationRole: 'teacher', accountRole: 'user' }, sessionKey: 'workspace-matrix-ui' })
export const useParams = () => ({ organizationId: '42', assignmentId: '71' })
export const usePathname = () => window.location.pathname
export const useSearchParams = () => new URLSearchParams(window.location.search)
const router = { push: (href: string) => { window.location.href = href }, replace: (href: string) => { window.location.replace(href) } }
export const useRouter = () => router
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...props} /> }
