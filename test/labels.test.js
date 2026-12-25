import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { compatible } from '../dist/match.js'
import { parseArtg, parseLifeExtension } from '../dist/sources.js'

const record = {
  id: 7,
  brandName: 'Example',
  fullName: 'Magnesium',
  upcSku: '123456123456',
  offMarket: 0,
  netContents: [{ quantity: 90, unit: 'Tablet(s)' }],
  entryDate: '2024-01-01',
  ingredientRows: [
    {
      name: 'Magnesium',
      quantity: [
        {
          quantity: 200,
          unit: 'mg',
          servingSizeQuantity: 2,
          servingSizeUnit: 'Tablet(s)',
        },
      ],
      forms: [{ name: 'Magnesium glycinate' }],
    },
  ],
  statements: [{ type: 'Formula re: Contains', notes: 'Description' }],
  otheringredients: { ingredients: [{ name: 'Citric acid' }] },
}
const product = {
  title: 'Example, Magnesium, 90 tablets (100 mg per tablet)',
  quantity: '90 count',
  form: 'Tablet',
  brand: 'Example',
  code: 'ABC-12345',
}

test('reject conflicting amounts, barcodes, names, counts and forms', () => {
  assert.ok(compatible(product, record))
  assert.ok(compatible({ ...product, upc: record.upcSku, code: '' }, record))
  for (const change of [
    { upc: '987654321098' },
    { quantity: '30' },
    { form: 'Capsule' },
    { brand: 'Different' },
    { title: 'Example, Zinc' },
    { title: 'Example, Magnesium, 90 tablets (250 mg per tablet)' },
  ])
    assert.equal(compatible({ ...product, ...change }, record), false)
  assert.equal(
    compatible(
      { ...product, potency: '80 mg' },
      { ...record, fullName: 'Magnesium 150 mg' },
    ),
    false,
  )
})

test('local import, active-only lookup, matching, ambiguity and atomic updates', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'label-index-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', './test/mock.js', 'dist/cli.js', '--json', ...args],
        {
          env: { ...process.env, IHERB_CLI_DIR: dir, IHERB_STATE_DIR: dir },
          encoding: 'utf8',
          stdio: 'pipe',
        },
      ),
    )
  const file = join(dir, 'archive.json')
  const sync = (rows) => {
    writeFileSync(file, JSON.stringify(rows))
    return run('database', 'sync', '--offline', '--file', file)[0]
  }
  assert.equal(run('database', 'status')[0].ready, false)
  assert.equal(sync([record, { ...record, id: 8, offMarket: 1 }]).active, 1)
  for (const q of ['citric acid', 'magnesium glycinate', record.upcSku]) {
    const results = run('ingredients', q, '--offline')
    assert.deepEqual(
      results.map((r) => r.labelId),
      [7],
    )
  }
  assert.equal(existsSync(join(dir, 'calls')), false)
  assert.throws(() => sync([record, {}]))
  assert.equal(run('database', 'status')[0].labels, 2)
  const search = run('search', 'example')[0]
  assert.equal(search.products[2].labelMatch.confidence, 'probable')
  const details = run('details', '789', '--offline')[0]
  assert.equal(details.label.description, 'Description')
  assert.equal(
    run('ingredients', '789', '--offline')[0].label.ingredients,
    'Citric acid',
  )
  assert.equal(run('label', '789', '--dsld', '--offline')[0].upc, record.upcSku)
  const compare = run('compare', '789', '790', '--offline')
  assert.deepEqual(
    compare.map((x) => x.label?.upc ?? null),
    [record.upcSku, null],
  )
  sync([record, { ...record, id: 9, upcSku: '987654123456' }])
  assert.equal(run('details', '789', '--offline')[0].label, null)
  assert.equal(
    readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').length,
    1,
  )
})

test('ARTG checks status, ID and formulation boundaries', () => {
  const text =
    'Summary for ARTG Entry: 123 Example\nStatus Active\nActive Ingredients\nZinc 5 mg\nOther Ingredients (Excipients)\nWater\n© Commonwealth'
  assert.deepEqual(parseArtg(text, '123').facts, [['Zinc 5 mg']])
  assert.equal(parseArtg(text, '123').ingredients, 'Water')
  assert.throws(() => parseArtg(text, '456'))
  assert.throws(() => parseArtg(text.replace('Active\n', 'Cancelled\n'), '123'))
  assert.throws(() => parseArtg(text + '\nActive Ingredients\nB', '123'))
})

test('Life Extension requires a matching item number and ingredient table', () => {
  const html =
    '<script>upc: "123456123456"</script><meta name="description" content="Description"><table class="wwwProdLDTableIngredients"><tr><td>Magnesium</td><td>100 mg</td></tr><tr><td>Other ingredients: Water</td></tr></table>'
  assert.equal(parseLifeExtension(html, product, 'url').ingredients, 'Water')
  assert.throws(() =>
    parseLifeExtension(html, { ...product, code: 'LEX-00000' }, 'url'),
  )
})
