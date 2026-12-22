import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { withoutPackageContext } from './build-dar.mjs'

// `onBuild` is `dpm build`, the only dpm on PATH; a null `mode` leaves dpm off PATH.
const buildWithFakeDpm = ({ onBuild = '', mode = 0o755, env = {} } = {}) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'build-dar-'))
  try {
    fs.mkdirSync(path.join(work, 'daml'))
    fs.writeFileSync(
      path.join(work, 'daml/daml.yaml'),
      'sdk-version: 3.5.2\nname: x\nversion: 0.0.1\n',
    )
    const bin = path.join(work, 'bin')
    fs.mkdirSync(bin)
    if (mode !== null) {
      fs.writeFileSync(path.join(bin, 'dpm'), `#!/bin/sh\n${onBuild}\n`, { mode })
    }

    const run = spawnSync(process.execPath, [path.join(import.meta.dirname, 'build-dar.mjs')], {
      env: {
        ...process.env,
        CANTON_APP_DIR: work,
        PATH: [bin, '/usr/bin', '/bin'].join(path.delimiter),
        ...env,
      },
      encoding: 'utf8',
    })

    return { ...run, appDir: fs.realpathSync(work) }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

describe('dpm environment', () => {
  it('drops every inherited package or project and keeps everything else, the SDK choice too', () => {
    const inherited = {
      DAML_PACKAGE: '/elsewhere',
      DAML_PROJECT: '/elsewhere',
      DPM_ASSEMBLY: '/elsewhere/assembly',
      DPM_LOCKFILE_ENABLED: 'true',
      DPM_MULTI_PACKAGE: '/elsewhere/multi-package.yaml',
      DPM_RESOLUTION_FILE: '/elsewhere/resolution.yaml',
      DPM_SDK_VERSION: '3.5.99',
      HOME: '/home/x',
      PATH: '/bin',
    }
    assert.deepEqual(withoutPackageContext(inherited), {
      DPM_SDK_VERSION: '3.5.99',
      HOME: '/home/x',
      PATH: '/bin',
    })
  })
})

describe('the build', () => {
  it('leaves the SDK to dpm: runs it in daml/ with no DPM_SDK_VERSION of its own', () => {
    const { status, stdout, appDir } = buildWithFakeDpm({
      onBuild: 'echo "$(pwd -P)|$DPM_SDK_VERSION"',
      env: { DPM_SDK_VERSION: undefined },
    })

    assert.equal(status, 0)
    assert.equal(stdout, `${appDir}/daml|\n`)
  })

  it('passes DPM_SDK_VERSION on to dpm', () => {
    const { stdout } = buildWithFakeDpm({
      onBuild: 'echo "$DPM_SDK_VERSION"',
      env: { DPM_SDK_VERSION: '3.6.4' },
    })

    assert.equal(stdout, '3.6.4\n')
  })
})

describe('an app with no model', () => {
  it('stops and names the missing daml/daml.yaml', () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'build-dar-'))
    try {
      const run = spawnSync(process.execPath, [path.join(import.meta.dirname, 'build-dar.mjs')], {
        env: { ...process.env, CANTON_APP_DIR: app },
        encoding: 'utf8',
      })

      assert.equal(run.status, 1)
      assert.equal(
        run.stderr,
        'build-dar: no daml/daml.yaml, so this app has no Daml model to build.\n',
      )
    } finally {
      fs.rmSync(app, { recursive: true, force: true })
    }
  })
})

describe('a failed build', () => {
  it('names the exit code dpm returned', () => {
    const { status, stderr } = buildWithFakeDpm({ onBuild: 'exit 3' })

    assert.equal(status, 1)
    assert.match(stderr, /the build failed with exit code 3/)
  })

  it('names the signal that killed dpm', () => {
    const { stderr } = buildWithFakeDpm({ onBuild: 'kill -9 $$' })

    assert.match(stderr, /killed by SIGKILL/)
  })

  it('says dpm is missing when it is not on PATH', () => {
    const { status, stderr } = buildWithFakeDpm({ mode: null })

    assert.equal(status, 1)
    assert.match(stderr, /dpm not found on PATH/)
  })

  it('says dpm could not run when it cannot start', () => {
    const { stderr } = buildWithFakeDpm({ mode: 0o644 })

    assert.match(stderr, /dpm build could not run: EACCES/)
  })
})
