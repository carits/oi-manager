#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEST_SCOPE="${RATING_TEST_SCOPE:-rating}"
if [[ "$TEST_SCOPE" == "full" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run
elif [[ "$TEST_SCOPE" == "rating" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    tests/api-contract-layer.test.ts tests/rating-domain.test.ts
elif [[ "$TEST_SCOPE" == "contest-cutover" ]]; then
  pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
    tests/rating-domain.test.ts tests/contest-aggregate-boundary.test.ts \
    tests/contest-canonical-submission-identity.test.ts tests/contest-query-facade.test.ts \
    tests/contest-scoring-rules.test.ts tests/contest.test.ts \
    tests/blog-knowledge-domain.test.ts tests/judge-run-domain.test.ts \
    tests/data-market.test.ts tests/dashboard-workspace.test.ts \
    tests/platform-contests.test.ts tests/school-contest.test.ts
else
  echo "Invalid RATING_TEST_SCOPE: expected rating, contest-cutover or full" >&2
  exit 1
fi
