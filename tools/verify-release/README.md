# Releasing predator-verify

**Status, December 4, 2026:** the core and both package trees are in this repository and tested on Linux with Node 22 and 24 and Python 3.10 and 3.13. Nothing is published to npm or PyPI yet and the two package repositories do not exist yet. Until they do, people can install from this repository: see [`packages/`](../../packages/README.md). The macOS and Windows runs are still to come.

The verifier core lives here in Predator: `tools/verify-core/` (Node) and `tools/verify_core/` (Python), with the shared fixtures in `tools/verify-fixtures/`. The two package repos only carry vendored copies.

| Path here | Becomes |
| :--- | :--- |
| `js/` + vendored core and fixtures | `AetherAi4/predator-verify-js`, npm `@aetherai4/predator-verify` |
| `py/` + vendored core and fixtures | `AetherAi4/predator-verify-py`, PyPI `aether-predator-verify` |
| `vendor.mjs --shell single` | `predator-verify.mjs` on the predator-verify-js GitHub release, listed in `SHA256SUMS.txt` |

## Cut a prerelease

1. Commit the core change here with regenerated fixtures (`node tools/verify-fixtures/generate.mjs`). The `predator-verify` workflow must be green.
2. From a clean checkout, vendor into each package repo checkout: `node tools/verify-release/vendor.mjs --shell js --out ../predator-verify-js` and the same with `--shell py`. The script refuses uncommitted core or fixture changes.
3. Bump the version (`package.json`, `pyproject.toml`), commit, and wait for the package repo's `ci` workflow. Its cross-check job re-vendors from Predator at the recorded commit and diffs byte for byte, then runs both shells on every fixture.
4. Tag `v<version>` in each package repo. The release workflow self-tests, publishes as a prerelease (npm `--tag next`, PyPI pre-release version) and attaches the files and `SHA256SUMS.txt` to a GitHub prerelease.

## One-time setup (owner)

- Create the public repos `AetherAi4/predator-verify-js` and `AetherAi4/predator-verify-py`, push the vendored trees, and make the `cross-check` jobs required checks on `main`.
- npm: add an `NPM_TOKEN` secret with publish rights to the `@aetherai4` scope.
- PyPI: add a trusted publisher for `aether-predator-verify` pointing at `predator-verify-py`, workflow `release.yml`, environment `pypi`.

## Time-to-PASS metric

Seconds from a fresh runner to a PASS on the published ATL4S apply receipt: cold install (empty npm cache or pipx home), download of `apply.json` and `client-public.pem` from Predator `main`, and the verify run. The floor to ship is under 60 s on all six runner combinations per shell. Before the first publish the install comes from the packed tarball or built wheel, so registry download time is not in those numbers; rerun the package repo `ci` workflow with `source: registry` or `source: pypi` after publishing. Record each improvement in `METRIC.md` with its commit.

## Refresh the in-repository packages

After a core or fixture change is committed, regenerate the copies under `packages/` and commit them:

```sh
node tools/verify-release/vendor.mjs --shell py --out /tmp/pv-py
node tools/verify-release/vendor.mjs --shell single --out /tmp/pv-single
```

Copy the Python tree (without its `.github` folder) to `packages/predator-verify-py/`, and the single file with its `SHA256SUMS.txt` to `packages/`. `node --test tools/verify-release/check-packages.test.mjs` fails until they match.
