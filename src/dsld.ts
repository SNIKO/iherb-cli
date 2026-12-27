import { Cache } from './cache.ts'
import { catalog } from './catalog.ts'
import { brandKey as brand, norm, openLabels } from './database.ts'
import { australia } from './market.ts'
import { compatible, match } from './match.ts'
import { describe, type Hit, type Listing, type RecordData } from './record.ts'

const base = 'https://api.ods.od.nih.gov/dsld/v9/'
export async function usLabel(
  cache: Cache,
  id: string,
  offline: boolean,
  market = australia,
) {
  const [p] = (await catalog(cache, id, 'relevance', 1, offline, true, market))
    .products
  if (!p) throw new Error('Product not found: ' + id)
  const db = openLabels()
  try {
    const local = match(db, p)
    if (local) return local
  } finally {
    db?.close()
  }
  const part = p.code.match(/-(\d{5})$/)?.[1]
  const name = p.title.split(',')[1]?.trim()
  const count = Number.parseInt(p.quantity)
  const form = norm(p.form)
  if (!name || !part || !count || !form || !brand(p.brand))
    throw new Error('Insufficient product identifiers for a US label match')
  const matches = (s: Listing) =>
    !s.offMarket &&
    brand(s.brandName) === brand(p.brand) &&
    norm(s.fullName) === norm(name) &&
    s.netContents.some(
      (n) =>
        Number(n.quantity) === count &&
        norm(n.unit).replace(/s$/, '') === form.replace(/s$/, ''),
    )
  const dsld = new Cache('dsld')
  try {
    const get = (path: string) =>
      fetch(base + path, {
        signal: AbortSignal.timeout(20000),
        redirect: 'error',
      })
    const path =
      'search-filter?q=' + encodeURIComponent('"' + name + '"') + '&size=500'
    const hits = await dsld.read<Hit[]>(
      path,
      7 * 1440,
      offline,
      () => get(path),
      (body) => {
        const { hits } = JSON.parse(body)
        if (!Array.isArray(hits))
          throw new Error('Unexpected NIH DSLD search response')
        return hits.map(({ _id, _source }: Hit) => {
          const { fullName, brandName, netContents, offMarket, entryDate } =
            _source
          return {
            _id,
            _source: { fullName, brandName, netContents, offMarket, entryDate },
          }
        })
      },
    )
    const candidate = hits
      .filter((h) => matches(h._source))
      .sort((a, b) => b._source.entryDate.localeCompare(a._source.entryDate))[0]
    if (!candidate || !/^\d+$/.test(candidate._id))
      throw new Error('No matching US supplement label found')
    const key = 'label/' + candidate._id
    const data = await dsld.read<RecordData>(
      key,
      7 * 1440,
      offline,
      () => get(key),
      JSON.parse,
    )
    const upc = data.upcSku?.replace(/\s/g, '') ?? ''
    if (
      String(data.id) !== candidate._id ||
      !matches(data) ||
      !/^\d{12}$/.test(upc) ||
      upc.slice(-6, -1) !== part
    )
      throw new Error('US label does not match product identifiers')
    if (!compatible(p, data))
      throw new Error('US label does not match product identifiers')
    return { ...describe(data), confidence: p.upc ? 'high' : 'probable' }
  } finally {
    dsld.db.close()
  }
}
