import "server-only"
import { AuditAction, logAuditTx } from "@/lib/audit"
import { MAX_WARMUP_PROJECTS } from "@/lib/config/program"
import { HoursSource, type Phase, PhaseStatus, Theme } from "@/lib/enums"
import type { JsonObject } from "@/lib/json"
import { lockKey } from "@/lib/locks"
import { payoutBlockFor } from "@/lib/moderation"
import db, { type DbOrTx } from "@/lib/prisma8"
import { effectiveDateFor } from "@/lib/program"
import { escapeLikePattern } from "@/lib/text"
import { formatDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

const IMPORT_ACTION = AuditAction.ADMIN_IMPORT_AIRTABLE_PROJECT

export interface ImportActor {
	email: string | null
	id: string
}

type Creates = typeof db.orm.public
type ProjectCells = Omit<
	Parameters<Creates["ThemeProject"]["create"]>[0],
	"buildStatus" | "createdAt" | "designStatus" | "namedAt" | "theme" | "user" | "userId"
>
type NewUserCells = Omit<Parameters<Creates["User"]["create"]>[0], "email" | "emailVerified" | "joinedProgramAt">

/** One imported row, already parsed and sanitized: the project it becomes and everything filed with it. */
export interface WarmupRow {
	/** Refuse a maker who already holds the most warm-up projects the site allows. */
	capped: boolean
	createdAt: Date
	email: string
	/** Written with the project, for a source that has more to record than the import itself. */
	logAlso?(tx: DbOrTx, themeProjectId: string): Promise<void>
	/** What the import's audit row says beside the source id. */
	metadata: JsonObject
	/** Set on the account only when this row is what creates it. */
	newUser?: NewUserCells
	phase: Phase
	project: ProjectCells
	sessions: { content: string | null; createdAt: Date; hours: number; title: string }[]
	/** The id that makes this row one project however often it is imported, under the metadata key it is recorded as. */
	source: { id: string; key: "airtableRecordId" | "macondoProjectId" }
	submittedAt: Date
}

export type WarmupFiled =
	| { createdUser: boolean; status: "imported"; themeProjectId: string; userId: string }
	| { status: "already_imported"; themeProjectId: string }
	| { reason: string; status: "refused" }

/** Source id → the project it was imported as, for one kind of import. */
export async function importedSources(client: DbOrTx, key: WarmupRow["source"]["key"]): Promise<Map<string, string>> {
	const rows = await client.orm.public.AuditLog.where({ action: IMPORT_ACTION }).select("metadata", "targetId").all()
	const out = new Map<string, string>()
	for (const { metadata, targetId } of rows) {
		const id = isRecord(metadata) ? metadata[key] : undefined
		if (targetId && typeof id === "string") out.set(id, targetId)
	}
	return out
}

/**
 * How many of a maker's warm-up projects count towards `MAX_WARMUP_PROJECTS`.
 *
 * The cap bounds parts money. A Macondo import is a finished build, which never carries a grant, so it does not take a place; an Airtable one can be a design, so it does.
 */
export async function cappedWarmupCount(tx: DbOrTx, userId: string): Promise<number> {
	const projects = await tx.orm.public.ThemeProject.where({ deletedAt: null, theme: Theme.WARMUP, userId })
		.select("id")
		.all()
	if (projects.length === 0) return 0
	const imports = await tx.orm.public.AuditLog.where({ action: IMPORT_ACTION })
		.where(row => row.targetId.in(projects.map(project => project.id)))
		.select("metadata", "targetId")
		.all()
	const macondo = new Set(
		imports.filter(row => isRecord(row.metadata) && "macondoProjectId" in row.metadata).map(row => row.targetId),
	)
	return projects.filter(project => !macondo.has(project.id)).length
}

/**
 * File one imported row as a warm-up project: the account if there is none, the project, its entries, its hand-in and the audit row that marks the row as imported, all or nothing.
 *
 * Warm-up projects hold no unique slot per maker, so nothing in the schema stops a second copy. The locks do: on the email, so two rows for one maker cannot both create the account, and on the source id, under which "not imported yet" is read again, because the caller's own read is as old as its run. A cover copy or any other outside call belongs after this returns.
 */
export function fileWarmupProject(row: WarmupRow, actor: ImportActor, programTimezone: string): Promise<WarmupFiled> {
	const { phase, source } = row
	return db.transaction(async tx => {
		await lockKey(tx, `warmup-import:${row.email}`)
		await lockKey(tx, `warmup-import-source:${source.key}:${source.id}`)

		const raced = (await importedSources(tx, source.key)).get(source.id)
		if (raced !== undefined) return { status: "already_imported" as const, themeProjectId: raced }

		const existing = await tx.orm.public.User.where(user => user.email.ilike(escapeLikePattern(row.email)))
			.select("id")
			.first()
		const { id: userId } =
			existing
			?? (await tx.orm.public.User.create({
				...row.newUser,
				email: row.email,
				emailVerified: false,
				joinedProgramAt: formatDbTimestamp(row.createdAt),
			}))

		// The same gates a project gets on the site: a bad row must not file a project for a banned account or, where the cap applies, push a maker past the limit that bounds the pre-season parts money.
		const block = await payoutBlockFor(tx, userId)
		if (block) return { reason: block, status: "refused" as const }
		if (row.capped && (await cappedWarmupCount(tx, userId)) >= MAX_WARMUP_PROJECTS)
			return { reason: `already has ${MAX_WARMUP_PROJECTS} warm-up projects`, status: "refused" as const }

		const createdAt = formatDbTimestamp(row.createdAt)
		const project = await tx.orm.public.ThemeProject.create({
			...row.project,
			...(phase === "DESIGN" ? { designStatus: PhaseStatus.in_review } : { buildStatus: PhaseStatus.in_review }),
			createdAt,
			namedAt: createdAt,
			theme: Theme.WARMUP,
			userId,
		})
		for (const session of row.sessions)
			await tx.orm.public.WorkSession.create({
				content: session.content,
				createdAt: formatDbTimestamp(session.createdAt),
				effectiveDate: effectiveDateFor(session.createdAt, programTimezone),
				hoursClaimed: session.hours,
				hoursSource: HoursSource.MANUAL,
				phase,
				themeProjectId: project.id,
				title: session.title,
				weekNumber: 0,
			})
		await tx.orm.public.PhaseSubmission.create({
			createdAt: formatDbTimestamp(row.submittedAt),
			onTime: false,
			phase,
			scheduledWeek: 0,
			submittedInWeek: 0,
			themeProjectId: project.id,
		})
		await row.logAlso?.(tx, project.id)
		await logAuditTx(tx, {
			action: IMPORT_ACTION,
			actorEmail: actor.email,
			actorId: actor.id,
			metadata: { ...row.metadata, createdUser: !existing, email: row.email, [source.key]: source.id },
			targetId: project.id,
			targetType: "ThemeProject",
		})
		return { createdUser: !existing, status: "imported" as const, themeProjectId: project.id, userId }
	})
}
