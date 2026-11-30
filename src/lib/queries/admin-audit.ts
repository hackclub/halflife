import "server-only"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { AuditAction } from "@/lib/enums"
import { encodeCursor, readCursor } from "@/lib/pagination"
import db from "@/lib/prisma8"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

/** True for one of the recorded action names. Guards the audit-log filter. */
export function isAuditAction(value: string): value is AuditAction {
	return (Object.values(AuditAction) as string[]).includes(value)
}

/** One row of the audit log as Prisma 8 reads it. Its timestamps are PostgreSQL text, not Dates. */
export type AuditLogRow = Models.public_AuditLog

export async function listAuditLog(opts: {
	action?: string
	targetId?: string
	cursor?: string
	limit: number
}): Promise<{ items: AuditLogRow[]; nextCursor: string | null }> {
	const position = readCursor(opts.cursor)
	const base = db.orm.public.AuditLog.where({
		// The page's filter box takes free text, so an unrecognised action is treated as no filter rather than a Prisma enum error; the API route rejects it properly with a 400.
		...(opts.action && isAuditAction(opts.action) ? { action: opts.action } : {}),
		...(opts.targetId ? { targetId: opts.targetId } : {}),
	}).orderBy([entry => entry.createdAt.desc(), entry => entry.id.desc()])
	// The log is rendered as a page as well as served as an API, so a cursor that has been hand-edited starts the list again rather than failing: a mistyped link is not a server error.
	const rows = position?.at
		? await base
				.cursor({ createdAt: formatDbTimestamp(position.at), id: position.id })
				.limit(opts.limit + 1)
				.all()
		: await base.limit(opts.limit + 1).all()
	const items = rows.slice(0, opts.limit)
	const last = items.at(-1)
	return {
		items,
		nextCursor:
			rows.length > opts.limit && last ? encodeCursor({ at: parseDbTimestamp(last.createdAt), id: last.id }) : null,
	}
}
