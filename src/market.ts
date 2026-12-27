import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export interface Market {
  country: string
  currency: string
  currencySymbol: string
  language: string
  origin: string
}

function market(
  country: string,
  language: string,
  currency: string,
  currencySymbol: string,
  storefront = country.toLowerCase(),
): Market {
  return {
    country,
    currency,
    currencySymbol,
    language,
    origin: `https://${storefront}.iherb.com`,
  }
}

export const australia = market('AU', 'en-AU', 'AUD', 'AU$')
const unitedStates = market('US', 'en-US', 'USD', '$', 'www')

const markets: readonly Market[] = [
  australia,
  market('BD', 'en-US', 'USD', '$'),
  market('BR', 'pt-BR', 'BRL', 'R$'),
  market('CA', 'en-CA', 'CAD', 'CA$'),
  market('CH', 'de-DE', 'CHF', 'CHF'),
  market('CN', 'zh-CN', 'CNY', '¥'),
  market('DE', 'de-DE', 'EUR', '€'),
  market('EG', 'ar-SA', 'EGP', 'EGP'),
  market('ES', 'es-ES', 'EUR', '€'),
  market('FR', 'fr-FR', 'EUR', '€'),
  market('GB', 'en-GB', 'GBP', '£', 'uk'),
  market('ID', 'id-ID', 'IDR', 'Rp', 'id1'),
  market('IN', 'en-US', 'INR', '₹'),
  market('IT', 'it-IT', 'EUR', '€', 'it1'),
  market('JP', 'ja-JP', 'JPY', '¥'),
  market('KR', 'ko-KR', 'KRW', '₩'),
  market('MX', 'es-MX', 'MXN', '$'),
  market('NG', 'en-US', 'NGN', '₦'),
  market('NL', 'nl-NL', 'EUR', '€'),
  market('NZ', 'en-NZ', 'NZD', 'NZ$'),
  market('PH', 'en-US', 'PHP', '₱'),
  market('PK', 'en-US', 'PKR', '₨'),
  market('SA', 'ar-SA', 'SAR', 'SAR'),
  market('TH', 'th-TH', 'THB', '฿'),
  market('UA', 'uk-UA', 'UAH', '₴'),
  unitedStates,
]
export const supportedCountries = markets
  .map(({ country }) => country)
  .join(', ')

function systemCountry() {
  if (process.platform === 'win32') {
    try {
      const geo = execFileSync(
        join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'),
        ['query', 'HKCU\\Control Panel\\International\\Geo', '/v', 'Name'],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
          timeout: 1000,
        },
      )
      const country = /^\s*Name[ \t]+REG_SZ[ \t]+([A-Z]{2})\s*$/im.exec(
        geo,
      )?.[1]
      if (country) return country.toUpperCase()
    } catch {
      // Use the formatting locale if the Windows home region is unavailable.
    }
  }
  const locale = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale)
  return locale.region ?? (locale.language === 'ru' ? 'RU' : undefined)
}

export function findMarket(country?: string) {
  const code = country?.trim().toUpperCase()
  const effectiveCode = code === 'RU' ? 'UA' : code
  return markets.find((candidate) => candidate.country === effectiveCode)
}

export function resolveMarket() {
  return findMarket(systemCountry()) ?? unitedStates
}
