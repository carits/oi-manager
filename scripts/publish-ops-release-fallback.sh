#!/usr/bin/env bash
set -euo pipefail

repo='carits/oi-manager'
[[ "${GITHUB_REPOSITORY:-}" == "$repo" && "${GITHUB_REF:-}" == 'refs/heads/main' ]] || { echo 'Only exact main CI may publish' >&2; exit 1; }
[[ "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ && "${GITHUB_RUN_ID:-}" =~ ^[1-9][0-9]*$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[1-9][0-9]*$ ]] || { echo 'CI run identity is incomplete' >&2; exit 1; }
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]] || { echo 'Checkout differs from CI commit' >&2; exit 1; }
python3 - <<'PY'
import json
import os
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile

root = Path('.ops-release')
manifest = json.loads((root / 'manifest.json').read_text())
expected = ('carits/oi-manager', os.environ['GITHUB_SHA'], int(os.environ['GITHUB_RUN_ID']), int(os.environ['GITHUB_RUN_ATTEMPT']))
actual = (manifest['repository'], manifest['commit'], manifest['runId'], manifest['runAttempt'])
if actual != expected or manifest['workflowPath'] != '.github/workflows/ops-release.yml':
    raise SystemExit('Manifest identity differs from CI run')
names = [component['archive'] for component in manifest['components']]
if len(names) != len(set(names)) or sorted(names) != sorted(path.relative_to(root).as_posix() for path in (root / 'components').glob('*.tar.gz')):
    raise SystemExit('Manifest component list differs from packaged archives')
files = [root / 'manifest.json', *(root / name for name in sorted(names))]
if any(not path.is_file() or path.is_symlink() for path in files):
    raise SystemExit('Release contains missing or linked files')
with ZipFile(root / 'delivery.zip', 'w', compression=ZIP_STORED, allowZip64=False) as archive:
    for path in files:
        # The bootstrap receiver consumes a delivery ZIP whose contract is
        # rooted at manifest.json and components/.  Keep the build workspace
        # prefix out of the published archive.
        archive.write(path, path.relative_to(root).as_posix())
if (root / 'delivery.zip').stat().st_size > 512 * 1024 * 1024:
    raise SystemExit('Release delivery ZIP exceeds bounded size')
PY

zip_sha="$(sha256sum .ops-release/delivery.zip | cut -d' ' -f1)"
tag="ops-ci-${GITHUB_SHA}-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
gh release create "$tag" .ops-release/delivery.zip --repo "$repo" --target "$GITHUB_SHA" --title "Ops CI $GITHUB_SHA run $GITHUB_RUN_ID attempt $GITHUB_RUN_ATTEMPT" --notes "CI-built exact Main release; verify workflow jobs, tag, immutable attestation, asset digest and manifest before deployment." --prerelease --latest=false
[[ "$(gh api "repos/$repo/git/ref/tags/$tag" --jq .object.sha)" == "$GITHUB_SHA" ]] || { echo 'Published tag targets a different commit' >&2; exit 1; }
[[ "$(gh api "repos/$repo/releases/tags/$tag" --jq ".immutable == true and .draft == false and (.assets | length) == 1 and .assets[0].name == \"delivery.zip\" and .assets[0].digest == \"sha256:$zip_sha\"")" == 'true' ]] || { echo 'Published release is not immutable or asset digest differs' >&2; exit 1; }
echo "Immutable Release fallback published: $tag sha256:$zip_sha"
