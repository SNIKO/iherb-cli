import { type DefaultTreeAdapterMap, parse } from 'parse5'
import type { Cache } from './cache.ts'
import { australia, type Market } from './market.ts'

export const sorts = {
  relevance: 0,
  rating: 1,
  'best-selling': 2,
  'price-desc': 3,
  'price-asc': 4,
  newest: 10,
}
export type Sort = keyof typeof sorts
const clean = (v: unknown) =>
  String(v ?? '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Remove control characters from catalog text.
    .replace(/[\x00-\x1f\x7f-\x9f\s]+/g, ' ')
    .trim()
const australianProductUrl = (id: string) => `${australia.origin}/pr/p/${id}`

export const australianLabelSource = (id: string) => ({
  source: 'iHerb AU',
  sourceUrl: australianProductUrl(id),
})

function marketKey(market: Market, key: string) {
  // Entries written before market selection all belong to Australia.
  return market.country === australia.country ? key : `${market.country}:${key}`
}

function productKey(market: Market, id: string) {
  return marketKey(market, `product:${id}`)
}

export function peekProduct(cache: Cache, id: string, market: Market) {
  return cache.peek<{ products: Product[]; total: number }>(
    productKey(market, id),
    0,
    true,
  )
}

export type Product = ReturnType<typeof product>
function product(item: Record<string, unknown>, market: Market) {
  const id = clean(item.productId)
  const title = clean(item.displayName || item.name)
  if (!/^\d+$/.test(id) || !title)
    throw new Error('Unexpected iHerb product data')
  let url = australianProductUrl(id)
  if (market.country !== australia.country) {
    const storefrontUrl = item.url
    if (
      typeof storefrontUrl !== 'string' ||
      !storefrontUrl.startsWith(`${market.origin}/pr/`) ||
      (item.currencySymbol && item.currencySymbol !== market.currencySymbol)
    )
      throw new Error(`Unexpected iHerb catalog market for ${market.country}`)
    url = storefrontUrl
  }
  const price = clean(
    item.discountPriceValue || item.discountPrice || item.listPrice,
  )
  const unavailable = [
    item.isOutOfStock,
    item.isNotAvailable,
    item.isDiscontinued,
  ]
  return {
    id,
    title,
    brand: clean(item.brandName),
    price,
    currency: market.currency,
    listPrice: clean(item.listPrice),
    pricePerServing: clean(item.pricePerServing),
    rating: Number(item.rating) || null,
    reviews: item.ratingCount == null ? null : clean(item.ratingCount),
    inStock: unavailable.some(Boolean)
      ? false
      : unavailable.includes(false)
        ? true
        : null,
    code: clean(item.partNumber),
    upc: clean(item.upc || item.gtin),
    potency: clean(item.potency),
    quantity: clean(item.packageQuantity),
    form: clean(item.productForm),
    promotion: clean(item.discountMessage),
    url,
  }
}

export function catalog(
  cache: Cache,
  query: string,
  sort: Sort,
  page: number,
  offline: boolean,
  byId = false,
  market = australia,
) {
  const key = byId
    ? productKey(market, query)
    : marketKey(market, JSON.stringify([query.toLowerCase(), sort, page]))
  return cache.read(
    key,
    60,
    offline,
    () =>
      fetch(
        'https://catalog.app.iherb.com/search/' + encodeURIComponent(query),
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Pref: JSON.stringify({
              lac: market.language,
              ctc: market.country,
              crc: market.currency,
            }),
          },
          body: JSON.stringify({
            sort: sorts[sort],
            page,
            pageSize: byId ? 5 : 24,
          }),
        },
      ),
    (body) => {
      const data = JSON.parse(body)
      if (!Array.isArray(data?.products))
        throw new Error('Unexpected iHerb search response')
      const products = new Map<string, ReturnType<typeof product>>()
      for (const item of data.products) {
        const p = product(item, market)
        if (!products.has(p.id)) products.set(p.id, p)
      }
      if (byId) {
        const match = products.get(query)
        return { total: match ? 1 : 0, products: match ? [match] : [] }
      }
      for (const p of products.values())
        cache.put(productKey(market, p.id), { total: 1, products: [p] })
      return {
        total: Number(data.totalSize ?? products.size),
        products: [...products.values()],
      }
    },
  )
}

type Node = DefaultTreeAdapterMap['node']
export function* walk(root: Node): Generator<Node> {
  const stack = [root]
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (
      'tagName' in node &&
      ['script', 'style', 'noscript'].includes(node.tagName)
    )
      continue
    yield node
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--)
        stack.push(node.childNodes[i])
    }
  }
}
export function content(node: Node) {
  return clean(
    [...walk(node)].map((n) => ('value' in n ? n.value : '')).join(' '),
  )
}

export function parseLabel(html: string) {
  const sections: Record<string, string> = {}
  const facts: string[][] = []
  for (const node of walk(parse(html))) {
    if (!('tagName' in node)) continue
    const attr = (name: string) =>
      node.attrs.find((a) => a.name === name)?.value
    const classes = attr('class')?.split(/\s+/) ?? []
    if (classes.includes('prodOverviewIngred'))
      sections.ingredients = content(node)
    if (node.tagName === 'h3' && node.parentNode) {
      const heading = content(node).toLowerCase()
      const key = (
        {
          'other ingredients': 'ingredients',
          ingredients: 'ingredients',
          'suggested use': 'suggestedUse',
          warnings: 'warnings',
          description: 'description',
        } as Record<string, string>
      )[heading]
      if (key && !sections[key]) {
        const siblings = node.parentNode.childNodes
        const next = siblings
          .slice(siblings.indexOf(node) + 1)
          .find((n) => 'tagName' in n)
        if (next && 'tagName' in next && next.tagName === 'div')
          sections[key] = content(next)
      }
    }
    if (
      !facts.length &&
      (classes.includes('supplement-facts-container') ||
        attr('id') === 'supplement-facts-table')
    ) {
      for (const row of walk(node)) {
        if (!('tagName' in row) || row.tagName !== 'tr') continue
        const cells = row.childNodes
          .filter((n) => 'tagName' in n && ['td', 'th'].includes(n.tagName))
          .map(content)
        if (cells.length) facts.push(cells)
      }
    }
  }
  if (!facts.length && !Object.values(sections).some(Boolean))
    throw new Error('No readable product label found')
  return { ...sections, facts }
}

export function label(cache: Cache, id: string, offline: boolean) {
  return cache.read(
    'label:' + id,
    7 * 1440,
    offline,
    async (reserveSlot) => {
      const url = new URL(australianProductUrl(id))
      const get = (target: URL) =>
        fetch(target.href, {
          redirect: 'manual',
          signal: AbortSignal.timeout(20000),
          headers: { Accept: 'text/html', 'Accept-Language': 'en-AU,en;q=0.8' },
        })
      const response = await get(url)
      const location = response.headers.get('location')
      if (!location || ![301, 302, 303, 307, 308].includes(response.status))
        return response
      await response.body?.cancel()
      const canonical = new URL(location, url)
      if (
        canonical.origin !== url.origin ||
        !canonical.pathname.startsWith('/pr/') ||
        !canonical.pathname.replace(/\/$/, '').endsWith('/' + id)
      )
        throw new Error('Unexpected iHerb product redirect')
      await reserveSlot()
      return get(canonical)
    },
    parseLabel,
  )
}
