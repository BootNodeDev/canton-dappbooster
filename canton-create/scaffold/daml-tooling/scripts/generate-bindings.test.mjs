import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { withoutPackageContext } from './build-dar.mjs'
import { darName, sourcesHash } from './generate-bindings.mjs'

const SOURCES = {
  'daml/daml.yaml': 'sdk-version: 3.5.2\nname: x\nversion: 0.0.1\n',
  'daml/Main.daml': 'module Main where\n',
  'daml/Sub/Other.daml': 'module Sub.Other where\n',
}

const PREBUILT = {
  'daml/dars/a.dar': 'a',
  'daml/dars/b.dar': 'b',
}

const writeAll = (dir, files) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), content)
  }
}

const hashOf = (files) => {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-hash-'))
  try {
    writeAll(appDir, files)

    return sourcesHash(appDir)
  } finally {
    fs.rmSync(appDir, { recursive: true, force: true })
  }
}

// Its build writes the DAR, then runs `onBuild`. Its codegen-js needs every DAR it got and writes
// where it ran, its DPM_SDK_VERSION and those DARs, then runs `onCodegen`.
const fakeDpm = ({ onBuild, onCodegen }) => `#!/bin/sh
case "$1" in
  build)
    mkdir -p "$DAML_PACKAGE/.daml/dist"
    touch "$DAML_PACKAGE/.daml/dist/x-0.0.1.dar"
    ${onBuild}
    ;;
  codegen-js)
    shift
    dars=""
    while [ "$1" != "-o" ]; do
      [ -f "$1" ] || exit 9
      dars="\${dars:+$dars }$1"
      shift
    done
    mkdir -p "$2/x-0.0.1"
    echo "$(pwd -P)|$DPM_SDK_VERSION|$dars" > "$2/x-0.0.1/run"
    ${onCodegen}
    ;;
esac
`

// No Splice DAR is on disk and git fails, so a daml.yaml that lists one stops at the fetch.
const generateWithFakeDpm = ({
  files = SOURCES,
  env = {},
  onBuild = '',
  onCodegen = '',
  dpm = true,
} = {}) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-bindings-'))
  try {
    const dar = path.join(work, 'daml/.daml/dist/x-0.0.1.dar')
    writeAll(work, { ...files, 'daml.js/stale-0.0.0/package.json': '{}' })
    const bin = path.join(work, 'bin')
    fs.mkdirSync(bin)
    if (dpm) {
      fs.writeFileSync(path.join(bin, 'dpm'), fakeDpm({ onBuild, onCodegen }), { mode: 0o755 })
    }
    fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const { status, stderr } = spawnSync(
      process.execPath,
      [path.join(import.meta.dirname, 'generate-bindings.mjs')],
      {
        env: {
          ...withoutPackageContext(process.env),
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
      prebuilt: Object.keys(PREBUILT).map((file) => path.join(work, file)),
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
      hashOf({ ...SOURCES, 'daml/Sub/Other.daml': 'module Sub.Changed where\n' }),
      hashOf(SOURCES),
    )
    assert.notEqual(
      hashOf({ ...SOURCES, 'daml/daml.yaml': 'sdk-version: 3.5.2\nname: x\nversion: 0.0.2\n' }),
      hashOf(SOURCES),
    )
  })

  it('moves with a DAR in daml/dars/, with or without a daml.yaml', () => {
    assert.notEqual(hashOf({ ...SOURCES, ...PREBUILT }), hashOf(SOURCES))
    assert.notEqual(hashOf({ ...PREBUILT, 'daml/dars/b.dar': 'changed' }), hashOf(PREBUILT))
  })

  it('ignores the sources dpm build unpacks into .daml/ and every file that is not a source', () => {
    assert.equal(
      hashOf({
        ...SOURCES,
        'daml/.daml/package-database/Prelude.daml': 'module Prelude where\n',
        'daml/README.md': '# x\n',
        'daml/dars/README.md': '# x\n',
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

  it('adds every DAR in daml/dars/ after the one daml/ builds', () => {
    const { codegen, dar, prebuilt } = generateWithFakeDpm({ files: { ...SOURCES, ...PREBUILT } })

    assert.equal(codegen.dars, [dar, ...prebuilt].join(' '))
  })

  it('passes DPM_SDK_VERSION on to dpm', () => {
    const { codegen } = generateWithFakeDpm({ env: { DPM_SDK_VERSION: '3.9.1' } })

    assert.equal(codegen.sdk, '3.9.1')
  })

  it('with no daml.yaml, builds nothing and runs dpm codegen-js in the app on daml/dars/', () => {
    const { status, codegen, appDir, built, prebuilt } = generateWithFakeDpm({ files: PREBUILT })

    assert.equal(status, 0)
    assert.equal(built, false)
    assert.deepEqual(codegen, { cwd: appDir, sdk: '', dars: prebuilt.join(' ') })
  })

  it('says dpm is missing when it is not on PATH, with the bindings untouched', () => {
    const { status, stderr, stale } = generateWithFakeDpm({ files: PREBUILT, dpm: false })

    assert.equal(status, 1)
    assert.match(stderr, /dpm not found on PATH/)
    assert.equal(stale, true)
  })

  it('stops with the bindings untouched when there is no daml.yaml and no DAR in daml/dars/', () => {
    const { status, stderr, stale } = generateWithFakeDpm({ files: {} })

    assert.equal(status, 1)
    assert.match(stderr, /no daml\/daml\.yaml and no DAR in daml\/dars\/ to generate from/)
    assert.equal(stale, true)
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
      files: {
        ...SOURCES,
        'daml/daml.yaml': `${SOURCES['daml/daml.yaml']}data-dependencies:\n  - deps/splice-amulet.dar\n`,
      },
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
