import { formatDbTimestamp } from "@/lib/time"

/**
 * A YYYY-MM-DD day as midnight UTC. A day that doesn't exist, such as the 31st of February, is refused (null) rather than rolled over into March.
 */
export function purchaseDayToDbTimestamp(day: string): string | null {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
	const date = new Date(`${day}T00:00:00Z`)
	if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null
	return formatDbTimestamp(date)
}

/** A cost and its currency are both set, or both unset. */
export function costPairIsValid(costCents: number | null, currency: string | null): boolean {
	return (costCents === null) === (currency === null)
}
