/**
 * Money rounding.
 *
 * Five modules each carried their own `round2` before this existed, and the reason it matters is not tidiness: these figures end up in a payout sheet. `bom-policy` works out what a tier funds, and `airtable/sync` writes the requested funding to Airtable. If one of them rounds a half-cent differently from another, the two systems disagree about money with nothing in between to notice.
 */

/** Round to the cent. */
export const round2 = (n: number): number => Math.round(n * 100) / 100

/** Round to the cent, keeping null as "not set" – for a column that is genuinely absent rather than zero. */
export const dollars = (n: number | null) => (n === null ? null : round2(n))

const usdFormat = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" })

export const formatUsd = (n: number) => usdFormat.format(n)

const centsFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })

/**
 * A stored cost in cents and its currency code, as `12.30 USD` – or the caller's fallback when either
 * half is unset. The code rather than the symbol, because the currency is whatever the vendor charged
 * in, which may not be dollars.
 */
export function formatCents(cents: number | null, currency: string | null, fallback: string): string {
	return cents === null || currency === null ? fallback : `${centsFormat.format(cents / 100)} ${currency}`
}
