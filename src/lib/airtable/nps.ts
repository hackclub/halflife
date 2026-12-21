import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import { cachedAirtableWalk } from "@/lib/airtable/cache"
import {
	type AirtableConfig,
	AirtableListSchema,
	type AirtableRecord,
	AirtableUpsertSchema,
	airtableFetch,
	airtablePages,
	escapeAirtableValue,
	getAirtableConfig,
	withRateLimitRetry,
} from "@/lib/airtable/client"
import { fieldKey, formulaRef, NPS_RESPONSES } from "@/lib/airtable/schema"
import { Role } from "@/lib/enums"
import {
	CURRENT_NPS_ROUND,
	type DatedNpsScore,
	hasUsedSite,
	isWithinFirstDay,
	type NpsRound,
	type NpsSummary,
	npsRoundKey,
	npsRoundLabel,
	npsStateOf,
	summariseNps,
	summariseRecentNps,
} from "@/lib/nps"
import { getUserRoles, hasRole } from "@/lib/permissions"
import db from "@/lib/prisma8"
import type { NpsTextsSubmit } from "@/lib/schemas/nps"
import { parseDbTimestamp } from "@/lib/time"

const NPS = NPS_RESPONSES.fields

/** One round's score over everything it has collected, with the last ten days' answers summarised the same way beside it. Both come from the one walk below, so the two figures can never disagree about which answers exist. */
export interface ProgrammeNpsSummary extends NpsSummary {
	/** The same score over answers given in the last ten days. Answers with no usable "Answered at" date count towards the whole-history score above but not towards this one. */
	recent: NpsSummary
}

/**
 * One round's Net Promoter Score, from the NPS Responses table.
 *
 * Null means "cannot answer" rather than "nobody has answered": an unconfigured or unreachable Airtable, or a table that is missing. A broken read should leave the panel saying it is unavailable, not take the overview down with it.
 *
 * Cached for a minute by `cachedAirtableWalk`, so opening the overview repeatedly does not walk the table on every load.
 */
const roundWalks: { [_ in NpsRound]: () => Promise<ProgrammeNpsSummary | null> } = {
	1: cachedAirtableWalk(config => walkRoundScores(config, 1)),
	2: cachedAirtableWalk(config => walkRoundScores(config, 2)),
	3: cachedAirtableWalk(config => walkRoundScores(config, 3)),
}

export const getProgrammeNps = (round: NpsRound): Promise<ProgrammeNpsSummary | null> => roundWalks[round]()

async function walkRoundScores(config: AirtableConfig, round: NpsRound): Promise<ProgrammeNpsSummary | null> {
	const scoreField = fieldKey(NPS.score)
	const answeredField = fieldKey(NPS.answeredAt)
	const filter = `AND(${formulaRef(NPS.round)}='${escapeAirtableValue(npsRoundLabel(round))}',NOT(${formulaRef(NPS.score)} = BLANK()))`
	try {
		const answers: DatedNpsScore[] = []
		for await (const page of airtablePages(config, NPS_RESPONSES.tableId, {
			fields: [scoreField, answeredField],
			filterByFormula: filter,
			operation: "getProgrammeNps",
		}))
			for (const record of page) {
				const score = record.fields[scoreField]
				if (typeof score !== "number") continue
				const answeredAt = record.fields[answeredField]
				answers.push({ answeredAt: typeof answeredAt === "string" ? new Date(answeredAt) : null, score })
			}
		return {
			...summariseNps(answers.map(answer => answer.score)),
			recent: summariseRecentNps(answers, new Date()),
		}
	} catch (err) {
		console.warn(`[nps] could not read ${npsRoundLabel(round)}'s scores:`, err)
		return null
	}
}

async function userEmail(userId: string): Promise<string | null> {
	const user = await db.orm.public.User.whereUnique({ id: userId }).select("email").first()
	return user?.email?.trim().toLowerCase() || null
}

/** Whether the account is still inside its first day, when the prompt is held back. A missing account is not new, so the rest of the read decides. */
async function joinedWithinDay(userId: string): Promise<boolean> {
	const user = await db.orm.public.User.whereUnique({ id: userId }).select("createdAt").first()
	return user ? isWithinFirstDay(parseDbTimestamp(user.createdAt), new Date()) : false
}

/**
 * Whether the account has done anything on Half Life yet: a journal session, a hand-in, or a posted reel.
 *
 * Account age was the only gate before, and it let through everyone who signed up, finished setup, and never journalled – then scored a programme they had not used, behind a modal they could not dismiss. Onboarding completion deliberately does not count: the first devlog is the first use the prompt has anything to ask about.
 */
async function hasUsedHalfLife(userId: string): Promise<boolean> {
	const [foundSession, foundSubmission, foundPost] = await Promise.all([
		db.orm.public.WorkSession.where({ deletedAt: null })
			.where(session =>
				session.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))),
			)
			.select("id")
			.first(),
		db.orm.public.PhaseSubmission.where(submission =>
			submission.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))),
		)
			.select("id")
			.first(),
		db.orm.public.Post.where({ deletedAt: null, userId }).select("id").first(),
	])
	return hasUsedSite({
		posts: foundPost !== null && foundPost !== undefined,
		sessions: foundSession !== null && foundSession !== undefined,
		submissions: foundSubmission !== null && foundSubmission !== undefined,
	})
}

/** Whether the account is an admin, who is staff walking the trail rather than a participant, so the prompt is held back for them. */
async function isAdmin(userId: string): Promise<boolean> {
	return hasRole(await getUserRoles(userId), Role.ADMIN)
}

/** The caller's row for the current round, found by its key. */
async function findRoundRow(config: AirtableConfig, userId: string): Promise<AirtableRecord | null> {
	const key = npsRoundKey(CURRENT_NPS_ROUND, userId)
	const page = await withRateLimitRetry("findNpsRow", () =>
		airtableFetch(
			AirtableListSchema,
			config,
			`${encodeURIComponent(NPS_RESPONSES.tableId)}?maxRecords=1&filterByFormula=${encodeURIComponent(`${formulaRef(NPS.key)}='${escapeAirtableValue(key)}'`)}`,
		),
	)
	return page.records[0] ?? null
}

export type NpsState = ReturnType<typeof npsStateOf> | { skipped: string }

/**
 * Where the caller stands in the current round. The score gates the dashboard, and the corner card offers the texts until one of them is saved.
 *
 * Earlier rounds are not read, so someone who answered Round 1 is asked this round like everyone else. Skipped rather than blocking when Airtable is unconfigured or unreachable, so a broken table never parks anyone behind a form that cannot save. An account that joined less than a day ago is skipped too, and so is one that has not used the site yet (no session, hand-in or post), however old it is. Admins are never asked, so staff testing the trail do not answer for participants.
 */
export async function readNpsState(userId: string): Promise<NpsState> {
	if (await isAdmin(userId)) return { skipped: "admin" }
	if (await joinedWithinDay(userId)) return { skipped: "new_account" }
	const config = getAirtableConfig()
	if (!config) return { skipped: "not_configured" }
	if (!(await hasUsedHalfLife(userId))) return { skipped: "not_started" }
	try {
		const row = await findRoundRow(config, userId)
		if (!row) return npsStateOf(null)
		return npsStateOf({
			answeredAt: row.fields[fieldKey(NPS.answeredAt)],
			howDoingWell: row.fields[fieldKey(NPS.howDoingWell)],
			howImprove: row.fields[fieldKey(NPS.howImprove)],
			score: row.fields[fieldKey(NPS.score)],
		})
	} catch (err) {
		console.warn("[nps] could not read the caller's answer:", err)
		return { skipped: "unavailable" }
	}
}

type SaveResult = { updated: boolean } | { skipped: string }

/**
 * Upsert the caller's row for the current round. The key makes a repeat save update the same row rather than add one, and only the fields passed are written, so a text save never clears the score.
 */
async function saveAnswer(userId: string, fields: { [_: string]: unknown }, operation: string): Promise<SaveResult> {
	const config = getAirtableConfig()
	if (!config) return { skipped: "not_configured" }
	const email = await userEmail(userId)
	const record = {
		[fieldKey(NPS.key)]: npsRoundKey(CURRENT_NPS_ROUND, userId),
		[fieldKey(NPS.round)]: npsRoundLabel(CURRENT_NPS_ROUND),
		[fieldKey(NPS.source)]: "App",
		[fieldKey(NPS.userId)]: userId,
		...(email ? { [fieldKey(NPS.email)]: email } : {}),
		...fields,
	}
	await withRateLimitRetry(operation, () =>
		airtableFetch(AirtableUpsertSchema, config, encodeURIComponent(NPS_RESPONSES.tableId), {
			body: JSON.stringify({
				performUpsert: { fieldsToMergeOn: [fieldKey(NPS.key)] },
				records: [{ fields: record }],
				typecast: false,
			}),
			method: "PATCH",
		}),
	)
	return { updated: true }
}

/** Save the score – the blocking first step. The time it is saved becomes the answer's "Answered at". */
export const writeNpsScore = (userId: string, score: number): Promise<SaveResult> =>
	saveAnswer(
		userId,
		{ [fieldKey(NPS.score)]: score, [fieldKey(NPS.answeredAt)]: new Date().toISOString() },
		"updateNpsScore",
	)

/** Save the follow-up texts and any revised score. Blank answers are dropped, so an all-empty submit is a successful no-op. */
export function writeNpsTexts(userId: string, values: NpsTextsSubmit): Promise<SaveResult> {
	const fields: { [_: string]: unknown } = {}
	const doingWell = values.howDoingWell?.trim()
	if (doingWell) fields[fieldKey(NPS.howDoingWell)] = doingWell
	const improve = values.howImprove?.trim()
	if (improve) fields[fieldKey(NPS.howImprove)] = improve
	const hear = values.howHear?.trim()
	if (hear) fields[fieldKey(NPS.howHear)] = hear
	if (values.howLikelyRecommend !== undefined) fields[fieldKey(NPS.score)] = values.howLikelyRecommend
	if (Object.keys(fields).length === 0) return Promise.resolve({ updated: true })
	return saveAnswer(userId, fields, "updateNpsTexts")
}
