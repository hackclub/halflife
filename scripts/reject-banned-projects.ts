import { or } from "@prisma/orm-postgres/orm-client"
import { Phase, PhaseStatus, ReviewResult } from "../src/lib/enums"
import { HttpError } from "../src/lib/errors"
import { statusFor } from "../src/lib/phase"
import db from "../src/lib/prisma8"
import { finalizeReview } from "../src/lib/review-finalize"
import { publishReviewDecision } from "../src/lib/review-publish"

/**
 * Reject every phase a banned account still has awaiting a decision.
 *
 * A ban stops the account signing in, but it does not decide the projects it holds, so a hand-in that was waiting for a reviewer stays in the queue. This sweep rejects each of those through `finalizeReview`, the same path a reviewer's rejection takes, so the review row, the audit entry and the claim handling all happen as they would for a reviewer.
 *
 * Only a phase that is in review with its hand-in still open is rejected. Everything else is reported and left alone, because each needs a decision that is not a plain rejection:
 *
 * - An approved phase has paid out. Rejecting it would take its coins and grant back, which is the un-approve path and needs its own decision.
 * - An update-requested phase has no open hand-in, and there is no reviewer path to reject it without one.
 *
 * A rejection that commits is published the way a console rejection is: the Airtable row moves to Rejected and the maker is told on Slack and by the Loops email. `--silent` skips the publishing, so the row and the maker are left as they are.
 *
 * Dry run by default: it lists what would be rejected and what is left, and writes nothing. `bun --conditions=react-server scripts/reject-banned-projects.ts [--commit] [--silent] [--admin <email|id>]`. `--admin` names the reviewer of record and is required with `--commit`. Run it in production, where DATABASE_URL and the Airtable secrets point at the live data.
 */

const commit = process.argv.includes("--commit")
const silent = process.argv.includes("--silent")
const argOf = (name: string): string | undefined => {
	const at = process.argv.indexOf(name)
	return at === -1 ? undefined : process.argv[at + 1]
}

/** What the maker reads. It names the ban in plain words and never repeats the moderator's note. */
const MAKER_NOTE = "This submission has been rejected because the account it belongs to has been banned."

interface Account {
	banReason: string | null
	email: string
	id: string
	name: string | null
}

interface Held {
	account: Account
	phase: Phase
	projectId: string
	submissionId: string
	title: string
}

interface Left {
	account: Account
	phase: Phase
	reason: string
	title: string
}

async function findUser(key: string): Promise<Account & { name: string }> {
	const user = await db.orm.public.User.where(row => or(row.email.eq(key), row.id.eq(key)))
		.select("banReason", "email", "id", "name")
		.first()
	if (!user) throw new Error(`no user ${key}`)
	return { ...user, name: user.name ?? "Admin" }
}

/** Every banned account's phases that are awaiting a decision, split into those to reject and those to leave. */
async function survey(): Promise<{ held: Held[]; left: Left[] }> {
	const held: Held[] = []
	const left: Left[] = []
	const accounts = await db.orm.public.User.where(row => row.bannedAt.isNotNull())
		.select("banReason", "email", "id", "name")
		.all()

	for (const account of accounts) {
		const projects = await db.orm.public.ThemeProject.where({ deletedAt: null, userId: account.id })
			.select("buildStatus", "designStatus", "id", "title")
			.all()

		for (const project of projects) {
			const open = await db.orm.public.PhaseSubmission.where({ resolvedAt: null, themeProjectId: project.id })
				.select("id", "phase")
				.all()
			// Build first: a design is never rejected under a build still in review.
			for (const phase of [Phase.BUILD, Phase.DESIGN]) {
				const status = statusFor(project, phase)
				const title = project.title ?? "(untitled)"
				const submission = open.find(row => row.phase === phase)
				if (status === PhaseStatus.in_review && submission)
					held.push({ account, phase, projectId: project.id, submissionId: submission.id, title })
				else if (status === PhaseStatus.in_review)
					left.push({ account, phase, reason: "in review with no open hand-in", title })
				else if (status === PhaseStatus.approved)
					left.push({ account, phase, reason: "approved, so it has paid out", title })
				else if (status === PhaseStatus.update_requested)
					left.push({ account, phase, reason: "waiting on changes from the maker", title })
			}
		}
	}
	return { held, left }
}

async function main(): Promise<void> {
	const adminKey = argOf("--admin")
	if (commit && !adminKey) throw new Error("--admin <email|id> is required with --commit")
	const admin = adminKey ? await findUser(adminKey) : null

	const { held, left } = await survey()
	console.log(`${held.length} phase(s) in review on banned accounts, ${left.length} left for a decision`)
	for (const item of left)
		console.log(`  left      ${item.account.email}  ${item.title}  ${item.phase}: ${item.reason}`)
	for (const item of held)
		console.log(`  ${commit ? "reject" : "would reject"}  ${item.account.email}  ${item.title}  ${item.phase}`)

	if (!commit || !admin) {
		console.log("Dry run. Nothing was changed. Re-run with --commit --admin <email> to reject.")
		return
	}

	let rejected = 0
	for (const item of held) {
		const reason = `Rejected by the banned-account sweep. The account was banned${item.account.banReason ? ` for: ${item.account.banReason}` : ""}. Decided by ${admin.email}.`
		try {
			const outcome = await finalizeReview({
				feedback: MAKER_NOTE,
				reason,
				result: ReviewResult.REJECTED,
				reviewerEmail: admin.email,
				reviewerId: admin.id,
				reviewerName: admin.name,
				submissionId: item.submissionId,
			})
			rejected++
			console.log(`  rejected  ${item.account.email}  ${item.title}  ${item.phase}`)
			if (silent) continue
			await publishReviewDecision(outcome, {
				deflationReason: null,
				feedback: MAKER_NOTE,
				justification: null,
				reason,
				reviewerEmail: admin.email,
			}).catch(err => console.error(`[reject-banned] publishing ${item.projectId} failed:`, err))
		} catch (err) {
			if (!(err instanceof HttpError)) throw err
			console.log(`  skipped   ${item.account.email}  ${item.title}  ${item.phase}: ${err.message}`)
		}
	}
	console.log(`${rejected} of ${held.length} rejected`)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exit(1)
} finally {
	await db.close()
}
