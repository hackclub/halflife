import { formatDbTimestamp, parseCalendarDay } from "@/lib/time"

/**
 * A YYYY-MM-DD day as midnight UTC. A day that doesn't exist, such as the 31st of February, is refused (null) rather than rolled over into March.
 */
export function purchaseDayToDbTimestamp(day: string): string | null {
	const date = parseCalendarDay(day)
	return date === null ? null : formatDbTimestamp(date)
}

/** A cost and its currency are both set, or both unset. */
export function costPairIsValid(costCents: number | null, currency: string | null): boolean {
	return (costCents === null) === (currency === null)
}
