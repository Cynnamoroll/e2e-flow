#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { retry } from './retry.ts'
import { importReport } from './import.ts'

const usage = `Usage:
  e2e-flow retry RUN_ID
  e2e-flow import REPORT.json --project PROJECT [--browser chromium] [--viewport 900x600] [--observations] [--sync]`

async function main() {
  const [, , command, ...args] = process.argv
  if (command === '--help' || command === '-h') {
    console.log(usage)
    return 0
  }
  if (command === 'retry' && args.length === 1) return retry(args[0])
  if (command !== 'import') throw new Error(usage)
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      project: { type: 'string' }, browser: { type: 'string' }, viewport: { type: 'string' },
      observations: { type: 'boolean' }, sync: { type: 'boolean' },
    },
  })
  if (!values.project || positionals.length !== 1) throw new Error(usage)
  const size = values.viewport?.match(/^([1-9]\d{0,5})x([1-9]\d{0,5})$/)
  if (values.viewport !== undefined && !size) throw new Error(usage)
  const { run, dir } = await importReport(positionals[0], {
    project: values.project, browser: values.browser, observations: values.observations,
    viewport: size ? { width: Number(size[1]), height: Number(size[2]) } : undefined,
  })
  console.log(`Saved ${dir} (${run.status})`)
  return values.sync ? retry(run.id) : 0
}

try {
  process.exitCode = await main()
} catch {
  console.error('Check the arguments, saved e2e 0.26.1 report and available evidence.\n' + usage)
  process.exitCode = 1
}
