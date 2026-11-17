import type { AnchorHTMLAttributes } from 'react'
export const useRouter = () => ({ push: (href: string) => { location.href = href }, replace: (href: string) => { location.href = href } })
export const usePathname = () => location.pathname
export const useSearchParams = () => new URLSearchParams(location.search)
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...props} /> }
