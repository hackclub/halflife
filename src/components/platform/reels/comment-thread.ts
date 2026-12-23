export interface Thread<C extends { id: string }> {
	items: C[]
	nextCursor: string | null
	status: "loading" | "ready" | "error"
}

interface Page<C> {
	items: C[]
	nextCursor: string | null
}

/** The thread once a page has landed. A later page goes below what is shown; a first page goes below comments sent while it was loading, which it does not carry. */
export function withPage<C extends { id: string }>(
	prev: Thread<C> | undefined,
	page: Page<C>,
	cursor: string | null,
): Thread<C> {
	const shown = prev?.items ?? []
	const has = (items: C[], id: string): boolean => items.some(c => c.id === id)
	return {
		items: cursor
			? [...shown, ...page.items.filter(c => !has(shown, c.id))]
			: [...shown.filter(c => !has(page.items, c.id)), ...page.items],
		nextCursor: page.nextCursor,
		status: "ready",
	}
}

/** The thread with its comments changed here. Its status stays: a thread that never loaded still has comments to fetch, however many were sent to it. */
export const withItems = <C extends { id: string }>(
	prev: Thread<C> | undefined,
	change: (items: C[]) => C[],
): Thread<C> => ({
	items: change(prev?.items ?? []),
	nextCursor: prev?.nextCursor ?? null,
	status: prev?.status ?? "loading",
})
