#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
pnpm --filter server exec vitest run \
    tests/api-contract-layer.test.ts \
    tests/submission.test.ts \
    tests/remote-archive-retirement.test.ts
