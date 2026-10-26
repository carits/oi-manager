import type { AnchorHTMLAttributes } from 'react'
export const useAuth = () => ({ user: { userId: 1, organizationId: 42, organizationType: 'school', organizationRole: 'teacher', accountRole: 'user' }, sessionKey: 'teaching-browser' })
export const useParams = () => ({ organizationId: '42', segments: ['71'] })
export const usePathname = () => '/org/42/learners/71'
export const useRouter = () => ({ push: (href: string) => { window.location.href = href } })
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...props} /> }
