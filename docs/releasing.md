# Releasing Better Color Highlight

Prepare the version locally. Pushing its Git tag starts the Release workflow,
which validates the tagged commit, publishes the installed VSIX to Marketplace
using GitHub Actions OIDC, then creates the GitHub release.

## Configure Trusted Publishing once

In the repository's GitHub settings, restrict the `release` environment to
tags matching `v*`. In [Marketplace publisher management](https://marketplace.visualstudio.com/manage),
open `ntnyq` → **Trusted Publishing** → **Create** and use these values.

| Field            | Value                           |
| ---------------- | ------------------------------- |
| Policy name      | Better Color Highlight release  |
| Repository owner | `ntnyq`                         |
| Repository       | `vscode-better-color-highlight` |
| Workflow         | `release.yml`                   |
| Environment      | `release`                       |

Only the Marketplace job has `id-token: write`. The workflow uses the locked
`@vscode/vsce` with [Trusted Publishing](https://github.com/microsoft/vscode-vsce#trusted-publishing)
and needs no Marketplace secret. Retire any old PAT after confirming a successful
OIDC publication and migrating any other consumers of that token.

## Prepare a version

1. Update `docs/release-notes-next.md` with the behavior changes and boundaries.
2. Run `pnpm release:version --release <version> --yes`. This updates the version,
   regenerates extension metadata and the command and configuration references,
   then builds both runtime entries. It does not
   commit, create a tag, or push.
3. Run `pnpm release:check`. This checks formatting, lint, types, unit/snapshot
   tests, desktop and Chromium Web hosts, and an installed VSIX. Linux needs a
   display server, for example `xvfb-run -a pnpm release:check`.
4. Inspect the local `dist/release.vsix` from the package test. It should contain
   only production bundles. Development test bundles and the test-only Kotlin
   language extension must stay excluded. The workflow builds and tests its own
   archive on Ubuntu. Use that artifact for publication verification.
5. Review and commit the complete release changes. Keep this commit available
   for the later version tag. A preparation-only run ends here.

Unit tests finish before VS Code launches. Correctness checks have no fixed
wall-clock performance threshold; `pnpm bench` records timing trends separately.

## VS Code compatibility

Keep `engines.vscode` at `^1.116.0` and pin `@types/vscode` to `1.116.0` so
type checks use the oldest supported API. Exclude both from routine dependency
upgrades. Raise the minimum only when a feature requires a newer VS Code API
or runtime. Document that requirement in the release notes and update the
extension manifest, test extension, lockfile, CI matrix, compatibility tests,
and documentation together.

CI runs desktop tests on Ubuntu and Windows with VS Code 1.116.0 and stable.
Web and installed-VSIX checks run on Ubuntu with stable. To test the minimum
desktop version locally, run `pnpm build` followed by
`VSCODE_VERSION=1.116.0 pnpm test:e2e:electron`.

## Publish the prepared version

For a new, unversioned release, `pnpm release` combines the version prompt and
complete preparation checks. It stops before publication so the final changes
can be reviewed and committed. Do not use it after a version has already been
prepared.

1. Run `pnpm release:verify` on the reviewed commit. Push the commit, then
   create and push the matching `v<version>` tag on that commit.
2. Follow the [Release workflow](https://github.com/ntnyq/vscode-better-color-highlight/actions/workflows/release.yml).
   It checks the tag against `package.json`, verifies a clean tree before and
   after `pnpm release:check`, and saves the installed `dist/release.vsix` as
   the `release-vsix` artifact. Record the VSIX SHA-256 from the job summary
   and the validation environment in the release notes.
3. The `publish` job downloads that artifact and runs
   `vsce publish --oidc --packagePath dist/release.vsix --skip-duplicate`.
   After it succeeds, the `release` job creates GitHub release notes with
   the lockfile-pinned `changelogithub`.

If a job fails, inspect both destinations and rerun only failed jobs to reuse
the validated archive. A duplicate version skips the upload. Verify it against
the original upload's SHA-256 before recording success.

## Verify public availability

After both jobs succeed, use the VSIX SHA-256 from the Release job summary:

```sh
pnpm release:verify-publication --version <version> --commit <full-release-commit-sha> --sha256 <vsix-sha256> --output /tmp/publication-verification.json
```

Alternatively, download and extract `release-vsix` from that run and replace
`--sha256 <vsix-sha256>` with `--artifact <path-to-extracted-release.vsix>`.
The Actions ZIP and a local rebuild can have different hashes.

The read-only verifier checks the public stable GitHub release, the remote
tag's resolved commit (including annotated tags), the tagged package identity
and version, the validated Marketplace listing, and the public versioned VSIX's
SHA-256. It never bumps, uploads, tags, or pushes. GitHub API requests can use
`GITHUB_TOKEN`; credentials are not forwarded to Marketplace or CDN requests.

Exit codes are `0` for verified, `2` for pending public availability or temporary
service failure, and `1` for mismatched evidence, invalid input, or an API error.
JSON reports keep each destination's status, so a pending GitHub release does
not conceal a Marketplace hash mismatch. Preserve pending evidence and rerun
the verification after synchronization; do not republish to repair a delay.
Malformed responses and access failures require investigation.

The manually dispatched **Verify publication** workflow accepts the version,
release commit SHA, and recorded VSIX SHA-256, and retains the JSON report as an
Actions artifact even when a destination is pending or mismatched. It requires
no Marketplace publishing credentials or dependency installation. Dispatch or
rerun this workflow after both publication steps using the same VSIX hash.

After both publications are verified, move the completed notes into
`docs/releases/v<version>.md` and start new next-release notes. Keep prepared
artifact hashes distinct from any later verification of Marketplace downloads.
