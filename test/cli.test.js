import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { retryTime } from '../dist/cache.js'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'iherb-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (...args) =>
    promisify(execFile)(
      process.execPath,
      ['--import', './test/mock.js', 'dist/cli.js', '--json', ...args],
      { env: { ...process.env, IHERB_CLI_DIR: dir, IHERB_STATE_DIR: dir } },
    )
  const calls = () =>
    readFileSync(join(dir, 'calls'), 'utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
  return { dir, run, calls }
}

test('help documents command-specific arguments and options without writing state', async (t) => {
  const { dir, run } = fixture(t)
  const root = await run('--help')
  assert.match(root.stdout, /\bsearch\b/)
  assert.match(root.stdout, /\bdatabase\b/)

  const search = await run('search', '--help')
  assert.match(search.stdout, /<phrase\.\.\.>/)
  assert.match(search.stdout, /--limit/)
  assert.match(search.stdout, /--sort/)
  assert.match(search.stdout, /"rating"/)
  assert.match(search.stdout, /--offline/)
  assert.doesNotMatch(search.stdout, /--file/)

  const database = await run('database', '--help')
  assert.match(database.stdout, /\bsync\b/)
  assert.match(database.stdout, /\bstatus\b/)

  const sync = await run('database', 'sync', '--help')
  assert.match(sync.stdout, /--file <path>/)
  assert.match(sync.stdout, /--json/)
  assert.deepEqual(readdirSync(dir), [])
})

test('parallel searches share a request and populate details beyond display limit', async (t) => {
  const { run, calls } = fixture(t)
  const results = await Promise.all(
    [1, 2].map((n) =>
      run('search', 'Vitamin C', '--limit', String(n), '--sort', 'rating'),
    ),
  )
  assert.deepEqual(
    results.map((r) => JSON.parse(r.stdout)[0].products.length),
    [1, 2],
  )
  const [item] = JSON.parse((await run('details', '456', '456')).stdout)
  assert.equal(item.id, '456')
  assert.equal(item.potency, '10 mg')
  assert.equal(calls().length, 1)
  assert.equal(
    calls()[0].url,
    'https://catalog.app.iherb.com/search/Vitamin%20C',
  )
  assert.equal(JSON.parse(calls()[0].body).sort, 1)
  assert.equal(JSON.parse(calls()[0].headers.Pref).crc, 'AUD')
})

test('429 stops batch, persists Retry-After and blocks next invocation', async (t) => {
  const { run, calls } = fixture(t)
  await assert.rejects(run('search', 'limited', 'other'), /429/)
  await assert.rejects(run('details', '123'), /paused until/)
  const [status] = JSON.parse((await run('status')).stdout)
  assert.ok(Date.parse(status.pausedUntil) - Date.now() > 3590000)
  assert.equal(calls().length, 1)
})

test('MCP pause allows cached labels and prevents network calls', async (t) => {
  const { dir, run, calls } = fixture(t)
  const [label] = JSON.parse((await run('label', '456')).stdout)
  assert.equal(label.description, 'Test supplement Orange flavour')
  assert.equal(label.ingredients, 'Oil & water')
  assert.deepEqual(label.facts, [['Vitamin C', '100 mg']])
  writeFileSync(
    join(dir, 'shared.json'),
    JSON.stringify({ paused_until: Date.now() / 1000 + 300 }),
  )
  await run('label', '456')
  await assert.rejects(run('search', 'new'), /paused until/)
  assert.equal(calls().length, 1)
})

test('challenge pages are never cached', async (t) => {
  const { run, calls } = fixture(t)
  await assert.rejects(run('search', 'challenge'), /blocked/)
  await assert.rejects(run('search', 'challenge', '--offline'), /No cached/)
  assert.equal(calls().length, 1)
})

test('US labels require matching identifiers and reuse cached records during iHerb cooldown', async (t) => {
  const { run, calls, dir } = fixture(t)
  await run('search', 'magnesium')
  writeFileSync(
    join(dir, 'shared.json'),
    JSON.stringify({ paused_until: Date.now() / 1000 + 300 }),
  )
  const result = await run('label', '789', '--dsld')
  const [label] = JSON.parse(result.stdout)
  assert.match(label.source, /NIH DSLD/)
  assert.equal(label.description, 'Example description')
  assert.equal(label.ingredients, 'Citric acid')
  assert.equal(
    (await run('label', '789', '--dsld', '--offline')).stdout,
    result.stdout,
  )
  await assert.rejects(run('label', '790', '--dsld'), /does not match/)
  assert.equal(calls().length, 3)
})

test('product redirects are paced and must preserve the requested ID', async (t) => {
  const { run, calls } = fixture(t)
  const start = Date.now()
  await run('label', '222')
  assert.ok(Date.now() - start >= 5000)
  assert.equal(calls().length, 2)
  assert.equal(calls()[0].redirect, 'manual')
  assert.equal(calls()[1].url, 'https://au.iherb.com/pr/some-product/222')
  await run('label', '222')
  assert.equal(calls().length, 2)
})

test('a redirect to another product is rejected', async (t) => {
  const { run, calls } = fixture(t)
  await assert.rejects(run('label', '333'), /Unexpected iHerb product redirect/)
  assert.equal(calls().length, 1)
})

test('direct lookup requires exact ID and offline misses do not fetch', async (t) => {
  const { run, calls } = fixture(t)
  await assert.rejects(run('details', '123', 'oops'), /numeric/)
  await assert.rejects(run('details', '999', '--offline'), /No cached/)
  await assert.rejects(run('details', '999'), /not found/)
  assert.equal(calls().length, 1)
})

test('cooldowns escalate and respect HTTP dates', () => {
  assert.equal(retryTime(null, 0, 0), 300000)
  assert.equal(retryTime('1', 0, 1), 1800000)
  assert.equal(retryTime(new Date(3600000).toUTCString(), 0, 0), 3600000)
})

test('batch preserves earlier results, spaces calls and reuses cache during cooldown', async (t) => {
  const { run, calls } = fixture(t)
  const start = Date.now()
  await assert.rejects(run('search', 'first', 'limited', 'last'), (error) => {
    assert.equal(JSON.parse(error.stdout)[0].query, 'first')
    return /429/.test(error.stderr)
  })
  assert.ok(Date.now() - start >= 5000)
  await run('details', '123')
  await run('search', 'FIRST')
  assert.equal(calls().length, 2)
})
