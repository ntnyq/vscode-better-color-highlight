import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { version } from '../../src/meta'

describe('release workflow', () => {
  it('checks the final version before uploading without bumping it again', async () => {
    const { scripts } = JSON.parse(await readFile('package.json', 'utf8')) as {
      scripts: Record<string, string>
    }

    expect(scripts['release:check'].split(' ')).toStrictEqual([
      'run-s',
      'format:check',
      'lint',
      'typecheck',
      'test:all',
      'test:package',
    ])
    expect(scripts.test).toBe('run-s test:unit build test:e2e:web')
    expect(scripts['test:e2e:web']).toContain('--headless')
    expect(scripts['test:all']).toBe('run-s test:unit test:e2e')
    expect(scripts['test:e2e']).toContain('test:e2e:electron')
    expect(scripts['test:e2e']).toContain('test:e2e:web')
    expect(scripts.release).toBe('run-s release:version release:check')
    expect(Object.values(scripts).join('\n')).not.toContain('vsce publish')
    for (const flag of ['--no-commit', '--no-tag', '--no-push']) {
      expect(scripts['release:version']).toContain(flag)
    }
    expect(scripts['release:version']).toContain('pnpm release:build')
  })

  it('validates the tagged version and retains the installed VSIX', async () => {
    const workflow = parse(
      await readFile('.github/workflows/release.yml', 'utf8'),
    )
    expect(workflow.on).toStrictEqual({ push: { tags: ['v*'] } })
    expect(workflow.permissions).toStrictEqual({ contents: 'read' })
    const { validate } = workflow.jobs
    expect(validate.permissions).toBeUndefined()
    const steps = validate.steps as { run?: string }[]
    expect(steps.filter(step => step.run).map(step => step.run)).toStrictEqual([
      expect.stringContaining('test "$GITHUB_REF_NAME" = "v$version"'),
      'pnpm install --frozen-lockfile',
      'pnpm release:verify',
      'xvfb-run -a pnpm release:check',
      'pnpm release:verify',
      'sha256sum dist/release.vsix >> "$GITHUB_STEP_SUMMARY"',
    ])
    expect(steps.at(-1)).toMatchObject({
      uses: expect.stringMatching(/^actions\/upload-artifact@/u),
      with: {
        name: 'release-vsix',
        path: 'dist/release.vsix',
        'if-no-files-found': 'error',
      },
    })
  })

  it('publishes the tested VSIX via OIDC before creating the GitHub release', async () => {
    const source = await readFile('.github/workflows/release.yml', 'utf8')
    const { publish, release } = parse(source).jobs
    expect(source).not.toContain('VSCE_PAT')
    expect(publish.needs).toBe('validate')
    expect(publish.environment).toBe('release')
    expect(publish.permissions).toStrictEqual({
      contents: 'read',
      'id-token': 'write',
    })
    expect(publish.steps.slice(-2)).toMatchObject([
      {
        uses: expect.stringMatching(/^actions\/download-artifact@/u),
        with: { name: 'release-vsix', path: 'dist' },
      },
      {
        run: 'pnpm exec vsce publish --oidc --packagePath dist/release.vsix --skip-duplicate',
      },
    ])
    expect(release.needs).toBe('publish')
    expect(release.permissions).toStrictEqual({ contents: 'write' })
  })

  it('keeps the prepared manifest and generated metadata at the same version', async () => {
    const manifest = JSON.parse(await readFile('package.json', 'utf8')) as {
      version: string
    }
    expect(version).toBe(manifest.version)
  })

  it('runs an exact lockfile-pinned changelogithub dependency', async () => {
    const packageJson = JSON.parse(await readFile('package.json', 'utf8')) as {
      devDependencies: Record<string, string>
    }
    const workflow = await readFile('.github/workflows/release.yml', 'utf8')

    expect(packageJson.devDependencies.changelogithub).toMatch(/^\d/u)
    expect(workflow).toContain('pnpm/action-setup@')
    expect(workflow).toContain('pnpm install --frozen-lockfile')
    expect(workflow).toContain('pnpm exec changelogithub')
    expect(workflow).not.toContain('npx changelogithub')
  })

  it('pins VS Code types and the test extension to the supported minimum', async () => {
    const minimum = '1.116.0'
    const manifest = JSON.parse(await readFile('package.json', 'utf8'))
    const fixture = JSON.parse(
      await readFile('tests/fixtures/native-languages/package.json', 'utf8'),
    )

    expect(manifest.engines.vscode).toBe(`^${minimum}`)
    expect(manifest.devDependencies['@types/vscode']).toBe(minimum)
    expect(fixture.engines.vscode).toBe(manifest.engines.vscode)
  })

  it('covers the declared minimum and stable desktop host on Linux and Windows', async () => {
    const manifest = JSON.parse(await readFile('package.json', 'utf8')) as {
      engines: { vscode: string }
    }
    const workflow = parse(await readFile('.github/workflows/ci.yml', 'utf8'))
    const job = workflow.jobs['desktop-compatibility']
    expect(job.strategy['fail-fast']).toBe(false)
    expect(job.strategy.matrix.os).toStrictEqual([
      'ubuntu-latest',
      'windows-latest',
    ])
    expect(job.strategy.matrix.vscode).toStrictEqual([
      manifest.engines.vscode.replace(/^\^/u, ''),
      'stable',
    ])
    expect(job.env.VSCODE_VERSION).toBe(`\${{ matrix.vscode }}`)
    const runner = await readFile('tests/e2e/run.ts', 'utf8')
    expect(runner).toContain("process.env.VSCODE_VERSION || 'stable'")
  })

  it('keeps public verification read-only and retains reports after failure', async () => {
    const workflow = parse(
      await readFile('.github/workflows/verify-publication.yml', 'utf8'),
    )
    expect(workflow.permissions).toStrictEqual({ contents: 'read' })
    expect(Object.keys(workflow.on)).toStrictEqual(['workflow_dispatch'])
    const steps = workflow.jobs.verify.steps as {
      run?: string
      uses?: string
      if?: string
      with?: Record<string, unknown>
    }[]
    const verify = steps.find(step =>
      step.run?.includes('verify-publication.ts'),
    )
    expect(verify?.run).toContain('--sha256 "$RELEASE_SHA256"')
    const artifact = steps.find(step =>
      step.uses?.startsWith('actions/upload-artifact@'),
    )
    expect(artifact?.if).toBe('always()')
    expect(artifact?.with?.path).toBe('publication-verification.json')
  })
})
