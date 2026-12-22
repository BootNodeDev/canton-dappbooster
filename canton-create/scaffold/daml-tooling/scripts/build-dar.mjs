#!/usr/bin/env node
//
// Builds daml/ with dpm, on the Daml SDK dpm picks for it.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// CANTON_APP_DIR points the script at another app, which is how the monorepo runs it on its example.
const APP_DIR = path.resolve(process.env.CANTON_APP_DIR ?? path.join(import.meta.dirname, '..'))
const DAML_DIR = path.join(APP_DIR, 'daml')
export const DPM_INSTALL_DOCS = 'https://docs.canton.network/sdks-tools/cli-tools/dpm#installation'

// dpm takes a package or a project from these, so an inherited one points it somewhere else.
const PACKAGE_CONTEXT = [
  'DAML_PACKAGE',
  'DAML_PROJECT',
  'DPM_ASSEMBLY',
  'DPM_LOCKFILE_ENABLED',
  'DPM_MULTI_PACKAGE',
  'DPM_RESOLUTION_FILE',
]

export const withoutPackageContext = (env) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !PACKAGE_CONTEXT.includes(name)))

const PREFIX = 'build-dar: '

// Bold red on a terminal only, like dev-stack.sh's `[x]`, so piped output stays plain.
const errorPrefix = () =>
  process.stderr.isTTY ? `\u001b[1;31m${PREFIX.trimEnd()}\u001b[0m ` : PREFIX

const fail = (...lines) => {
  console.error(errorPrefix() + lines.join(`\n${' '.repeat(PREFIX.length)}`))
  process.exit(1)
}

const main = () => {
  if (!fs.existsSync(path.join(DAML_DIR, 'daml.yaml'))) {
    fail('no daml/daml.yaml, so this app has no Daml model to build.')
  }

  const build = spawnSync('dpm', ['build'], {
    cwd: DAML_DIR,
    stdio: 'inherit',
    env: { ...withoutPackageContext(process.env), DAML_PACKAGE: DAML_DIR, LANG: 'C.UTF-8' },
  })

  if (build.status === 0) {
    return
  }

  if (build.error?.code === 'ENOENT') {
    fail(
      'dpm not found on PATH.',
      `Install it and add ~/.dpm/bin to your PATH: ${DPM_INSTALL_DOCS}`,
    )
  }

  if (build.error !== undefined) {
    fail(`dpm build could not run: ${build.error.code}.`, `Reinstall it: ${DPM_INSTALL_DOCS}`)
  }

  if (build.signal !== null) {
    fail(`the build was killed by ${build.signal}.`)
  }

  fail(`the build failed with exit code ${build.status}.`)
}

// argv[1] keeps a symlink that import.meta.filename resolves, so compare real paths.
if (fs.realpathSync(process.argv[1]) === import.meta.filename) {
  main()
}
