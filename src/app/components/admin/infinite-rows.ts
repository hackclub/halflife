/** One page as the API sends it. */
export interface RowsPage<T> {
	items: T[]
	nextCursor: string | null
}

/**
 * The rows the reader has, with a fresh first page put in front of them. Shown only while the later pages are read again.
 */
export function mergeFreshRows<T>(loaded: T[], fresh: T[], keyOf: (row: T) => string): T[] {
	const freshKeys = new Set(fresh.map(keyOf))
	return [...fresh, ...loaded.filter(row => !freshKeys.has(keyOf(row)))]
}

/** Whether a fresh first page already covers everything the reader had loaded, so it can replace the rows outright. */
export const firstPageCovers = <T>(loaded: T[], first: RowsPage<T>): boolean =>
	first.nextCursor === null || loaded.length <= first.items.length

/**
 * Read on from a fresh first page until the reader has at least as many rows as before, or the list ends. A row that changed is read again and one that left the list is gone, wherever in the list it was.
 */
export async function reloadRows<T>(
	first: RowsPage<T>,
	count: number,
	readPage: (cursor: string) => Promise<RowsPage<T>>,
): Promise<RowsPage<T>> {
	const items = [...first.items]
	let { nextCursor } = first
	while (nextCursor !== null && items.length < count) {
		const page = await readPage(nextCursor)
		items.push(...page.items)
		;({ nextCursor } = page)
	}
	return { items, nextCursor }
}
