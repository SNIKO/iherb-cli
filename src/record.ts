const tidy = (s: string) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Remove control characters from label text.
  s.replace(/[\s\x00-\x1f\x7f-\x9f]+/g, ' ').trim()
export interface Listing {
  fullName: string
  brandName: string
  offMarket: number
  entryDate: string
  netContents: { quantity: number; unit: string }[]
}
export interface Hit {
  _id: string
  _source: Listing
}
interface Row {
  name: string
  forms?: { name: string }[]
  quantity: {
    quantity: number
    unit: string
    servingSizeQuantity: number
    servingSizeUnit: string
  }[]
  nestedRows: Row[]
}
export interface RecordData extends Listing {
  id: number
  upcSku: string
  statements: { type: string; notes: string }[]
  ingredientRows: Row[]
  otheringredients: { text?: string; ingredients: { name: string }[] }
}
function facts(rows: Row[], prefix = ''): string[][] {
  return rows.flatMap((row) => [
    ...((row.quantity ?? []).length ? row.quantity : [null]).map((q) => [
      prefix +
        tidy([row.name, ...(row.forms ?? []).map((f) => f.name)].join(' · ')),
      ...(q
        ? [
            tidy(q.quantity + ' ' + q.unit),
            tidy('per ' + q.servingSizeQuantity + ' ' + q.servingSizeUnit),
          ]
        : []),
    ]),
    ...facts(row.nestedRows ?? [], '  '),
  ])
}
export function describe(data: RecordData) {
  const upc = data.upcSku?.replace(/\s/g, '') ?? ''
  const notes = (pattern: RegExp) =>
    tidy(
      (data.statements ?? [])
        .filter((s) => pattern.test(s.type))
        .map((s) => s.notes)
        .join(' '),
    )
  return {
    source: 'NIH DSLD — US label match, Australian formulation unverified',
    sourceUrl: 'https://dsld.od.nih.gov/label/' + data.id,
    entryDate: data.entryDate,
    upc,
    title: tidy(data.brandName + ' ' + data.fullName),
    description: notes(/^Formula re: Contains|^Formulation re: Other/),
    ingredients: tidy(
      data.otheringredients?.text ||
        data.otheringredients?.ingredients?.map((i) => i.name).join(', ') ||
        '',
    ),
    suggestedUse: notes(/^Suggested/),
    warnings: notes(/^Precautions/),
    facts: facts(data.ingredientRows ?? []),
  }
}
