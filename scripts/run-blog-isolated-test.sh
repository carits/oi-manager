#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pnpm --dir "$ROOT_DIR/apps/server" exec vitest run \
  tests/api-contract-layer.test.ts tests/blog-knowledge-domain.test.ts
