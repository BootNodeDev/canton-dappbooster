import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { newest, pick, targets } from './fetch-daml-deps.mjs'

const EXAMPLE_DAML = path.resolve(
  import.meta.dirname,
  '../../../../example-dapps/amulet-vesting/daml',
)

// The names a Splice release actually ships in daml/dars, trimmed to the interesting neighbours:
// two Amulet versions whose ordering a string sort gets wrong, and a longer name that starts with
// one of the targets.
const RELEASE = [
  'splice-amulet-0.1.9.dar',
  'splice-amulet-0.1.21.dar',
  'splice-amulet-name-service-0.1.21.dar',
  'splice-api-token-holding-v1-1.0.0.dar',
  'splice-util-0.1.7.dar',
]

describe('Splice DAR selection', () => {
  it('takes the highest version rather than the highest string', () => {
    assert.equal(newest(RELEASE, 'splice-amulet'), 'splice-amulet-0.1.21.dar')
  })

  it('does not answer for a longer name that starts with the target', () => {
    assert.equal(
      newest(RELEASE, 'splice-amulet-name-service'),
      'splice-amulet-name-service-0.1.21.dar',
    )
    assert.equal(newest(['splice-amulet-name-service-0.1.21.dar'], 'splice-amulet'), undefined)
  })

  it('reports nothing rather than guessing when the release ships no such DAR', () => {
    assert.equal(newest(RELEASE, 'splice-api-token-metadata-v1'), undefined)
  })
})

describe('the version a network runs', () => {
  const packageConfig = { amulet: '0.1.9', amuletNameService: '0.1.21' }

  it('builds a governed DAR at the version the network runs, not the newest', () => {
    assert.equal(pick(RELEASE, 'splice-amulet', packageConfig), 'splice-amulet-0.1.9.dar')
  })

  it('takes the newest of a DAR the package config does not govern', () => {
    assert.equal(
      pick(RELEASE, 'splice-api-token-holding-v1', packageConfig),
      'splice-api-token-holding-v1-1.0.0.dar',
    )
  })

  it('takes the newest when no network answered', () => {
    assert.equal(pick(RELEASE, 'splice-amulet', undefined), 'splice-amulet-0.1.21.dar')
  })

  it('names the version the network runs even when the release does not ship it', () => {
    assert.equal(
      pick(RELEASE, 'splice-amulet', { ...packageConfig, amulet: '0.1.99' }),
      'splice-amulet-0.1.99.dar',
    )
  })
})

describe('daml.yaml data-dependencies', () => {
  // Read from the real daml.yaml, not a fixture: a dependency added there without a matching fetch
  // is exactly the drift this reading exists to prevent, and a fixture would hide it.
  it('names every deps/ DAR the vesting example declares, and nothing else', () => {
    assert.deepEqual(targets(EXAMPLE_DAML), [
      'splice-amulet',
      'splice-api-token-holding-v1',
      'splice-api-token-metadata-v1',
      'splice-api-token-transfer-instruction-v1',
    ])
  })
})

describe('an app with no model', () => {
  it('stops and names the missing daml/daml.yaml', () => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-daml-deps-'))
    try {
      const run = spawnSync(
        process.execPath,
        [path.join(import.meta.dirname, 'fetch-daml-deps.mjs')],
        { env: { ...process.env, CANTON_APP_DIR: app }, encoding: 'utf8' },
      )

      assert.equal(run.status, 1)
      assert.equal(
        run.stderr,
        'fetch-daml-deps: no daml/daml.yaml, so this app has no Daml model to build.\n',
      )
    } finally {
      fs.rmSync(app, { recursive: true, force: true })
    }
  })
})
