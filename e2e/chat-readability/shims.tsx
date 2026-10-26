import type { AnchorHTMLAttributes } from 'react'
const auth = { user: { userId: 1, username: '当前用户', accountRole: 'user' }, sessionKey: 'chat-readability' }
export const useAuth = () => auth
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...props} /> }
