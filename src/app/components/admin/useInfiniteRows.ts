"use client"

import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { firstPageCovers, mergeFreshRows, type RowsPage, reloadRows } from "./infinite-rows"

/**
 * Rows that grow as the bottom of a list scrolls into view. The caller renders `rows` and puts `sentinel` under the last one.
 *
 * `baseUrl` is the API address for the list with its filters already in it. The cursor is added to it, so a new filter means a new base URL, and the caller remounts the list rather than appending to the old one.
 *
 * When the server re-renders the page with a new first page (after an action on a row refreshes it), `keyOf` says how to tell the rows apart, so the fresh page is taken in rather than ignored. The later pages the reader had loaded are then read again too, so a row the action changed or moved out of the filter does not linger there. Without it the rows stay as they were first loaded.
 */
export function useInfiniteRows<T>({
	baseUrl,
	fetchPage,
	initialCursor,
	initialRows,
	isPage,
	keyOf,
}: Readonly<{
	/** REST address for callers not yet on RPC. Mutually exclusive with `fetchPage` in practice. */
	baseUrl?: string
	/** Typed next-page fetcher (the RPC lists); takes precedence over `baseUrl` when given. */
	fetchPage?(cursor: string): Promise<RowsPage<T>>
	initialCursor: string | null
	initialRows: T[]
	isPage?(value: unknown): value is RowsPage<T>
	keyOf?(row: T): string
}>): {
	cursor: string | null
	failed: boolean
	loadMore(): void
	loading: boolean
	rows: T[]
	sentinel: RefObject<HTMLDivElement | null>
} {
	const [rows, setRows] = useState(initialRows)
	const [cursor, setCursor] = useState(initialCursor)
	const [loading, setLoading] = useState(false)
	const [failed, setFailed] = useState(false)
	const [fresh, setFresh] = useState(initialRows)
	const sentinel = useRef<HTMLDivElement>(null)
	const busy = useRef(false)
	// Counts the fresh first pages seen, so a page asked for before the latest one is dropped rather than appended to a newer list.
	const generation = useRef(0)
	const [reload, setReload] = useState<{ count: number; first: RowsPage<T> } | null>(null)

	// A new array from the server is a new first page. This is the one place state follows a prop, and only when the caller can match rows up.
	if (fresh !== initialRows) {
		setFresh(initialRows)
		if (keyOf) {
			const first = { items: initialRows, nextCursor: initialCursor }
			const covered = firstPageCovers(rows, first)
			setRows(covered ? initialRows : mergeFreshRows(rows, initialRows, keyOf))
			if (covered) setCursor(initialCursor)
			setReload({ count: covered ? 0 : rows.length, first })
		}
	}

	const readPage = useCallback(
		async (from: string): Promise<RowsPage<T>> => {
			if (fetchPage) return fetchPage(from)
			const separator = (baseUrl ?? "").includes("?") ? "&" : "?"
			const res = await fetch(`${baseUrl}${separator}cursor=${encodeURIComponent(from)}`)
			if (!res.ok) throw new Error(`HTTP ${res.status}`)
			const raw: unknown = await res.json()
			if (!isPage?.(raw)) throw new Error("Unexpected response")
			return raw
		},
		[baseUrl, fetchPage, isPage],
	)

	const loadMore = useCallback(async (): Promise<void> => {
		if (busy.current || cursor === null) return
		const started = generation.current
		busy.current = true
		setLoading(true)
		setFailed(false)
		try {
			const page = await readPage(cursor)
			if (generation.current !== started) return
			setRows(current => [...current, ...page.items])
			setCursor(page.nextCursor)
		} catch {
			if (generation.current === started) setFailed(true)
		} finally {
			if (generation.current === started) {
				busy.current = false
				setLoading(false)
			}
		}
	}, [cursor, readPage])

	// The latest reader, so a reload runs once per fresh page and not again whenever the caller passes a new function.
	const reader = useRef(readPage)
	useEffect(() => {
		reader.current = readPage
	}, [readPage])

	useEffect(() => {
		if (!reload) return
		generation.current += 1
		const started = generation.current
		const run = async (): Promise<void> => {
			busy.current = true
			setLoading(true)
			setFailed(false)
			try {
				const page = await reloadRows(reload.first, reload.count, from => reader.current(from))
				if (generation.current !== started) return
				setRows(page.items)
				setCursor(page.nextCursor)
			} catch {
				if (generation.current === started) setFailed(true)
			} finally {
				if (generation.current === started) {
					busy.current = false
					setLoading(false)
				}
			}
		}
		void run()
	}, [reload])

	// The sentinel sits under the last row. Loading starts a screen early, so the next page is usually there before the reader reaches the end.
	useEffect(() => {
		const element = sentinel.current
		if (!element) return
		const observer = new IntersectionObserver(
			entries => {
				if (entries.some(entry => entry.isIntersecting)) void loadMore()
			},
			{ rootMargin: "600px 0px" },
		)
		observer.observe(element)
		return () => observer.disconnect()
	}, [loadMore])

	return { cursor, failed, loading, loadMore: () => void loadMore(), rows, sentinel }
}
