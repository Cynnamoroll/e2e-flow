import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Report } from 'e2e'
import { record, type ReporterOptions } from './reporter.ts'

export async function parseReport(text: string): Promise<Report> {
  let report: unknown
  try { report = JSON.parse(text) }
  catch { throw new Error('Invalid report JSON') }
  const schema = new URL('../schema/report-v1.schema.json', import.meta.resolve('e2e'))
  const { default: Ajv2020 } = await import('ajv/dist/2020.js')
  const { default: addFormats } = await import('ajv-formats')
  const validate = addFormats(new Ajv2020({ strict: false })).compile<Report>(JSON.parse(await readFile(schema, 'utf8')))
  if (!validate(report) || report.run.runner.name !== 'e2e' || report.run.runner.version !== '0.26.1' ||
      !report.run.finishedAt || report.run.results.some(result => result.selected === undefined)) {
    throw new Error('Expected an e2e 0.26.1 report-1 document')
  }
  return report
}

export async function importReport(path: string, options: Omit<ReporterOptions, 'sync'>) {
  const file = resolve(path)
  const report = await parseReport(await readFile(file, 'utf8'))
  // A checked-out project snapshot may no longer be the one used by the saved test.
  return record(report, join(dirname(file), 'results'), options, process.cwd(), true)
}
