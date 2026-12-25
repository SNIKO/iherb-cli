import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'
import { openPromise } from 'yauzl'
import { dir } from './cache.ts'
import type { RecordData } from './record.ts'

const url =
  'https://api.ods.od.nih.gov/dsld/s3/data/DSLD-full-database-JSON.zip'
const file = join(dir, 'labels.sqlite')
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
export const brandKey = (s: string) => norm(s).replace(/foods$/, '')
export const barcode = (s: string) =>
  s?.replace(/[\s-]/g, '').replace(/^0(?=\d{12}$)/, '') ?? ''
export const decode = (value: unknown): RecordData =>
  JSON.parse(inflateRawSync(value as Uint8Array).toString())
export function openLabels() {
  return existsSync(file) ? new DatabaseSync(file, { readOnly: true }) : null
}
export function status() {
  const db = openLabels()
  if (!db) return { ready: false, labels: 0, active: 0, etag: null }
  try {
    return { ready: true, ...db.prepare('SELECT * FROM meta').get() }
  } finally {
    db.close()
  }
}

async function* records(path: string) {
  if (path.toLowerCase().endsWith('.json')) {
    const data = JSON.parse(readFileSync(path, 'utf8'))
    for (const d of Array.isArray(data) ? data : [data])
      yield Buffer.from(JSON.stringify(d))
    return
  }
  const zip = await openPromise(path)
  try {
    for await (const e of zip.eachEntry()) {
      if (!e.fileName.endsWith('.json')) continue
      if (e.uncompressedSize > 8 * 1024 * 1024)
        throw new Error('Oversized label ' + e.fileName)
      const raw = await buffer(await zip.openReadStreamPromise(e))
      if (crc32(raw) !== e.crc32) throw new Error('Corrupt label ' + e.fileName)
      yield raw
    }
  } finally {
    zip.close()
  }
}

export async function build(
  path: string,
  etag: string | null = null,
  modified: string | null = null,
) {
  mkdirSync(dir, { recursive: true })
  const staging = file + '.' + process.pid + '.tmp'
  try {
    const db = new DatabaseSync(staging)
    try {
      db.exec(
        'PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-65536; BEGIN;' +
          'CREATE TABLE labels(id INTEGER PRIMARY KEY,brand TEXT,name TEXT,upc TEXT,active INTEGER,updated TEXT,data BLOB);' +
          "CREATE VIRTUAL TABLE ingredients USING fts5(terms,content='');" +
          'CREATE TABLE meta(labels INTEGER,active INTEGER,synced TEXT,etag TEXT,modified TEXT)',
      )
      const insert = db.prepare('INSERT INTO labels VALUES(?,?,?,?,?,?,?)')
      const index = db.prepare(
        'INSERT INTO ingredients(rowid,terms) VALUES(?,?)',
      )
      let total = 0,
        active = 0
      for await (const raw of records(path)) {
        const d: RecordData = JSON.parse(raw.toString())
        if (
          !Number.isSafeInteger(d.id) ||
          typeof d.fullName !== 'string' ||
          !('ingredientRows' in d)
        )
          throw new Error('Invalid NIH label ' + d.id)
        const current = Number(!Number(d.offMarket))
        const upc = barcode(d.upcSku)
        insert.run(
          d.id,
          brandKey(d.brandName ?? ''),
          norm(d.fullName),
          /^\d{12,14}$/.test(upc) ? upc : '',
          current,
          d.entryDate ?? '',
          deflateRawSync(raw, { level: 1 }),
        )
        if (current) {
          const terms: string[] = []
          const collect = (rows: RecordData['ingredientRows']) => {
            for (const r of rows) {
              terms.push(r.name, ...(r.forms ?? []).map((f) => f.name))
              collect(r.nestedRows ?? [])
            }
          }
          collect(d.ingredientRows ?? [])
          terms.push(
            d.otheringredients?.text ?? '',
            ...(d.otheringredients?.ingredients ?? []).map((i) => i.name),
          )
          index.run(d.id, terms.join(' '))
          active++
        }
        if (++total % 25000 === 0) console.error('Indexed', total, 'labels')
      }
      if (!total) throw new Error('No NIH labels in input')
      db.prepare('INSERT INTO meta VALUES(?,?,?,?,?)').run(
        total,
        active,
        new Date().toISOString(),
        etag,
        modified,
      )
      db.exec(
        'CREATE INDEX by_product ON labels(brand,name) WHERE active=1; CREATE INDEX by_upc ON labels(upc) WHERE active=1; COMMIT',
      )
    } finally {
      db.close()
    }
    // Windows may hold the previous snapshot open during a concurrent lookup.
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(staging, file)
        break
      } catch (error) {
        if (
          attempt >= 120 ||
          !['EPERM', 'EACCES', 'EBUSY'].includes(
            (error as NodeJS.ErrnoException).code ?? '',
          )
        )
          throw error
        await sleep(250)
      }
    }
    return status()
  } finally {
    rmSync(staging, { force: true })
  }
}

export async function sync(path?: string) {
  if (path) return build(path)
  mkdirSync(dir, { recursive: true })
  const previous = status() as { etag?: string }
  const temp = file + '.' + process.pid + '.zip'
  const response = await fetch(url, {
    headers: previous.etag ? { 'If-None-Match': previous.etag } : {},
    signal: AbortSignal.timeout(1800000),
  })
  if (response.status === 304) return previous
  if (!response.ok || !response.body)
    throw new Error('NIH download HTTP ' + response.status)
  const tag = response.headers.get('etag')
  if (tag && tag === previous.etag) {
    await response.body.cancel()
    return previous
  }
  try {
    await pipeline(response.body, createWriteStream(temp))
    return await build(temp, tag, response.headers.get('last-modified'))
  } finally {
    rmSync(temp, { force: true })
  }
}
