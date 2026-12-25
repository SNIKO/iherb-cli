// Opt-in smoke test. Use the normal cache and cooldown, never a fresh identity.
import assert from 'node:assert/strict'
import { Cache } from '../dist/cache.js'
import { catalog, label } from '../dist/catalog.js'
import { usLabel } from '../dist/dsld.js'

const cache = new Cache()
const originalFetch = globalThis.fetch
const requests = []
globalThis.fetch = async (url, options) => {
  const start = Date.now()
  requests.push(start)
  const response = await originalFetch(url, options)
  console.log(
    new Date(start).toISOString(),
    response.status,
    url,
    response.redirected ? 'redirected to ' + response.url : '',
  )
  return response
}

try {
  const dsld = process.argv.includes('--dsld')
  const query = dsld ? 'NOW magnesium glycinate 180' : 'magnesium glycinate'
  const search = () => catalog(cache, query, 'relevance', 1, false)
  const results = await search()
  const item = results.products.find(
    (p) =>
      /magnesium/i.test(p.title) &&
      /glycinate/i.test(p.title) &&
      (!dsld || p.id === '88819'),
  )
  assert.ok(item, 'No relevant product on first page')
  console.log(
    results.products.length,
    'products on page,',
    results.total,
    'total',
  )
  console.log(item.id, item.title, item.price, item.currency)
  assert.ok(item.price, 'Missing price')
  const count = requests.length
  const details = () => catalog(cache, item.id, 'relevance', 1, false, true)
  assert.equal((await details()).products[0]?.id, item.id)
  assert.equal(requests.length, count, 'Details made another request')
  const readLabel = () => (dsld ? usLabel : label)(cache, item.id, false)
  const info = await readLabel()
  const loaded = requests.length
  for (const field of ['description', 'ingredients']) {
    assert.ok(info[field]?.trim(), 'Missing ' + field)
    console.log(field, info[field].length, 'characters')
  }
  assert.ok(
    info.facts.some((row) => /magnesium/i.test(row.join(' '))),
    'Missing magnesium facts',
  )
  console.log(info.facts.length, 'facts rows')
  assert.deepEqual(await search(), results)
  assert.equal((await details()).products[0]?.id, item.id)
  assert.deepEqual(await readLabel(), info)
  assert.equal(requests.length, loaded, 'Repeat lookups made another request')
  console.log(loaded, 'fetch calls, zero on repeat')
} finally {
  globalThis.fetch = originalFetch
  cache.db.close()
}
