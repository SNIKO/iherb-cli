import { parse } from 'parse5'
import { Cache } from './cache.ts'
import { content, type Product, walk } from './catalog.ts'

export function parseArtg(text: string, id: string) {
  const header = text.match(/Summary for ARTG Entry:\s*(\d+)\s+([^\n]+)/i)
  if (header?.[1] !== id || !/^Status Active\s*$/im.test(text))
    throw new Error('Expected an active ARTG entry for ' + id)
  const sections = text.split(/^Active Ingredients\s*$/im)
  if (sections.length !== 2)
    throw new Error('Expected one ARTG formulation. Check the original PDF.')
  const [active, other] = sections[1].split(
    /^Other Ingredients \(Excipients\)\s*$/im,
  )
  const lines = (s: string) =>
    s
      .split(/© Commonwealth|Public Summary|Page \d+ of/)[0]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  const facts = lines(active).map((l) => [l])
  if (!facts.length) throw new Error('No ARTG ingredient data')
  return {
    source: 'Australian TGA',
    sourceUrl: 'https://www.tga.gov.au/resources/artg/' + id,
    artgId: id,
    title: header[2].trim(),
    confidence: 'exact ARTG ID',
    facts,
    ingredients: other ? lines(other).join(', ') : '',
  }
}

export async function artg(id: string, offline: boolean) {
  const cache = new Cache('artg')
  try {
    const url =
      'https://www.ebs.tga.gov.au/servlet/xmlmillr6?dbid=ebs/PublicHTML/pdfStore.nsf&docid=' +
      id +
      '&agid=(PrintDetailsPublic)&actionid=1'
    return await cache.read(
      id,
      10080,
      offline,
      () => fetch(url, { signal: AbortSignal.timeout(30000) }),
      (text) => parseArtg(text, id),
      async (r) => {
        if (!r.headers.get('content-type')?.includes('application/pdf'))
          return r.text()
        const { extractText } = await import('unpdf')
        return (
          await extractText(new Uint8Array(await r.arrayBuffer()), {
            mergePages: true,
          })
        ).text
      },
    )
  } finally {
    cache.db.close()
  }
}

export function parseLifeExtension(html: string, p: Product, url: string) {
  const upc = html.match(/\bupc:\s*["'](\d{12})["']/i)?.[1]
  if (
    !upc ||
    upc.slice(-6, -1) !== p.code.slice(-5) ||
    (p.upc && p.upc !== upc)
  )
    throw new Error('Manufacturer UPC does not match product')
  const facts: string[][] = []
  let description = '',
    ingredients = ''
  for (const n of walk(parse(html))) {
    if (!('tagName' in n)) continue
    if (
      n.tagName === 'meta' &&
      n.attrs.some((a) => a.name === 'name' && a.value === 'description')
    )
      description = n.attrs.find((a) => a.name === 'content')?.value ?? ''
    if (
      n.tagName !== 'table' ||
      !n.attrs.some(
        (a) =>
          a.name === 'class' && a.value.includes('wwwProdLDTableIngredients'),
      )
    )
      continue
    for (const row of walk(n)) {
      if (!('tagName' in row) || row.tagName !== 'tr') continue
      const cells = row.childNodes
        .filter((c) => 'tagName' in c && c.tagName === 'td')
        .map(content)
      if (/^other ingredients:/i.test(cells[0]))
        ingredients = cells[0].replace(/^other ingredients:\s*/i, '')
      else if (cells.length) facts.push(cells)
    }
    break
  }
  if (!facts.length || !ingredients)
    throw new Error('No readable manufacturer ingredient table')
  return {
    source: 'Life Extension (US manufacturer)',
    sourceUrl: url,
    confidence: 'probable',
    matchedBy: 'brand and UPC item digits',
    upc,
    description,
    ingredients,
    facts,
  }
}

export async function manufacturer(p: Product, offline: boolean) {
  const code = p.code.match(/^LEX-(\d{4})\d$/)
  const slug = p.title
    .split(',')[1]
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
  if (!code || p.brand !== 'Life Extension' || !slug)
    throw new Error(
      'Manufacturer lookup currently supports Life Extension products',
    )
  const url =
    'https://www.lifeextension.com/vitamins-supplements/item0' +
    code[1] +
    '/' +
    slug
  const cache = new Cache('manufacturer')
  try {
    return await cache.read(
      p.code,
      10080,
      offline,
      () =>
        fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' }),
      (html) => parseLifeExtension(html, p, url),
    )
  } finally {
    cache.db.close()
  }
}
