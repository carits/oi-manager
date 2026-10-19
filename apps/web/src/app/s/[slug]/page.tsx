import { notFound, redirect } from 'next/navigation'
import { LoginForm } from '@/features/auth'
import { readPublicOrganizationEntry } from '@/lib/organizationEntry'
import { getServerSession } from '@/lib/serverSession'

export default async function OrganizationEntryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const result = await readPublicOrganizationEntry(slug)
  if (result.state === 'missing') notFound()
  if (result.state !== 'found') return <main role="alert">学校入口暂时无法打开，请稍后重试。</main>
  const entry = result.entry
  if (entry.slug !== slug) redirect('/s/' + encodeURIComponent(entry.slug))
  const session = await getServerSession(String(entry.organizationId))
  if (session.state === 'authenticated' && session.user.organizationId === entry.organizationId && session.user.organizationRole) {
    redirect('/org/' + entry.organizationId + '/overview')
  }
  return <LoginForm organizationEntry={entry} />
}
