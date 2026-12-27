#!/usr/bin/env node
import { Command, InvalidArgumentError, Option } from 'commander'
import { Cache } from './cache.ts'
import {
  australianLabelSource,
  catalog,
  label,
  peekProduct,
  type Sort,
  sorts,
} from './catalog.ts'
import { openLabels, status, sync } from './database.ts'
import { usLabel } from './dsld.ts'
import {
  australia,
  findMarket,
  type Market,
  resolveMarket,
  supportedCountries,
} from './market.ts'
import { lookup, match } from './match.ts'
import { artg, manufacturer } from './sources.ts'

type CatalogCommand =
  | 'search'
  | 'details'
  | 'compare'
  | 'ingredients'
  | 'label'
  | 'manufacturer'
  | 'artg'
  | 'status'

interface CatalogOptions {
  limit?: number
  page?: number
  sort?: Sort
  dsld?: boolean
}

interface GlobalOptions {
  country?: Market
  json?: boolean
  offline?: boolean
}

const defaultLimit = 8
const defaultPage = 1
const defaultSort: Sort = 'relevance'

async function runCatalog(
  command: CatalogCommand,
  args: string[],
  {
    limit = defaultLimit,
    page = defaultPage,
    sort = defaultSort,
    dsld,
  }: CatalogOptions = {},
) {
  const {
    country: selectedMarket,
    json,
    offline = false,
  } = program.opts<GlobalOptions>()
  const terms = [...new Set(args.map((arg) => arg.trim().replace(/\s+/g, ' ')))]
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
      if (json) console.log(JSON.stringify(hits, null, 2))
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
  for (const term of terms) {
    if (
      command === 'search'
        ? !term || /^\.{1,2}$/.test(term)
        : !/^[1-9]\d*$/.test(term)
    )
      throw new Error('Expected a search phrase or numeric product ID')
  }
  const market =
    selectedMarket ??
    (command === 'artg' ||
    command === 'status' ||
    (command === 'label' && !dsld)
      ? australia
      : resolveMarket())
  const { country, currency } = market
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
      if (!json)
        console.log(
          pausedUntil ? 'Paused until ' + pausedUntil : 'No active cooldown',
        )
    }
    for (const term of terms) {
      if (command === 'artg') {
        const entry = await artg(term, offline)
        output.push(entry)
        if (!json)
          console.log(
            entry.title,
            entry.sourceUrl,
            '\n' + entry.facts.flat().join('\n'),
            '\nExcipients',
            entry.ingredients,
          )
        continue
      }
      if (command === 'label') {
        const p = dsld ? peekProduct(cache, term, market)?.products[0] : null
        const local = p ? match(db, p) : null
        const { facts, ...sections } =
          local ??
          (dsld
            ? await usLabel(cache, term, offline, market)
            : {
                ...(await label(cache, term, offline)),
                ...australianLabelSource(term),
              })
        output.push({ id: term, ...sections, facts })
        if (!json) {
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
          ? peekProduct(cache, term, market)
          : null) ??
        (await catalog(cache, term, sort, page, offline, detail, market))
      if (detail && !result.products.length) {
        console.error('Product not found', term)
        process.exitCode = 1
        output.push({ id: term, country, currency, error: 'not_found' })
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
              ...australianLabelSource(p.id),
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
            : { ...p, country, label: info },
        )
        if (!info && command === 'ingredients') process.exitCode = 1
        if (!json) {
          console.log('\n' + p.id, p.title)
          if (command !== 'ingredients')
            console.log(
              [
                country + ' (' + currency + ')',
                p.price,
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
        country,
        currency,
        total: result.total,
        products: listings,
      })
      if (json) continue
      console.log(
        `\n${term} · ${country} (${currency}) · ${result.total} results · page ${page}`,
      )
      for (const p of listings) {
        console.log(`${p.id}  ${p.title}`)
        console.log(
          '  ',
          [
            p.price,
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
    if (json) console.log(JSON.stringify(output, null, 2))
  }
}

function parseLimit(value: string) {
  const limit = Number(value)
  if (!Number.isInteger(limit) || limit < 1 || limit > 24)
    throw new InvalidArgumentError('Expected an integer from 1 to 24.')
  return limit
}

function parsePage(value: string) {
  const page = Number(value)
  if (!Number.isSafeInteger(page) || page < 1)
    throw new InvalidArgumentError('Expected a positive safe integer.')
  return page
}

function parseCountry(code: string) {
  const market = findMarket(code)
  if (!market)
    throw new InvalidArgumentError(
      `Unsupported country. Supported country codes: ${supportedCountries}. RU selects UA.`,
    )
  return market
}

function printDatabaseResult(result: Record<string, unknown>) {
  console.log(
    program.opts<GlobalOptions>().json
      ? JSON.stringify([result], null, 2)
      : Object.entries(result)
          .map(([key, value]) => `${key}  ${value}`)
          .join('\n'),
  )
}

const program = new Command()
  .name('iherb')
  .description(
    'Search iHerb by delivery country and look up supplement labels.',
  )
  .option(
    '--country <code>',
    `Catalog delivery country (${supportedCountries}). Uses your system region when omitted and falls back to US for missing or unsupported regions. RU selects UA.`,
    parseCountry,
  )
  .option('--json', 'Write a JSON array to stdout')
  .option('--offline', 'Use local data and allow expired cache entries')
  .configureHelp({ showGlobalOptions: true })
  .showHelpAfterError('(Run with --help for usage.)')

program
  .command('search')
  .description('Search the selected catalog once per phrase')
  .argument('<phrase...>', 'Search phrases. Quote each multi-word phrase.')
  .option(
    '-l, --limit <count>',
    'Results per phrase (1–24)',
    parseLimit,
    defaultLimit,
  )
  .option(
    '--page <number>',
    'Catalog page (starts at 1)',
    parsePage,
    defaultPage,
  )
  .addOption(
    new Option('--sort <order>', 'Result sort order')
      .choices(Object.keys(sorts))
      .default(defaultSort),
  )
  .action((phrases: string[], options: CatalogOptions) =>
    runCatalog('search', phrases, options),
  )

program
  .command('details')
  .description(
    'Show product details and the best available label with its source',
  )
  .argument('<id...>', 'Numeric iHerb product IDs')
  .action((ids: string[]) => runCatalog('details', ids))

program
  .command('compare')
  .description(
    'Compare prices, servings, and ingredients for distinct products',
  )
  .argument('<id>', 'First numeric iHerb product ID')
  .argument('<other-ids...>', 'Additional numeric iHerb product IDs')
  .action((id: string, otherIds: string[]) =>
    runCatalog('compare', [id, ...otherIds]),
  )

program
  .command('ingredients')
  .description('Show product ingredients or search the local NIH label index')
  .argument(
    '<query...>',
    'Numeric iHerb product IDs, or one quoted ingredient name or UPC for a local NIH lookup',
  )
  .option(
    '-l, --limit <count>',
    'Local NIH results (1–24)',
    parseLimit,
    defaultLimit,
  )
  .action((queries: string[], options: CatalogOptions) =>
    runCatalog('ingredients', queries, options),
  )

program
  .command('label')
  .description(
    'Fetch and cache supplement labels from iHerb Australia product pages',
  )
  .argument('<id...>', 'Numeric iHerb product IDs')
  .option('--dsld', 'Use US NIH labels. Local formulations may differ.')
  .action((ids: string[], options: CatalogOptions) =>
    runCatalog('label', ids, options),
  )

program
  .command('manufacturer')
  .description('Retrieve Life Extension labels using verified product codes')
  .argument('<id...>', 'Numeric iHerb product IDs')
  .action((ids: string[]) => runCatalog('manufacturer', ids))

program
  .command('artg')
  .description(
    'Look up active ingredients and excipients in TGA public summaries',
  )
  .argument(
    '<number...>',
    'Numeric registration numbers after AUST L or AUST R',
  )
  .action((numbers: string[]) => runCatalog('artg', numbers))

const database = program
  .command('database')
  .description('Manage the local NIH label index')

database
  .command('sync')
  .description('Download or refresh the NIH label index')
  .option(
    '--file <path>',
    'Import a local NIH ZIP or JSON file. Required with --offline.',
  )
  .action(async ({ file }: { file?: string }) => {
    if (file === '') throw new Error('--file requires a path')
    if (program.opts<GlobalOptions>().offline && !file)
      throw new Error('Offline sync requires --file')
    printDatabaseResult(await sync(file))
  })

database
  .command('status')
  .description('Show local NIH label index readiness, dates, and label counts')
  .action(() => printDatabaseResult(status()))

program
  .command('status')
  .description('Show the current iHerb request cooldown using local state')
  .action(() => runCatalog('status', []))

if (process.argv.length === 2) program.outputHelp()
else
  program.parseAsync().catch((error) => {
    console.error(error.message, error.cause?.message ?? '')
    process.exitCode = 1
  })
