import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { sourcesHash } from './generate-bindings.mjs'

const checkBindings = ({ generated = true, editedSince = false } = {}) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'check-bindings-'))
  try {
    const damlDir = path.join(work, 'daml')
    fs.mkdirSync(damlDir)
    fs.writeFileSync(path.join(damlDir, 'daml.yaml'), 'name: x\n')
    fs.writeFileSync(path.join(damlDir, 'Main.daml'), 'module Main where\n')

    if (generated) {
      fs.mkdirSync(path.join(work, 'daml.js'))
      fs.writeFileSync(path.join(work, 'daml.js/.sources-hash'), `${sourcesHash(work)}\n`)
    }

    if (editedSince) {
      fs.appendFileSync(path.join(damlDir, 'Main.daml'), '-- edited\n')
    }

    // an empty PATH, so a run that reached for dpm would fail
    return spawnSync(process.execPath, [path.join(import.meta.dirname, 'check-bindings.mjs')], {
      env: { ...process.env, CANTON_APP_DIR: work, PATH: '' },
      encoding: 'utf8',
    })
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

describe('checking the bindings', () => {
  it('passes, with no dpm, while the Daml sources are the ones the bindings came from', () => {
    const { status, stderr } = checkBindings()

    assert.equal(stderr, '')
    assert.equal(status, 0)
  })

  it('fails, naming generate-bindings, once a Daml source changed', () => {
    const { status, stderr } = checkBindings({ editedSince: true })

    assert.equal(status, 1)
    assert.match(
      stderr,
      /the Daml sources or a DAR in daml\/dars\/ changed after the bindings were generated\. Run generate-bindings\./,
    )
  })

  it('fails when there are no bindings', () => {
    const { status, stderr } = checkBindings({ generated: false })

    assert.equal(status, 1)
    assert.match(stderr, /no bindings in daml\.js\//)
  })
})
