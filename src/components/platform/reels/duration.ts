/** A clip's usable length in seconds, or null. A browser reports NaN before the metadata lands, and Infinity for a WebM recorded without a length. */
export function measured(seconds: number | null | undefined): number | null {
	if (!seconds || !Number.isFinite(seconds)) return null
	return seconds
}
