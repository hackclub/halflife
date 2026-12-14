import { z } from "zod"
import { HttpError } from "@/lib/errors"

export const DEFAULT_LIMIT = 25
export const MAX_LIMIT = 100

export const paginationQuery = z.object({
	cursor: z.string().min(1).optional(),
	limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
})

/**
 * Where a page stops: the leading order column's value, and the id of the last row on it.
 *
 * Both halves are needed. The id alone says nothing about the timestamp it sits next to - a cuid is random - so a cursor carrying only the id cannot say which side of a tie it is on. A page boundary that falls inside a group of rows written in the same millisecond then drops one of them and repeats another.
 */
export interface CursorPosition {
	/** The leading order column's value at the cursor. Null when the column is null on that row. */
	at: Date | null
	/** The row's id, the tiebreaker the ordering falls back to. */
	id: string
}

/**
 * The order a paged list runs in.
 *
 * The leading column and the id together are a total order, so a cursor can name an exact position in it rather than a row.
 */
export interface CursorOrder {
	/** The leading order column. The page's `orderBy` starts with it. */
	column: string
	/** Which way the page runs. */
	direction: "asc" | "desc"
}

/**
 * The order a paged list runs in, and where to read the leading column's value off a row.
 *
 * The cursor is a position in this order, so the order and the cursor cannot be described apart. A cursor over a different column than the order is how rows get skipped and repeated at a page boundary.
 *
 * `TModel` is the model the list reads, so the column has to be one of its own. A column that does not exist would otherwise only be found when the query runs.
 *
 * Only the outbound half lives here. The inbound half (turning a cursor into the query's filter) is
 * written at each call site against the fluent builder – `.cursor(...)` plus a nullability guard where
 * the leading column can be null – because that builder has no plain-object where to hand a shared
 * helper. The plain-object `positionWhere`/`cursorWhere`/`orderByFor` that used to sit here had no
 * production caller for exactly that reason and were deleted rather than kept as a second spelling.
 */
export interface CursorOrderOf<T, TModel = { [_: string]: string }> extends Omit<CursorOrder, "column"> {
	/** The row's value of the leading column - the first half of the cursor. */
	at(row: T): Date | null
	/** The leading order column. */
	column: keyof TModel & string
}

/**
 * The cursor as it travels: base64url of a JSON pair.
 *
 * Opaque on purpose. The browser only ever hands it back, and a cursor that reads as a row id is the bug this replaces - treating a position as a row.
 */
export function encodeCursor(position: CursorPosition): string {
	const payload = JSON.stringify({ at: position.at?.toISOString() ?? null, id: position.id })
	return Buffer.from(payload, "utf8").toString("base64url")
}

/**
 * Read a cursor back into the position it names.
 *
 * A cursor that has been truncated, hand-edited or copied from another list is not a position in this list's ordering, and using it as one would silently drop rows. It is a bad request, not a server error.
 */
export function decodeCursor(cursor: string): CursorPosition {
	const position = readCursor(cursor)
	if (!position) throw new HttpError("INVALID_QUERY", "That page cursor is not valid")
	return position
}

/**
 * Read a cursor back, or return null when it is not one.
 *
 * For the pages that take a cursor straight off a URL: a mistyped link should show the first page of the list, not a server error.
 */
export function readCursor(cursor: string | undefined): CursorPosition | null {
	if (!cursor) return null
	let parsed: unknown
	try {
		parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"))
	} catch {
		return null
	}
	if (typeof parsed !== "object" || parsed === null) return null
	const payload = parsed as { at?: unknown; id?: unknown }
	if (typeof payload.id !== "string" || payload.id.length === 0) return null
	if (payload.at === null) return { at: null, id: payload.id }
	if (typeof payload.at !== "string") return null
	const at = new Date(payload.at)
	if (Number.isNaN(at.getTime())) return null
	return { at, id: payload.id }
}

/**
 * The rows on the page, and the cursor for the page after it.
 *
 * The cursor is the position of the last row on the page, not its id: a position says which rows come next, an id does not.
 */
export function pageResult<T extends { id: string }>(
	rows: T[],
	limit: number,
	order: CursorOrderOf<NoInfer<T>>,
): { items: T[]; nextCursor: string | null } {
	const hasMore = rows.length > limit
	const items = hasMore ? rows.slice(0, limit) : rows
	const last = items.at(-1)
	if (!hasMore || !last) return { items, nextCursor: null }
	return { items, nextCursor: encodeCursor({ at: order.at(last), id: last.id }) }
}
