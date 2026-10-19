import { notFound, redirect } from 'next/navigation'
import { RegisterForm } from '@/features/auth'
import { readPublicOrganizationEntry } from '@/lib/organizationEntry'

export default async function SchoolRegisterPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const result = await readPublicOrganizationEntry(slug)
  if (result.state === 'missing') notFound()
  if (result.state !== 'found') return <main role="alert">学校入口暂时无法打开，请稍后重试。</main>
  if (result.entry.slug !== slug) redirect('/s/' + encodeURIComponent(result.entry.slug) + '/register')
  return <RegisterForm organizationEntry={result.entry} />
}
