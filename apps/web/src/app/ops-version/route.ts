import { webRuntimeSnapshot } from './runtime-identity'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const identity = webRuntimeSnapshot()
  return Response.json(identity, { status: identity.identityStatus === 'loaded' ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
