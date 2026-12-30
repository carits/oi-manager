#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEST_SCOPE="${ASSIGNMENT_TEST_SCOPE:-assignment}"
if [[ "$TEST_SCOPE" == "full" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run
elif [[ "$TEST_SCOPE" == "release-invariants" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run tests/economy-loop.test.ts tests/solution-editorial-domain.test.ts tests/blog-knowledge-domain.test.ts
elif [[ "$TEST_SCOPE" == "assignment" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    tests/api-contract-layer.test.ts tests/assignment.test.ts tests/background-services.test.ts
elif [[ "$TEST_SCOPE" == "problem-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    tests/api-contract-layer.test.ts tests/problem-judge-api.test.ts \
    tests/problem-library-isolation.test.ts tests/problem-testset-slot.test.ts tests/testdata.test.ts
elif [[ "$TEST_SCOPE" == "platform-problem-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/problem-library-isolation.test.ts \
    tests/security-boundaries.test.ts tests/oj-fetcher-queue.service.test.ts
elif [[ "$TEST_SCOPE" == "oj-account-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/oj-accounts.test.ts
elif [[ "$TEST_SCOPE" == "chat-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/chat.test.ts
elif [[ "$TEST_SCOPE" == "organization-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/organization-creation.test.ts \
    tests/organization-join.test.ts tests/platform-organization-access.test.ts
elif [[ "$TEST_SCOPE" == "notification-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/notification.test.ts \
    tests/organization-join.test.ts
elif [[ "$TEST_SCOPE" == "workspace-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/dashboard-workspace.test.ts \
    tests/admin-access.test.ts tests/organization-join.test.ts
elif [[ "$TEST_SCOPE" == "auth-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/auth.test.ts tests/admin-access.test.ts
elif [[ "$TEST_SCOPE" == "user-profile-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/user-profile.test.ts
elif [[ "$TEST_SCOPE" == "identity-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/user-admin-contract.test.ts \
    tests/client-telemetry.test.ts tests/admin-access.test.ts
elif [[ "$TEST_SCOPE" == "team-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/teams.test.ts
elif [[ "$TEST_SCOPE" == "data-market-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/data-market-policy.test.ts tests/data-market.test.ts
elif [[ "$TEST_SCOPE" == "contribution-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/economy-api.test.ts \
    tests/economy-loop.test.ts tests/evaluation-budget.test.ts
elif [[ "$TEST_SCOPE" == "platform-binding-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/remote-archive.test.ts
elif [[ "$TEST_SCOPE" == "ranking-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/rating-domain.test.ts \
    tests/economy-api.test.ts tests/teams.test.ts tests/regression.test.ts
elif [[ "$TEST_SCOPE" == "ai-governance-contract" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism tests/api-contract-layer.test.ts tests/ai-token-service.test.ts \
    tests/economy-api.test.ts tests/evaluation-budget.test.ts
elif [[ "$TEST_SCOPE" == "authorization" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    tests/authorization-boundary.test.ts tests/auth.test.ts tests/organization-creation.test.ts \
    tests/organization-join.test.ts tests/platform-organization-access.test.ts tests/permissions.test.ts \
    tests/security-boundaries.test.ts tests/submission.test.ts
elif [[ "$TEST_SCOPE" == "contest-cutover" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism \
    tests/application-composition.test.ts \
    tests/oj-adapters-registry.test.ts tests/contest-query-facade.test.ts \
    tests/contest-canonical-submission-identity.test.ts \
    tests/rating-domain.test.ts tests/data-market.test.ts tests/dashboard-workspace.test.ts \
    tests/school-contest.test.ts tests/contest.test.ts tests/blog-knowledge-domain.test.ts \
    tests/submission.test.ts tests/judge-run-domain.test.ts
elif [[ "$TEST_SCOPE" == "contest-core" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    --no-file-parallelism \
    tests/application-composition.test.ts tests/contest-query-facade.test.ts \
    tests/contest-canonical-submission-identity.test.ts \
    tests/school-contest.test.ts tests/contest.test.ts
else
  echo "Invalid ASSIGNMENT_TEST_SCOPE: expected assignment, problem-contract, platform-problem-contract, oj-account-contract, chat-contract, organization-contract, notification-contract, workspace-contract, auth-contract, user-profile-contract, identity-contract, team-contract, data-market-contract, contribution-contract, platform-binding-contract, ranking-contract, ai-governance-contract, authorization, release-invariants, contest-core, contest-cutover or full" >&2
  exit 1
fi
