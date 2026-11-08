#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')

async function main() {
const [serverRoot, envFile = ''] = process.argv.slice(2)
if (!serverRoot) throw new Error('server release root is required')
if (!fs.existsSync(path.join(serverRoot, 'dist', 'index.js'))) throw new Error('server release is missing dist/index.js')

const requireFromServer = createRequire(path.join(serverRoot, 'dist', 'index.js'))
if (envFile) {
  const dotenv = requireFromServer('dotenv')
  dotenv.config({ path: envFile, override: false })
}
process.env.NODE_ENV = 'production'

const { PrismaClient } = requireFromServer('@prisma/client')
const prisma = new PrismaClient()
const inboxModule = require(path.join(serverRoot, 'dist/modules/dashboard/application/organization-inbox.service.js'))
const getOrganizationInbox = inboxModule.getOrganizationInbox
if (typeof getOrganizationInbox !== 'function') throw new Error('organization inbox service is missing from the release')

const roleCapabilities = {
  student: ['organization.view'],
  teacher: ['organization.view', 'membership.view.students', 'assignment.create', 'assignment.manage', 'contest.manage', 'membership.manage.students', 'team.create', 'problem.create', 'problem.manage', 'organization.finance.view'],
  organization_admin: ['organization.finance.spend', 'organization.view', 'membership.view.students', 'membership.view.teachers', 'assignment.create', 'assignment.manage', 'contest.manage', 'membership.manage.students', 'membership.manage.teachers', 'organization.settings', 'team.create', 'problem.create', 'problem.manage', 'organization.finance.view'],
  school_principal: ['organization.finance.spend', 'organization.view', 'membership.view.students', 'membership.view.teachers', 'assignment.create', 'assignment.manage', 'contest.manage', 'membership.manage.students', 'membership.manage.teachers', 'organization.settings', 'team.create', 'problem.create', 'problem.manage', 'organization.finance.view'],
}
const supportedRoles = Object.keys(roleCapabilities)
const membership = await prisma.organizationMembership.findFirst({
  where: {
    status: 'active',
    Organization: { status: 'active' },
    User: { status: 'active', role: 'user' },
    OR: [
      { RoleAssignments: { some: { roleKey: { in: supportedRoles } } } },
      { CapabilityGrants: { some: { capabilityKey: 'organization.view' } } },
    ],
  },
  orderBy: { id: 'asc' },
  select: {
    id: true,
    organizationId: true,
    userId: true,
    RoleAssignments: { select: { roleKey: true } },
    CapabilityGrants: { select: { capabilityKey: true } },
  },
})
if (!membership) throw new Error('no active organization membership is available for the business smoke')

const capabilities = new Set()
for (const role of membership.RoleAssignments.map(item => item.roleKey)) {
  for (const capability of roleCapabilities[role] || []) capabilities.add(capability)
}
for (const grant of membership.CapabilityGrants) {
  if (grant.capabilityKey === 'organization.view') capabilities.add(grant.capabilityKey)
}
if (!capabilities.has('organization.view')) throw new Error('selected smoke identity lacks organization.view')

try {
  const result = await getOrganizationInbox({
    organizationId: String(membership.organizationId),
    userId: String(membership.userId),
    organizationMembershipId: String(membership.id),
    capabilities,
  })
  if (!result || !Array.isArray(result.tasks) || !Array.isArray(result.teams)) {
    throw new Error('organization inbox returned an invalid shape')
  }
  process.stdout.write('[business-smoke] organization inbox passed\n')
} finally {
  await prisma.$disconnect()
}

}

main().catch(error => {
  console.error('[business-smoke] failed:', error instanceof Error ? error.message : error)
  process.exitCode = 1
})
