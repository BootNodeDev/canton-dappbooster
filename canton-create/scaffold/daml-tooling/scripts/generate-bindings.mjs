#!/usr/bin/env node
//
// builds daml/, then generates its TypeScript bindings into daml.js/
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { withoutPackageContext } from './build-dar.mjs'

// CANTON_APP_DIR points the script at another app
const APP_DIR = path.resolve(process.env.CANTON_APP_DIR ?? path.join(import.meta.dirname, '..'))
const DAML_DIR = path.join(APP_DIR, 'daml')
const BINDINGS_DIR = path.join(APP_DIR, 'daml.js')
export const STAMP = path.join(BINDINGS_DIR, '.sources-hash')

const sources = (damlDir) =>
  fs
    .readdirSync(damlDir, { recursive: true })
    // .daml/ is dpm's build output
    .filter((file) => file.split(path.sep)[0] !== '.daml')
    .filter((file) => file === 'daml.yaml' || file.endsWith('.daml'))
    .sort()

export const sourcesHash = (damlDir = DAML_DIR) =>
  crypto.hash(
    'sha256',
    sources(damlDir)
      .map(
        (file) => `${crypto.hash('sha256', fs.readFileSync(path.join(damlDir, file)))} ${file}\n`,
      )
      .join(''),
  )

export const darName = (damlYaml) => {
  const field = (name) => damlYaml.match(new RegExp(`^${name}:\\s*["']?([^\\s"'#]+)`, 'm'))?.[1]

  return `${field('name')}-${field('version')}.dar`
}

const main = () => {
  // before the build, so an edit during it counts as a change
  const hash = sourcesHash()

  const built = ['fetch-daml-deps.mjs', 'build-dar.mjs'].every(
    (script) =>
      spawnSync(process.execPath, [path.join(import.meta.dirname, script)], { stdio: 'inherit' })
        .status === 0,
  )

  if (!built) {
    // No message here: the script that failed printed its own
    process.exit(1)
  }

  const dar = path.join(
    DAML_DIR,
    '.daml/dist',
    darName(fs.readFileSync(path.join(DAML_DIR, 'daml.yaml'), 'utf8')),
  )

  // A fresh folder, so a failed run leaves daml.js/ as it was and a good one leaves no old package
  const generated = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-bindings-'))

  // From daml/, dpm picks the SDK daml.yaml pins, as for the build
  const codegen = spawnSync('dpm', ['codegen-js', dar, '-o', generated], {
    cwd: DAML_DIR,
    stdio: 'inherit',
    env: withoutPackageContext(process.env),
  })

  if (codegen.status !== 0) {
    fs.rmSync(generated, { recursive: true, force: true })

    console.error('generate-bindings: dpm codegen-js failed.')
    process.exit(1)
  }

  fs.rmSync(BINDINGS_DIR, { recursive: true, force: true })
  fs.cpSync(generated, BINDINGS_DIR, { recursive: true })
  fs.rmSync(generated, { recursive: true, force: true })
  fs.writeFileSync(STAMP, `${hash}\n`)
}

// Prevents running on import.
if (fs.realpathSync(process.argv[1]) === import.meta.filename) {
  main()
}
