import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

const systemLocale = process.env.IHERB_TEST_SYSTEM_LOCALE
if (systemLocale) {
  // Use the locale path even when the test runs on Windows.
  Object.defineProperty(process, 'platform', { value: 'linux' })
  Intl.DateTimeFormat = Intl.DateTimeFormat.bind(Intl, systemLocale)
}

globalThis.fetch = async (url, init) => {
  appendFileSync(
    join(process.env.IHERB_CLI_DIR, 'calls'),
    JSON.stringify({ url, ...init }) + '\n',
  )
  if (url.endsWith('/limited'))
    return new Response('', { status: 429, headers: { 'Retry-After': '3600' } })
  if (url.endsWith('/challenge'))
    return new Response('<title>Just a moment...</title>')
  if (url.includes('api.ods.od.nih.gov')) {
    const listing = {
      fullName: 'Magnesium',
      brandName: 'Example',
      offMarket: 0,
      entryDate: '2026-01-01',
      netContents: [{ quantity: 90, unit: 'Tablet(s)' }],
    }
    if (url.includes('search-filter'))
      return Response.json({ hits: [{ _id: '7', _source: listing }] })
    return Response.json({
      ...listing,
      id: 7,
      upcSku: '123456123456',
      statements: [
        { type: 'Formula re: Contains', notes: 'Example description' },
      ],
      ingredientRows: [],
      otheringredients: { ingredients: [{ name: 'Citric acid' }] },
    })
  }
  if (url.endsWith('/pr/p/222'))
    return new Response(null, {
      status: 301,
      headers: { location: '/pr/some-product/222' },
    })
  if (url.endsWith('/pr/p/333'))
    return new Response(null, {
      status: 302,
      headers: { location: '/pr/other-product/444' },
    })
  if (url.includes('/pr/'))
    return new Response(`
    <h3>Description</h3><div><ul><li>Test supplement</li></ul><p>Orange flavour</p></div>
    <h3>Other Ingredients</h3><div>Oil &amp; <b>water</b></div>
    <h3>Warnings</h3><div>Keep cool.</div>
    <table id="supplement-facts-table"><tr><td>Vitamin C</td><td>100 mg</td></tr></table>`)
  const { ctc } = JSON.parse(init.headers.Pref)
  const country = url.endsWith('/market-mismatch') ? 'AU' : ctc
  const market = {
    AU: { host: 'au', symbol: 'AU$', price: '12.50' },
    BD: { host: 'bd', symbol: '$', price: '10.50' },
    NZ: { host: 'nz', symbol: 'NZ$', price: '15.00' },
    UA: { host: 'ua', symbol: '₴', price: '320.00' },
    US: { host: 'www', symbol: '$', price: '8.00' },
  }[country]
  await new Promise((resolve) => setTimeout(resolve, 150))
  return Response.json({
    totalSize: 42,
    products: [
      {
        productId: 123,
        displayName: 'Test A',
        listPrice: market.symbol + market.price,
        pricePerServing: market.symbol + '0.20/serving',
        isOutOfStock: country === 'AU',
      },
      {
        productId: 456,
        displayName: 'Test B',
        partNumber: 'B-123',
        potency: '10 mg',
      },
      { productId: 456, displayName: 'Test B' },
      ...[789, 790].map((productId) => ({
        productId,
        displayName: 'Example, Magnesium, 90 Tablets',
        partNumber: productId === 789 ? 'ABC-12345' : 'ABC-12346',
        brandName: 'Example',
        packageQuantity: '90 count',
        productForm: 'Tablet',
      })),
    ].map((item) => ({
      ...item,
      currencySymbol: market.symbol,
      url: `https://${market.host}.iherb.com/pr/example/${item.productId}`,
    })),
  })
}
