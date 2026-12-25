#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { Cache } from './cache.ts'
import { catalog, label, type Product, type Sort, sorts } from './catalog.ts'
import { openLabels, status, sync } from './database.ts'
import { usLabel } from './dsld.ts'
import { lookup, match } from './match.ts'
import { artg, manufacturer } from './sources.ts'

const help = `iherb • Australian catalog (AUD)
  iherb search "magnesium glycinate" "vitamin c" [--limit 8] [--page 1] [--sort relevance]
  iherb details ID [ID ...]
  iherb compare ID ID [ID ...]
  iherb ingredients ID [ID ...]
  iherb ingredients "ingredient name" [--limit 8]
  iherb ingredients UPC
  iherb database sync [--file NIH.zip]
  iherb database status
  iherb artg AUST_NUMBER
  iherb manufacturer ID
  iherb label ID [ID ...] [--dsld]
  iherb status

Quote each multi-word search. Sort by ${Object.keys(sorts).join(', ')}.
--limit 1–24 per search. --offline uses saved data, including expired entries.
--json prints a JSON array. Status is local only. Labels request a separate product page.
--dsld searches NIH US supplement labels. Australian formulations may differ.`

async function main() {
  const {
    values,
    positionals: [command, ...args],
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      json: { type: 'boolean' },
      offline: { type: 'boolean' },
      dsld: { type: 'boolean' },
      file: { type: 'string' },
      sort: { type: 'string' },
      limit: { type: 'string', short: 'l' },
      page: { type: 'string' },
    },
  })
  if (values.help || !command) return console.log(help)
  if (values.dsld && command !== 'label')
    throw new Error('--dsld requires label')
  const limit = Number(values.limit ?? 8)
  const page = Number(values.page ?? 1)
  const sort = values.sort ?? 'relevance'
  const offline = !!values.offline
  if (
    ![
      'search',
      'details',
      'label',
      'status',
      'database',
      'ingredients',
      'compare',
      'manufacturer',
      'artg',
    ].includes(command)
  )
    throw new Error(help)
  if (
    command !== 'search' &&
    ((values.limit != null && command !== 'ingredients') ||
      values.page != null ||
      values.sort != null)
  )
    throw new Error('Only search supports --limit, --page and --sort')
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 24 ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Object.hasOwn(sorts, sort)
  )
    throw new Error(help)
  const terms = [...new Set(args.map((arg) => arg.trim().replace(/\s+/g, ' ')))]
  if (
    values.file !== undefined &&
    (command !== 'database' || terms[0] !== 'sync' || !values.file)
  )
    throw new Error('--file requires database sync and a path')
  if (command === 'database') {
    if (terms.length !== 1 || !['sync', 'status'].includes(terms[0]))
      throw new Error(help)
    if (offline && terms[0] === 'sync' && !values.file)
      throw new Error('Offline sync requires --file')
    const result = terms[0] === 'sync' ? await sync(values.file) : status()
    console.log(
      values.json
        ? JSON.stringify([result], null, 2)
        : Object.entries(result)
            .map(([k, v]) => k + '  ' + v)
            .join('\n'),
    )
    return
  }
  if (command === 'compare' && terms.length < 2)
    throw new Error('Compare requires two distinct product IDs')
  if (
    command === 'ingredients' &&
    terms.length === 1 &&
    terms[0] &&
    (!/^\d+$/.test(terms[0]) || terms[0].length >= 12)
  ) {
    const db = openLabels()
    try {
      const hits = lookup(db, terms[0], limit)
      if (values.json) console.log(JSON.stringify(hits, null, 2))
      else if (!hits.length) console.log('No current NIH labels found')
      else
        for (const h of hits) {
          console.log(h.title, h.quantity?.join(', '), h.upc, h.sourceUrl)
          if (/^\d[\d -]+$/.test(terms[0])) {
            for (const row of h.facts) console.log(row.join(' | '))
            console.log('Other ingredients', h.ingredients)
          }
        }
    } finally {
      db?.close()
    }
    return
  }
  if (command === 'status' ? args.length : !args.length) throw new Error(help)
  for (const term of terms) {
    if (
      command === 'search'
        ? !term || /^\.{1,2}$/.test(term)
        : !/^[1-9]\d*$/.test(term)
    )
      throw new Error('Expected a search phrase or numeric product ID')
  }
  const cache = new Cache()
  const db = openLabels()
  const output: unknown[] = []
  try {
    if (command === 'status') {
      const { pausedUntil, next } = cache.status()
      output.push({
        pausedUntil,
        nextRequest: new Date(
          Math.max(Date.now(), next, Date.parse(pausedUntil ?? '') || 0),
        ).toISOString(),
      })
      if (!values.json)
        console.log(
          pausedUntil ? 'Paused until ' + pausedUntil : 'No active cooldown',
        )
    }
    for (const term of terms) {
      if (command === 'artg') {
        const entry = await artg(term, offline)
        output.push(entry)
        if (!values.json)
          console.log(
            entry.title,
            entry.sourceUrl,
            '\n' + entry.facts.flat().join('\n'),
            '\nExcipients',
            entry.ingredients,
          )
        continue
      }
      const saved =
        command === 'search'
          ? null
          : cache.peek<{ products: Product[]; total: number }>(
              'product:' + term,
              0,
              true,
            )
      if (command === 'label') {
        const local =
          values.dsld && saved?.products[0]
            ? match(db, saved.products[0])
            : null
        const { facts, ...sections } =
          local ?? (await (values.dsld ? usLabel : label)(cache, term, offline))
        output.push({ id: term, ...sections, facts })
        if (!values.json) {
          console.log('#' + term)
          for (const [name, value] of Object.entries(sections))
            console.log(name, value)
          for (const row of facts) console.log(row.join(' | '))
        }
        continue
      }
      const detail = command !== 'search'
      const result =
        (command === 'ingredients' || command === 'manufacturer'
          ? saved
          : null) ??
        (await catalog(cache, term, sort as Sort, page, offline, detail))
      if (detail && !result.products.length) {
        console.error('Product not found', term)
        process.exitCode = 1
        output.push({ id: term, error: 'not_found' })
        continue
      }
      const products = result.products.slice(0, limit)
      if (detail) {
        const p = products[0]
        const cachedLabel = cache.peek<{ facts: string[][] }>(
          'label:' + p.id,
          10080,
          offline,
        )
        let info: Record<string, unknown> | null = cachedLabel
          ? {
              ...cachedLabel,
              source: 'iHerb AU',
              sourceUrl: p.url,
              confidence: 'exact product ID',
            }
          : match(db, p)
        if (command === 'manufacturer') info = await manufacturer(p, offline)
        else if (!info && p.code.startsWith('LEX-')) {
          const local = new Cache('manufacturer')
          try {
            info = local.peek(p.code, 10080, offline)
          } finally {
            local.db.close()
          }
        }
        output.push(
          command === 'ingredients' || command === 'manufacturer'
            ? { id: p.id, title: p.title, label: info }
            : { ...p, label: info },
        )
        if (!info && command === 'ingredients') process.exitCode = 1
        if (!values.json) {
          console.log('\n' + p.id, p.title)
          if (command !== 'ingredients')
            console.log(
              [
                p.price && 'AUD ' + p.price,
                p.pricePerServing,
                p.rating && '★ ' + p.rating,
                p.inStock === false && 'Unavailable',
                p.code,
              ]
                .filter(Boolean)
                .join(' · '),
              p.url,
            )
          if (!info)
            console.log(
              db
                ? 'No confident local label match'
                : 'Run database sync to add local labels',
            )
          else {
            console.log(info.source, '·', info.confidence, info.sourceUrl)
            if (
              command !== 'compare' &&
              command !== 'ingredients' &&
              info.description
            )
              console.log(info.description)
            for (const row of info.facts as string[][])
              console.log(row.join(' | '))
            if (info.ingredients)
              console.log('Other ingredients', info.ingredients)
            if (command === 'details' && info.warnings)
              console.log('Warnings', info.warnings)
          }
        }
        continue
      }
      const listings = products.map((p) => {
        const hit = match(db, p)
        return {
          ...p,
          labelMatch: hit
            ? {
                source: hit.source,
                confidence: hit.confidence,
                sourceUrl: hit.sourceUrl,
              }
            : null,
        }
      })
      output.push({
        query: term,
        page,
        total: result.total,
        products: listings,
      })
      if (values.json) continue
      console.log(`\n${term} · ${result.total} results · page ${page}`)
      for (const p of listings) {
        console.log(`${p.id}  ${p.title}`)
        console.log(
          '  ',
          [
            p.price && 'AUD ' + p.price,
            p.pricePerServing,
            p.rating && `★ ${p.rating} (${p.reviews ?? '?'})`,
            p.inStock === false && 'Unavailable',
            p.inStock === true && 'In stock',
            p.labelMatch && 'NIH label (' + p.labelMatch.confidence + ')',
          ]
            .filter(Boolean)
            .join(' · '),
        )
      }
    }
  } finally {
    db?.close()
    cache.db.close()
    if (values.json) console.log(JSON.stringify(output, null, 2))
  }
}
main().catch((error) => {
  console.error(error.message, error.cause?.message ?? '')
  process.exitCode = 1
})
