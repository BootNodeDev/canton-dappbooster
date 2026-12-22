#!/usr/bin/env node
//
// generates TypeScript bindings into daml.js/ from the DAR daml/ builds and every DAR in daml/dars/
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DPM_INSTALL_DOCS, withoutPackageContext } from './build-dar.mjs'

// CANTON_APP_DIR points the script at another app
export const APP_DIR = path.resolve(
  process.env.CANTON_APP_DIR ?? path.join(import.meta.dirname, '..'),
)
const DAML_DIR = path.join(APP_DIR, 'daml')
const BINDINGS_DIR = path.join(APP_DIR, 'daml.js')
export const STAMP = path.join(BINDINGS_DIR, '.sources-hash')

const hasModel = (appDir) => fs.existsSync(path.join(appDir, 'daml/daml.yaml'))

const modelSources = (appDir) =>
  hasModel(appDir)
    ? fs
        .readdirSync(path.join(appDir, 'daml'), { recursive: true })
        // .daml/ is dpm's build output
        .filter((file) => file.split(path.sep)[0] !== '.daml')
        .filter((file) => file === 'daml.yaml' || file.endsWith('.daml'))
        .map((file) => path.join('daml', file))
        .sort()
    : []

const prebuiltDars = (appDir) =>
  fs.existsSync(path.join(appDir, 'daml/dars'))
    ? fs
        .readdirSync(path.join(appDir, 'daml/dars'))
        .filter((file) => file.endsWith('.dar'))
        .map((file) => path.join('daml/dars', file))
        .sort()
    : []

export const sourcesHash = (appDir) =>
  crypto.hash(
    'sha256',
    [...modelSources(appDir), ...prebuiltDars(appDir)]
      .map((file) => `${crypto.hash('sha256', fs.readFileSync(path.join(appDir, file)))} ${file}\n`)
      .join(''),
  )

export const darName = (damlYaml) => {
  const field = (name) => damlYaml.match(new RegExp(`^${name}:\\s*["']?([^\\s"'#]+)`, 'm'))?.[1]

  return `${field('name')}-${field('version')}.dar`
}

const buildModel = () => {
  const built = ['fetch-daml-deps.mjs', 'build-dar.mjs'].every(
    (script) =>
      spawnSync(process.execPath, [path.join(import.meta.dirname, script)], { stdio: 'inherit' })
        .status === 0,
  )

  if (!built) {
    // No message here: the script that failed printed its own
    process.exit(1)
  }

  return path.join(
    DAML_DIR,
    '.daml/dist',
    darName(fs.readFileSync(path.join(DAML_DIR, 'daml.yaml'), 'utf8')),
  )
}

const main = () => {
  const model = hasModel(APP_DIR)
  const prebuilt = prebuiltDars(APP_DIR).map((file) => path.join(APP_DIR, file))

  if (!model && prebuilt.length === 0) {
    console.error('generate-bindings: no daml/daml.yaml and no DAR in daml/dars/ to generate from.')
    process.exit(1)
  }

  // before the build, so an edit during it counts as a change
  const hash = sourcesHash(APP_DIR)

  const dars = model ? [buildModel(), ...prebuilt] : prebuilt

  // A fresh folder, so a failed run leaves daml.js/ as it was and a good one leaves no old package
  const generated = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-bindings-'))

  // From daml/, dpm picks the SDK daml.yaml pins, as for the build
  const codegen = spawnSync('dpm', ['codegen-js', ...dars, '-o', generated], {
    cwd: model ? DAML_DIR : APP_DIR,
    stdio: 'inherit',
    env: withoutPackageContext(process.env),
  })

  if (codegen.status !== 0) {
    fs.rmSync(generated, { recursive: true, force: true })

    const reason =
      codegen.error?.code === 'ENOENT'
        ? `dpm not found on PATH. Install it: ${DPM_INSTALL_DOCS}`
        : 'dpm codegen-js failed.'
    console.error(`generate-bindings: ${reason}`)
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
