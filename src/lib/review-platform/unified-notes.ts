import "server-only"
import { displayName } from "@/lib/display-name"
import { HttpError } from "@/lib/errors"
import db from "@/lib/prisma8"
import { isUnifiedNoteKind, type UnifiedNote, type UnifiedNoteKind } from "@/lib/review-platform/types"
import { formatDbTimestamp, parseDbTimestamp } from "@/lib/time"

const STAMP: Intl.DateTimeFormatOptions = Object.freeze({
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	month: "short",
})

const stamp = (at: string): string => parseDbTimestamp(at).toLocaleString("en-US", STAMP)

const kindOf = (kind: string): UnifiedNoteKind => (isUnifiedNoteKind(kind) ? kind : "note")
/** An approval's T2 notes, open ones first and newest first within each. */
export async function unifiedNotesFor(reviewId: string, viewerId: string): Promise<UnifiedNote[]> {
	const rows = await db.orm.public.UnifiedNote.where({ reviewId })
		.include("author", author => author.select("displayName", "name"))
		.orderBy(note => note.createdAt.desc())
		.all()
	const resolverIds = [...new Set(rows.flatMap(row => (row.resolvedById ? [row.resolvedById] : [])))]
	const resolvers =
		resolverIds.length === 0
			? []
			: await db.orm.public.User.where(user => user.id.in(resolverIds))
					.select("displayName", "id", "name")
					.all()
	const resolverName = new Map(resolvers.map(user => [user.id, displayName(user, "An admin")]))
	const notes = rows.map(
		(row): UnifiedNote => ({
			authorName: displayName(row.author, "An admin"),
			body: row.body,
			createdAt: stamp(row.createdAt),
			id: row.id,
			kind: kindOf(row.kind),
			mine: row.authorId === viewerId,
			resolved: row.resolvedAt
				? { at: stamp(row.resolvedAt), by: resolverName.get(row.resolvedById ?? "") ?? "An admin" }
				: null,
		}),
	)
	return [...notes.filter(note => !note.resolved), ...notes.filter(note => note.resolved)]
}

/** The kinds of each approval's open notes, for the T2 queue's tags. */
export async function openNoteKinds(reviewIds: readonly string[]): Promise<Map<string, UnifiedNoteKind[]>> {
	if (reviewIds.length === 0) return new Map()
	const rows = await db.orm.public.UnifiedNote.where({ resolvedAt: null })
		.where(note => note.reviewId.in([...reviewIds]))
		.select("kind", "reviewId")
		.all()
	const kinds = new Map<string, UnifiedNoteKind[]>()
	for (const row of rows) {
		const kind = kindOf(row.kind)
		const list = kinds.get(row.reviewId) ?? []
		if (!list.includes(kind)) list.push(kind)
		kinds.set(row.reviewId, list)
	}
	return kinds
}

/** T2 is closed to an admin on their own project, and its notes with it: one could otherwise clear a colleague's caution about their own work. */
async function refuseOwnApproval(reviewId: string, adminId: string): Promise<void> {
	const review = await db.orm.public.SubmissionReview.whereUnique({ id: reviewId })
		.select("id")
		.include("submission", handIn => handIn.select("id").include("themeProject", project => project.select("userId")))
		.first()
	if (review?.submission?.themeProject?.userId === adminId)
		throw new HttpError("FORBIDDEN", "You can't change the T2 notes on your own project")
}

/** Leave a note on an approval that is a standing website approval. */
export async function addUnifiedNote(
	reviewId: string,
	authorId: string,
	input: { body: string; kind: UnifiedNoteKind },
): Promise<{ id: string }> {
	const review = await db.orm.public.SubmissionReview.whereUnique({ id: reviewId }).select("id", "invalidated").first()
	if (!review || review.invalidated) throw new HttpError("NOT_FOUND", "No such approval")
	await refuseOwnApproval(reviewId, authorId)
	const note = await db.orm.public.UnifiedNote.create({
		authorId,
		body: input.body,
		kind: input.kind,
		reviewId,
	})
	return { id: note.id }
}

/** Mark a note done, or open it again. */
export async function setUnifiedNoteResolved(id: string, userId: string, resolved: boolean): Promise<void> {
	const note = await db.orm.public.UnifiedNote.whereUnique({ id }).select("reviewId").first()
	if (!note) throw new HttpError("NOT_FOUND", "No such note")
	await refuseOwnApproval(note.reviewId, userId)
	await db.orm.public.UnifiedNote.where({ id }).updateFirst(
		resolved
			? { resolvedAt: formatDbTimestamp(new Date()), resolvedById: userId }
			: { resolvedAt: null, resolvedById: null },
	)
}

/** Delete a note. Only its author may. */
export async function deleteUnifiedNote(id: string, userId: string): Promise<void> {
	const note = await db.orm.public.UnifiedNote.whereUnique({ id }).select("authorId").first()
	if (!note) throw new HttpError("NOT_FOUND", "No such note")
	if (note.authorId !== userId) throw new HttpError("FORBIDDEN", "Only the admin who wrote a note can delete it")
	await db.orm.public.UnifiedNote.where({ id }).deleteFirst()
}
