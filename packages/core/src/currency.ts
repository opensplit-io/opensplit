import { MoneyError } from './errors';

export interface Currency {
  /** ISO 4217 code (BTC is the one non-ISO code). */
  code: string;
  /** Number of minor-unit digits: USD 2, JPY 0, KWD 3, BTC 8. */
  exponent: number;
  /** Short symbol for display. */
  symbol: string;
}

/** ISO 4217 currencies with no minor unit. */
const EXPONENT_0 = new Set([
  'BIF', 'BYR', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF',
  'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);

/** ISO 4217 currencies with three minor-unit digits. */
const EXPONENT_3 = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

/** Non-ISO currencies with a custom exponent. */
const EXPONENT_OTHER: Record<string, number> = { BTC: 8 };

/** [code, symbol]. Every other currency has exponent 2. */
const TABLE: ReadonlyArray<readonly [string, string]> = [
  ['AED', 'DH'], ['AFN', 'Afs'], ['ALL', 'L'], ['AMD', 'AMD'], ['ANG', 'NAf'],
  ['AOA', 'Kz'], ['ARS', '$'], ['AUD', '$'], ['AWG', 'Afl.'], ['AZN', 'm.'],
  ['BAM', 'KM'], ['BBD', '$'], ['BDT', 'Tk'], ['BGN', 'BGN'], ['BHD', 'BD'],
  ['BIF', 'FBu'], ['BND', 'B$'], ['BOB', 'Bs.'], ['BRL', 'R$'], ['BTC', '฿'],
  ['BTN', 'Nu.'], ['BWP', 'P'], ['BYN', 'Br'], ['BYR', 'BYR'], ['BZD', 'BZ$'],
  ['CAD', '$'], ['CDF', 'FC'], ['CHF', 'Fr.'], ['CLP', '$'], ['CMG', 'CMg'],
  ['CNY', '¥'], ['COP', '$'], ['CRC', '₡'], ['CUC', 'CUC$'], ['CUP', '$'],
  ['CVE', '$'], ['CZK', 'Kč'], ['DJF', 'Fdj'], ['DKK', 'kr'], ['DOP', '$'],
  ['DZD', 'DA'], ['EGP', 'E£'], ['ETB', 'Br'], ['EUR', '€'], ['FJD', '$'],
  ['GBP', '£'], ['GEL', 'GEL'], ['GHS', 'GH₵'], ['GMD', 'D'], ['GNF', 'FG'],
  ['GTQ', 'Q'], ['GYD', 'G$'], ['HKD', '$'], ['HNL', 'L'], ['HRK', 'HRK'],
  ['HTG', 'G'], ['HUF', 'Ft'], ['IDR', 'Rp'], ['ILS', '₪'], ['INR', '₹'],
  ['IQD', 'IQD'], ['IRR', 'IRR'], ['ISK', 'kr'], ['JMD', 'J$'], ['JOD', 'JOD'],
  ['JPY', '¥'], ['KES', 'KSh'], ['KGS', 'KGS'], ['KHR', '៛'], ['KMF', 'CF'],
  ['KRW', '₩'], ['KWD', 'KWD'], ['KYD', 'CI$'], ['KZT', '₸'], ['LAK', '₭'],
  ['LBP', 'ل.ل'], ['LKR', 'Rs.'], ['LTL', 'Lt'], ['LYD', 'LD'], ['MAD', 'MAD'],
  ['MDL', 'MDL'], ['MGA', 'Ar'], ['MKD', 'ден'], ['MMK', 'K'], ['MNT', '₮'],
  ['MOP', 'MOP$'], ['MRU', 'MU'], ['MUR', '₨'], ['MVR', 'MVR'], ['MWK', 'K'],
  ['MXN', '$'], ['MYR', 'RM'], ['MZN', 'MT'], ['NAD', '$'], ['NGN', '₦'],
  ['NIO', 'C$'], ['NOK', 'kr'], ['NPR', 'Rs.'], ['NZD', '$'], ['OMR', 'OMR'],
  ['PAB', 'B/.'], ['PEN', 'S/.'], ['PGK', 'K'], ['PHP', '₱'], ['PKR', 'Rs'],
  ['PLN', 'zł'], ['PYG', '₲'], ['QAR', 'QR'], ['RON', 'RON'], ['RSD', 'RSD'],
  ['RUB', '₽'], ['RWF', 'FRw'], ['SAR', 'SR'], ['SBD', 'SI$'], ['SCR', 'SR'],
  ['SDG', 'SDG'], ['SEK', 'kr'], ['SGD', '$'], ['SLE', 'Le'], ['SLL', 'SLL'],
  ['SRD', '$'], ['STD', 'Db'], ['STN', 'nDb'], ['SYP', '£S'], ['SZL', 'E'],
  ['THB', '฿'], ['TJS', 'TJS'], ['TMT', 'T'], ['TND', 'DT'], ['TOP', 'T$'],
  ['TRY', 'TL'], ['TTD', 'TT$'], ['TWD', 'NT$'], ['TZS', 'TZS'], ['UAH', '₴'],
  ['UGX', 'USh'], ['USD', '$'], ['UYU', '$'], ['UZS', 'UZS'], ['VEF', 'Bs'],
  ['VND', '₫'], ['VUV', 'Vt'], ['WST', 'WS$'], ['XAF', 'CFA'], ['XCD', 'EC$'],
  ['XCG', 'Cg'], ['XOF', 'CFA'], ['XPF', 'F'], ['YER', 'YER'], ['ZAR', 'R'],
  ['ZMW', 'ZMW'], ['ZWG', 'ZWG'], ['ZWL', 'Z$'],
];

function exponentFor(code: string): number {
  if (code in EXPONENT_OTHER) return EXPONENT_OTHER[code]!;
  if (EXPONENT_0.has(code)) return 0;
  if (EXPONENT_3.has(code)) return 3;
  return 2;
}

export const CURRENCIES: readonly Currency[] = TABLE.map(([code, symbol]) => ({
  code,
  symbol,
  exponent: exponentFor(code),
}));

const BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));

export function isCurrency(code: string): boolean {
  return BY_CODE.has(code);
}

export function getCurrency(code: string): Currency {
  const currency = BY_CODE.get(code);
  if (!currency) throw new MoneyError('unknown_currency', code);
  return currency;
}

export function currencyExponent(code: string): number {
  return getCurrency(code).exponent;
}
