import {
  Activity, BookOpen, CircleHelp, ClipboardList, Database, Dumbbell, FileCheck2,
  Home, Library, Link2, ListChecks, PenLine, School, ShieldCheck, Trophy, Users, UsersRound,
  WalletCards, type LucideIcon,
} from 'lucide-react'

// 中文称谓随组织类型变化，图标始终跟随同一导航目标。
const routeIcons: Record<string, LucideIcon> = {
  personal: Home, admin: Home, 'platform-admin': Home, overview: Home,
  schools: School, organizations: School, campus: School, 'management?tab=applications': School,
  guardian: Users, users: Users, 'management?tab=students': Users, teams: UsersRound,
  homeworks: ClipboardList, contests: Trophy, 'training-sessions': Dumbbell,
  'problem-lists': ListChecks, problems: Library, rankings: Activity, submissions: BookOpen,
  'oj-accounts': Link2, wallet: WalletCards, ai: WalletCards, 'ops-reporting': Activity,
  contributions: ShieldCheck, '/personal/contributions': Activity,
  'chat-reports': ShieldCheck, 'blog-moderation': ShieldCheck, knowledge: BookOpen,
  blogs: PenLine, 'data-market': Database, 'problem-tags': ListChecks, 'platform-admissions': FileCheck2,
}

export function getNavigationIcon(href: string): LucideIcon {
  return routeIcons[href] || routeIcons[href.slice(href.lastIndexOf('/') + 1)] || CircleHelp
}

export function hasNavigationIcon(href: string) { return getNavigationIcon(href) !== CircleHelp }
