import { constants } from 'node:fs'
import { open, realpath, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Report } from 'e2e'
import { digest } from './upload.ts'

type Artifact = Report['run']['results'][number]['attempts'][number]['artifacts'][number]

export function relativeFile(path: string) {
  return !/^[A-Za-z]:|[\\\x00-\x1f\x7f]/.test(path) && path.split('/').every(part => part && part !== '..' && part !== '.')
}

export async function evidenceFile(path: string, maxBytes = 4_000_000) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes) return
    const bytes = await file.readFile()
    if (bytes.length === info.size) return bytes
  } finally {
    await file.close()
  }
}

export async function png(path: string) {
  const bytes = await evidenceFile(path)
  if (bytes && bytes.length >= 45 && bytes.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452') return bytes
}

export function bundleImages(dir: string) {
  const retained = new Set<string>()
  const checked = new Map<string, { hash: string; size: number }>()

  async function retain(bytes: Buffer, hash: string) {
    if (retained.has(hash)) return
    const path = join(dir, `${hash}.png`)
    await writeFile(path, bytes, { mode: 0o600, flag: 'wx' }).catch(async error => {
      if (error.code !== 'EEXIST' || !(await png(path))?.equals(bytes)) throw error
    })
    retained.add(hash)
  }

  async function picture(base: string, path: string, artifact?: Artifact) {
    if (!relativeFile(path)) return
    const file = resolve(base, path)
    let entry = checked.get(file)
    let bytes
    if (!entry) {
      if (await realpath(file) !== file) return
      bytes = await png(file)
      if (!bytes) return
      entry = { hash: digest(bytes), size: bytes.length }
    }
    // A second path claiming a known digest must still match its own bytes.
    if ((artifact?.size !== undefined && artifact.size !== entry.size) ||
        (artifact?.sha256 !== undefined && artifact.sha256 !== entry.hash)) return
    if (bytes) {
      await retain(bytes, entry.hash)
      checked.set(file, entry)
    }
    return entry.hash
  }

  async function screenshot(base: string, artifact?: Artifact) {
    if (!artifact) return
    if (artifact.path && (artifact.redaction === undefined || artifact.redaction === 'complete') &&
        (artifact.mediaType === undefined || artifact.mediaType === 'image/png')) {
      const hash = await picture(base, artifact.path, artifact).catch(() => undefined)
      if (hash) return hash
    }
    console.warn('e2e-flow: screenshot unavailable or failed integrity checks')
  }

  return { retain, screenshot, reference: (base: string, path: string) => picture(base, path).catch(() => undefined) }
}
