#!/usr/bin/env node
//
// fails when the Daml sources changed after the bindings were generated, or when there are none
import fs from 'node:fs'
import { STAMP, sourcesHash } from './generate-bindings.mjs'

const fail = (message) => {
  console.error(`check-bindings: ${message} Run generate-bindings.`)
  process.exit(1)
}

if (!fs.existsSync(STAMP)) {
  fail('no bindings in daml.js/.')
}

if (fs.readFileSync(STAMP, 'utf8').trim() !== sourcesHash()) {
  fail('the Daml sources changed after the bindings were generated.')
}
