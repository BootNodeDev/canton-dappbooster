import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { darName, sourcesHash } from './generate-bindings.mjs'

const SOURCES = {
  'daml.yaml': 'sdk-version: 3.5.2\nname: x\nversion: 0.0.1\n',
  'Main.daml': 'module Main where\n',
  'Sub/Other.daml': 'module Sub.Other where\n',
}

const writeAll = (dir, files) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), content)
  }
}

const hashOf = (files) => {
  const damlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-hash-'))
  try {
    writeAll(damlDir, files)

    return sourcesHash(damlDir)
  } finally {
    fs.rmSync(damlDir, { recursive: true, force: true })
  }
}

// Its build writes the DAR, then runs `onBuild`. Its codegen-js needs that DAR and writes where it
// ran, its DPM_SDK_VERSION and the DAR it got, then runs `onCodegen`.
const fakeDpm = ({ onBuild, onCodegen }) => `#!/bin/sh
case "$1" in
  build)
    mkdir -p "$DAML_PACKAGE/.daml/dist"
    touch "$DAML_PACKAGE/.daml/dist/x-0.0.1.dar"
    ${onBuild}
    ;;
  codegen-js)
    [ -f "$2" ] || exit 9
    mkdir -p "$4/x-0.0.1"
    echo "$(pwd -P)|$DPM_SDK_VERSION|$2" > "$4/x-0.0.1/run"
    ${onCodegen}
    ;;
esac
`

// No Splice DAR is on disk and git fails, so a daml.yaml that lists one stops at the fetch.
const generateWithFakeDpm = ({
  damlYaml = SOURCES['daml.yaml'],
  env = {},
  onBuild = '',
  onCodegen = '',
} = {}) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-bindings-'))
  try {
    const damlDir = path.join(work, 'daml')
    const dar = path.join(damlDir, '.daml/dist/x-0.0.1.dar')
    writeAll(damlDir, { ...SOURCES, 'daml.yaml': damlYaml })
    writeAll(work, { 'daml.js/stale-0.0.0/package.json': '{}' })
    const bin = path.join(work, 'bin')
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, 'dpm'), fakeDpm({ onBuild, onCodegen }), { mode: 0o755 })
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const { status, stderr } = spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, 'generate-bindings.mjs')],
      {
        env: {
          ...process.env,
          CANTON_APP_DIR: work,
          PATH: [bin, '/usr/bin', '/bin'].join(path.delimiter),
          SPLICE_TAG: '0.0.0',
          DPM_SDK_VERSION: undefined,
          ...env,
        },
        encoding: 'utf8',
      },
    )
    const read = (file) =>
      fs.existsSync(path.join(work, file))
        ? fs.readFileSync(path.join(work, file), 'utf8').trim()
        : undefined
    const [cwd, sdk, dars] = read('daml.js/x-0.0.1/run')?.split('|') ?? []

    return {
      status,
      stderr,
      appDir: fs.realpathSync(work),
      dar,
      built: fs.existsSync(dar),
      stamp: read('daml.js/.sources-hash'),
      codegen: { cwd, sdk, dars },
      stale: fs.existsSync(path.join(work, 'daml.js/stale-0.0.0')),
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

describe('Daml sources hash', () => {
  it('moves with a Daml source in any folder, and with daml.yaml', () => {
    assert.notEqual(
      hashOf({ ...SOURCES, 'Sub/Other.daml': 'module Sub.Changed where\n' }),
      hashOf(SOURCES),
    )
    assert.notEqual(
      hashOf({ ...SOURCES, 'daml.yaml': 'sdk-version: 3.5.2\nname: x\nversion: 0.0.2\n' }),
      hashOf(SOURCES),
    )
  })

  it('ignores the sources dpm build unpacks into .daml/ and every file that is not a source', () => {
    assert.equal(
      hashOf({
        ...SOURCES,
        '.daml/package-database/Prelude.daml': 'module Prelude where\n',
        'README.md': '# x\n',
      }),
      hashOf(SOURCES),
    )
  })
})

describe('DAR name', () => {
  it('is the name and version daml.yaml declares, quoted or not', () => {
    assert.equal(darName('name: x\nversion: 0.0.1\n'), 'x-0.0.1.dar')
    assert.equal(darName('name: "x"\nversion: \'0.0.1\' # tested\n'), 'x-0.0.1.dar')
  })
})

describe('generating', () => {
  it('builds, then runs dpm codegen-js in daml/ on the DAR daml.yaml names, so dpm picks the SDK', () => {
    const { status, codegen, appDir, dar } = generateWithFakeDpm()

    assert.equal(status, 0)
    assert.deepEqual(codegen, { cwd: `${appDir}/daml`, sdk: '', dars: dar })
  })

  it('passes DPM_SDK_VERSION on to dpm', () => {
    const { codegen } = generateWithFakeDpm({ env: { DPM_SDK_VERSION: '3.9.1' } })

    assert.equal(codegen.sdk, '3.9.1')
  })

  it('leaves no package from an earlier run', () => {
    const { stale } = generateWithFakeDpm()

    assert.equal(stale, false)
  })

  it('records the hash the Daml sources had before the build', () => {
    const { stamp } = generateWithFakeDpm({
      onBuild: 'echo "-- edited" >> "$DAML_PACKAGE/Main.daml"',
    })

    assert.equal(stamp, hashOf(SOURCES))
  })

  it('stops before the build when the Splice DARs cannot be fetched', () => {
    const { status, built } = generateWithFakeDpm({
      damlYaml: `${SOURCES['daml.yaml']}data-dependencies:\n  - deps/splice-amulet.dar\n`,
    })

    assert.equal(status, 1)
    assert.equal(built, false)
  })

  it('stops with the bindings untouched when the build fails', () => {
    const { status, stale } = generateWithFakeDpm({ onBuild: 'exit 3' })

    assert.equal(status, 1)
    assert.equal(stale, true)
  })

  it('stops with the bindings untouched when dpm codegen-js fails', () => {
    const { status, stderr, stamp, stale, codegen } = generateWithFakeDpm({
      onCodegen: 'exit 3',
    })

    assert.equal(status, 1)
    assert.match(stderr, /dpm codegen-js failed/)
    assert.equal(stamp, undefined)
    assert.equal(stale, true)
    assert.equal(codegen.dars, undefined)
  })
})
