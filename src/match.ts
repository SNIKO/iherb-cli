import type { DatabaseSync } from 'node:sqlite'
import type { Product } from './catalog.ts'
import { barcode, brandKey, decode, norm } from './database.ts'
import { describe, type RecordData } from './record.ts'

const form = (v: string) =>
  norm(v)
    .replace(/s$/, '')
    .replace(
      /^(vegetarian|vegetable|veg|vegan|veggie)(cap|capsule)$/,
      'capsule',
    )
    .replace(/^cap$/, 'capsule')
const strength = /(\d+(?:\.\d+)?)\s*(mcg|mg|iu|g)\b/i
const name = (s: string) => norm(s.replace(strength, ''))
const amount = (s: string) =>
  s.match(strength)?.[0].toLowerCase().replace(/\s/g, '')

export function compatible(p: Product, d: RecordData) {
  const code = barcode(p.upc)
  const upc = barcode(d.upcSku)
  if (!brandKey(p.brand) || brandKey(p.brand) !== brandKey(d.brandName ?? ''))
    return false
  const suffix = p.code.match(/-(\d{5})$/)?.[1]
  if (
    code
      ? code !== upc
      : !suffix || !/^\d{12}$/.test(upc) || upc.slice(-6, -1) !== suffix
  )
    return false
  const title = p.title.split(',')[1] ?? ''
  if (!code && (!name(title) || name(title) !== name(d.fullName))) {
    // Some brands put the precise chemical form only in the active ingredient table.
    const active = d.ingredientRows?.length === 1 ? d.ingredientRows[0] : null
    const forms = [...(active?.forms ?? []), ...(active?.nestedRows ?? [])].map(
      (f) => norm(f.name),
    )
    const target = name(title)
      .replace(/^highabsorption/, '')
      .replace(/chelate$/, '')
    if (
      !active ||
      target.length < 8 ||
      !target.startsWith(norm(active.name)) ||
      !forms.some((f) => f.includes(target))
    )
      return false
  }
  const quantity = Number.parseInt(p.quantity)
  if (
    !d.netContents?.some(
      (n) => Number(n.quantity) === quantity && form(n.unit) === form(p.form),
    )
  )
    return false
  const dose = amount(p.potency || p.title.replace(/\([^)]*per [^)]*\)/gi, ''))
  const onLabel = amount(d.fullName)
  if (dose && onLabel && dose !== onLabel) return false
  // Compare per-unit amounts only when the label has one active ingredient.
  const active =
    d.ingredientRows?.length === 1 ? d.ingredientRows[0].quantity?.[0] : null
  const perUnit = p.title.match(
    /(\d+(?:\.\d+)?)\s*(mg|mcg|iu)\s+per\s+(tablet|capsule|softgel)/i,
  )
  if (
    perUnit &&
    active?.servingSizeQuantity &&
    form(active.servingSizeUnit ?? '') === form(perUnit[3]) &&
    active.unit?.toLowerCase() === perUnit[2].toLowerCase() &&
    Math.abs(
      active.quantity / active.servingSizeQuantity - Number(perUnit[1]),
    ) > 0.5
  )
    return false
  return true
}

export function match(db: DatabaseSync | null, p: Product) {
  if (!db) return null
  const upc = barcode(p.upc)
  const part = p.code.match(/-(\d{5})$/)?.[1]
  const rows = upc
    ? db
        .prepare(
          'SELECT data FROM labels WHERE active=1 AND upc=? ORDER BY updated DESC,id DESC',
        )
        .all(upc)
    : part
      ? db
          .prepare(
            'SELECT data FROM labels WHERE active=1 AND brand=? AND substr(upc,-6,5)=? ORDER BY updated DESC,id DESC',
          )
          .all(brandKey(p.brand), part)
      : []
  const candidates = rows
    .map((r) => decode(r.data))
    .filter((d) => compatible(p, d))
  if (
    !candidates.length ||
    new Set(candidates.map((d) => barcode(d.upcSku))).size !== 1
  )
    return null
  return {
    ...describe(candidates[0]),
    confidence: upc ? 'high' : 'probable',
    matchedBy: upc
      ? 'UPC, brand, form and count'
      : 'brand, name, form, count and UPC item digits',
  }
}

export function lookup(db: DatabaseSync | null, term: string, limit: number) {
  if (!db) throw new Error('Run database sync first')
  const upc = barcode(term)
  const rows = /^\d{12,14}$/.test(upc)
    ? db
        .prepare(
          'SELECT data FROM labels WHERE active=1 AND upc=? ORDER BY updated DESC LIMIT ?',
        )
        .all(upc, limit)
    : db
        .prepare(
          'SELECT data FROM ingredients JOIN labels ON labels.id=ingredients.rowid WHERE ingredients MATCH ? ORDER BY rank LIMIT ?',
        )
        .all('"' + term.replaceAll('"', '""') + '"', limit)
  return rows.map((r) => {
    const d = decode(r.data)
    return {
      labelId: d.id,
      ...describe(d),
      quantity: d.netContents?.map((n) => n.quantity + ' ' + n.unit),
    }
  })
}
