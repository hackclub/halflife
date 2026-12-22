import { readFile } from "node:fs/promises"
import { or } from "@prisma/orm-postgres/orm-client"
import { z } from "zod"
import { HcbGrantCardStatus, Phase, PhaseStatus, ReviewResult } from "../src/lib/enums"
import { HttpError } from "../src/lib/errors"
import { phaseStatusUpdate, statusFor } from "../src/lib/phase"
import db, { type DbOrTx } from "../src/lib/prisma8"
import { finalizeReview } from "../src/lib/review-finalize"
import { publishReviewDecision } from "../src/lib/review-publish"
import { unapproveInTransaction } from "../src/lib/review-reversal"
import { formatDbTimestamp, parseDbTimestamp } from "../src/lib/time"

/**
 * Reject every project phase on a Hackatime account whose trust level is red (convicted).
 *
 * The red list comes from Hackatime's admin API (`GET /api/admin/v1/banned_users`, which needs an admin API key with `users:read`). Each entry is matched to a Half Life user by Hackatime id (`User.hackatimeUserId`) or by email. Nothing is sent to Hackatime per user.
 *
 * For each matched user's projects, in build-then-design order:
 *
 * - **In review, with its hand-in open:** rejected.
 * - **Approved, and not in unified** (the standing approval has no `unifiedApprovedAt`): the approval is taken back, its coins removed and any grant already sent kept, the way `void-reviewer` takes one back. The phase is then requeued on its hand-in and rejected.
 * - **Approved, and in unified:** left alone.
 * - **Update requested:** the last hand-in is reopened, its return is superseded, and the phase is rejected. This overrides the earlier decision.
 *
 * A design is never touched while its build is still approved or in review, because an un-approved design cannot stand under a build. A rejection that commits is published like a console rejection unless `--silent` is passed. The maker's note links to fraud.hackclub.com and asks them to open a ticket in #half-life-help once unbanned.
 *
 * Dry run by default. `bun --conditions=react-server scripts/reject-banned-projects.ts --hackatime-key-file <file> [--commit --admin <email>] [--silent] [--red-list <json>]`. `--red-list` reads a saved `banned_users` response instead of calling Hackatime, for tests. Run `--commit` only where DATABASE_URL points at production.
 */

const commit = process.argv.includes("--commit")
const silent = process.argv.includes("--silent")
const argOf = (name: string): string | undefined => {
	const at = process.argv.indexOf(name)
	return at === -1 ? undefined : process.argv[at + 1]
}

const HACKATIME_BASE = process.env.HACKATIME_API_BASE ?? "https://hackatime.hackclub.com"
const PAGE = 1000
const REASON = "Hackatime trust level is red"

/** The note a maker reads on a rejection. */
const noteFor = (takenBack: boolean): string =>
	[
		takenBack
			? "Your earlier approval of this project has been taken back, and any coins from it have been removed."
			: null,
		"Your account is banned from Hackatime, and we're unable to accept submissions from Hackatime-banned users at this time, regardless of whether your project tracked time with Hackatime. Once your account is unbanned, open a ticket in #half-life-help so we can take another look at your project. See https://fraud.hackclub.com for more information.",
	]
		.filter((line): line is string => line !== null)
		.join(" ")

const RedPage = z.object({
	banned_users: z.array(
		z.object({ email: z.string().nullable(), id: z.union([z.number(), z.string()]), username: z.string().nullable() }),
	),
})
type RedAccount = z.infer<typeof RedPage>["banned_users"][number]

interface Holder {
	email: string
	hackatimeUserId: string | null
	id: string
	name: string | null
}

interface Admin {
	email: string
	id: string
	name: string
}

interface Item {
	holder: Holder
	phase: Phase
	projectId: string
	title: string
}

/** The standing hand-in and decision on a phase: the latest submission, and its latest standing review. */
async function standingFor(themeProjectId: string, phase: Phase) {
	const latest = await db.orm.public.PhaseSubmission.where({ phase, themeProjectId })
		.orderBy(row => row.createdAt.desc())
		.select("id", "resolvedAt", "resolvedResult")
		.first()
	if (!latest) return null
	const review = await db.orm.public.SubmissionReview.where({ invalidated: false, submissionId: latest.id })
		.orderBy(row => row.createdAt.desc())
		.select("id", "result", "unifiedApprovedAt")
		.first()
	return { latest, review }
}

/** True when the design's grant has gone out, so the un-approval must keep it. Same test as `void-reviewer`. */
async function grantWentOut(tx: DbOrTx, themeProjectId: string): Promise<boolean> {
	const card = await tx.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId })
		.where(row => row.supersededAt.isNull())
		.where(row => row.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS, HcbGrantCardStatus.RETURNED]))
		.select("id")
		.first()
	if (card) return true
	const topUp = await tx.orm.public.HcbGrantTopUp.where({ phase: Phase.DESIGN, themeProjectId })
		.where(row => or(row.sentAt.isNotNull(), row.transactionId.isNotNull()))
		.select("id")
		.first()
	if (topUp) return true
	const exported = await tx.orm.public.HcbCardGrantExportRow.where({ themeProjectId })
		.where(row => row.supersededAt.isNull())
		.select("id")
		.first()
	return Boolean(exported)
}

async function findAdmin(key: string): Promise<Admin> {
	const user = await db.orm.public.User.where(row => or(row.email.eq(key), row.id.eq(key)))
		.select("email", "id", "name")
		.first()
	if (!user) throw new Error(`no user ${key}`)
	return { email: user.email, id: user.id, name: user.name ?? "Admin" }
}

/** Every account on Hackatime's red list. Reads a saved response with `--red-list`, otherwise pages the admin API. */
async function redAccounts(): Promise<RedAccount[]> {
	const saved = argOf("--red-list")
	if (saved) return RedPage.parse(JSON.parse(await readFile(saved, "utf8"))).banned_users

	const keyFile = argOf("--hackatime-key-file")
	if (!keyFile) throw new Error("--hackatime-key-file <file> is required (or --red-list <json>)")
	const key = (await readFile(keyFile, "utf8")).trim()
	const all: RedAccount[] = []
	for (let offset = 0; ; offset += PAGE) {
		const res = await fetch(`${HACKATIME_BASE}/api/admin/v1/banned_users?limit=${PAGE}&offset=${offset}`, {
			headers: { Authorization: `Bearer ${key}` },
		})
		if (!res.ok) throw new Error(`Hackatime banned_users answered HTTP ${res.status}`)
		const page = RedPage.parse(await res.json()).banned_users
		all.push(...page)
		if (page.length < PAGE) return all
	}
}

/** Half Life users who are on the red list, by Hackatime id or by email. */
async function matchHolders(red: RedAccount[]): Promise<Holder[]> {
	const ids = new Set(red.map(account => String(account.id)))
	const emails = new Set(red.flatMap(account => (account.email ? [account.email.toLowerCase()] : [])))
	const users = await db.orm.public.User.select("email", "hackatimeUserId", "id", "name").all()
	const matched = users.filter(
		user => (user.hackatimeUserId !== null && ids.has(user.hackatimeUserId)) || emails.has(user.email.toLowerCase()),
	)
	// Printed so an email-only match, the broader of the two, can be checked by eye before a commit.
	for (const user of matched) {
		const byId = user.hackatimeUserId !== null && ids.has(user.hackatimeUserId)
		console.log(`  match     ${user.email}  ${byId ? "by Hackatime id" : "by email only"}`)
	}
	return matched
}

const NEEDS_DECISION = new Set<PhaseStatus>([PhaseStatus.in_review, PhaseStatus.approved, PhaseStatus.update_requested])

/** Every phase that might need a decision, in build-then-design order per project. `decide` reads each one again before acting. */
async function survey(holders: Holder[]): Promise<Item[]> {
	const items: Item[] = []
	for (const holder of holders) {
		const projects = await db.orm.public.ThemeProject.where({ deletedAt: null, userId: holder.id })
			.select("buildStatus", "designStatus", "id", "title")
			.all()
		for (const project of projects)
			for (const phase of [Phase.BUILD, Phase.DESIGN])
				if (NEEDS_DECISION.has(statusFor(project, phase)))
					items.push({ holder, phase, projectId: project.id, title: project.title ?? "(untitled)" })
	}
	return items
}

type Decision =
	{ kind: "reject"; requeue: boolean; submissionId: string; takeBack: boolean } | { kind: "leave"; why: string }

/** What happens to one phase, read from the database as it stands. */
async function decide(item: Item, settled: Set<string>): Promise<Decision> {
	const project = await db.orm.public.ThemeProject.whereUnique({ id: item.projectId })
		.select("buildStatus", "designStatus")
		.first()
	if (!project) return { kind: "leave", why: "project gone" }
	const status = statusFor(project, item.phase)

	// An un-approved design cannot stand under a build that is still approved or in review. The build is decided first, so it is settled by the time the design is read.
	if (item.phase === Phase.DESIGN) {
		const { buildStatus } = project
		const buildHolds =
			(buildStatus === PhaseStatus.approved || buildStatus === PhaseStatus.in_review)
			&& !settled.has(`${item.projectId}:${Phase.BUILD}`)
		if (buildHolds) return { kind: "leave", why: "its build is still approved or in review" }
	}

	const standing = await standingFor(item.projectId, item.phase)
	if (!standing) return { kind: "leave", why: "no hand-in" }

	if (status === PhaseStatus.in_review) {
		if (standing.latest.resolvedAt) return { kind: "leave", why: "in review with no open hand-in" }
		return { kind: "reject", requeue: false, submissionId: standing.latest.id, takeBack: false }
	}
	if (status === PhaseStatus.approved) {
		if (standing.review?.unifiedApprovedAt) return { kind: "leave", why: "approved and in unified" }
		return { kind: "reject", requeue: true, submissionId: standing.latest.id, takeBack: true }
	}
	if (status === PhaseStatus.update_requested)
		return { kind: "reject", requeue: true, submissionId: standing.latest.id, takeBack: false }
	return { kind: "leave", why: `phase is ${status}` }
}

/**
 * Take an approval back (when it is approved) and put the phase on its hand-in again, in one transaction.
 *
 * The standing review is invalidated rather than deleted, so the history stays readable. An expired or absent claim is not a blocker; a live claim by another reviewer is checked before this runs.
 */
const requeue = (item: Item, submissionId: string, takeBack: boolean, admin: Admin): Promise<number> =>
	db.transaction(async tx => {
		let unrecovered = 0
		if (takeBack) {
			const grant = item.phase === Phase.DESIGN && (await grantWentOut(tx, item.projectId))
			unrecovered = await unapproveInTransaction(
				tx,
				item.projectId,
				item.phase,
				admin.id,
				REASON,
				grant ? { grant: "keep" } : {},
			)
		}
		const now = formatDbTimestamp(new Date())
		await tx.orm.public.SubmissionReview.where({ invalidated: false, submissionId }).updateAll({
			invalidated: true,
			invalidatedAt: now,
		})
		await tx.orm.public.PhaseSubmission.where({ id: submissionId }).updateFirst({
			resolvedAt: null,
			resolvedResult: null,
		})
		const moved = await tx.orm.public.ThemeProject.where({ id: item.projectId })
			.where(row =>
				item.phase === Phase.DESIGN
					? row.designStatus.eq(PhaseStatus.update_requested)
					: row.buildStatus.eq(PhaseStatus.update_requested),
			)
			.updateAndCount(phaseStatusUpdate(item.phase, PhaseStatus.in_review))
		if (moved !== 1) throw new Error("the phase moved while it was being requeued")
		return unrecovered
	})

/** A live claim by another reviewer blocks the rejection; it is checked before anything is changed. */
async function claimedByOther(submissionId: string, adminId: string): Promise<boolean> {
	const claim = await db.orm.public.ReviewClaim.where({ submissionId }).select("expiresAt", "reviewerId").first()
	if (!claim || claim.reviewerId === adminId) return false
	return parseDbTimestamp(claim.expiresAt) > new Date()
}

async function main(): Promise<void> {
	const adminKey = argOf("--admin")
	if (commit && !adminKey) throw new Error("--admin <email|id> is required with --commit")
	const admin = adminKey ? await findAdmin(adminKey) : null

	const red = await redAccounts()
	const holders = await matchHolders(red)
	console.log(`${red.length} red accounts on Hackatime, ${holders.length} matched to Half Life users`)

	const items = await survey(holders)
	const settled = new Set<string>()
	let rejected = 0
	let tookBack = 0
	let unrecoveredCoins = 0
	let leftCount = 0

	for (const item of items) {
		const decision = await decide(item, settled)
		const label = `${item.holder.email}  ${item.title}  ${item.phase}`
		if (decision.kind === "leave") {
			leftCount++
			console.log(`  left      ${label}: ${decision.why}`)
			continue
		}
		const verb = decision.takeBack ? "take back and reject" : "reject"
		if (!commit || !admin) {
			settled.add(`${item.projectId}:${item.phase}`)
			console.log(`  would ${verb}  ${label}`)
			continue
		}
		if (await claimedByOther(decision.submissionId, admin.id)) {
			leftCount++
			console.log(`  skipped   ${label}: another reviewer holds the claim`)
			continue
		}

		const takenBack = decision.takeBack
		try {
			if (decision.requeue) {
				const unrecovered = await requeue(item, decision.submissionId, takenBack, admin)
				unrecoveredCoins += unrecovered
			}
			if (takenBack) tookBack++
		} catch (err) {
			console.log(`  failed    ${label}: ${err instanceof Error ? err.message : String(err)}`)
			continue
		}

		const feedback = noteFor(takenBack)
		try {
			const outcome = await finalizeReview({
				feedback,
				reason: `Rejected by the Hackatime red-trust sweep. Decided by ${admin.email}.`,
				result: ReviewResult.REJECTED,
				reviewerEmail: admin.email,
				reviewerId: admin.id,
				reviewerName: admin.name,
				submissionId: decision.submissionId,
			})
			rejected++
			console.log(`  rejected  ${label}${takenBack ? " (approval taken back first)" : ""}`)
			settled.add(`${item.projectId}:${item.phase}`)
			if (silent) continue
			await publishReviewDecision(outcome, {
				deflationReason: null,
				feedback,
				justification: null,
				reason: null,
				reviewerEmail: admin.email,
			}).catch(err => console.error(`[reject-banned] publishing ${item.projectId} failed:`, err))
		} catch (err) {
			// The phase was requeued and not decided: it is in review on its hand-in, so a reviewer can still decide it.
			const message = err instanceof HttpError ? err.message : String(err)
			console.log(`  stuck     ${label}: requeued but not rejected (${message})`)
		}
	}

	if (commit)
		console.log(
			`${rejected} rejected, ${tookBack} approval(s) taken back, ${unrecoveredCoins} coin(s) could not be taken back, ${leftCount} left`,
		)
	else console.log(`Dry run: ${items.length} phase(s) considered, nothing changed. Re-run with --commit to act.`)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exit(1)
} finally {
	await db.close()
}
