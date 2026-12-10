import { hasBuildFailureWriteup, submissionReelKey } from "../src/lib/config/program"
import { Phase, PostStatus } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { parseDbTimestamp } from "../src/lib/time"

/**
 * Copy each legacy build's closing-reel video onto its hand-in.
 *
 * Builds used to hand in their demo as a published submission reel, and the unified row read the video back from that post. Builds now attach the video to the hand-in itself (`PhaseSubmission.demoVideoKey`), so this copies the reel belonging to each hand-in onto it: the newest published closing reel posted for that hand-in – after the project's previous build hand-in, and no later than this one. Copying the project's newest reel onto every hand-in instead would show an early, returned hand-in holding a video that did not exist when it was judged. Hand-ins with a failure write-up (a build that does not work yet) are left alone: they have no video by design. Hand-ins with neither may predate the reel requirement or have had their reel hidden or deleted; they are reported and left for an admin to chase.
 *
 * Read-only unless `--commit` is passed. Safe to run again: hand-ins already carrying a demo video are skipped.
 *
 * Run `bun run build-demo:backfill` (dry run), and `bun run build-demo:backfill -- --commit` to write.
 */

const commit = process.argv.includes("--commit")

async function main() {
	const submissions = await db.orm.public.PhaseSubmission.where({ phase: Phase.BUILD })
		.where(submission => submission.demoVideoKey.isNull())
		.orderBy(submission => submission.createdAt.asc())
		.select("createdAt", "failureHowToFix", "failureWhatBroke", "id", "notes", "themeProjectId")
		.include("themeProject", project => project.select("theme", "title", "userId"))
		.all()

	const plan: { demoVideoKey: string; id: string; title: string }[] = []
	let failures = 0
	let missing = 0
	// Submissions arrive in hand-in order (oldest first, across projects), so this is each project's previous
	// hand-in: the reel copied onto a hand-in must sit after it, or it is an earlier hand-in's video reused.
	const previousByProject = new Map<string, number>()

	for (const submission of submissions) {
		const handedInAt = parseDbTimestamp(submission.createdAt).getTime()
		const previousAt = previousByProject.get(submission.themeProjectId) ?? null
		previousByProject.set(submission.themeProjectId, handedInAt)

		if (hasBuildFailureWriteup(submission)) {
			failures += 1
			continue
		}
		const project = submission.themeProject
		if (!project) {
			missing += 1
			continue
		}
		const reels = await db.orm.public.Post.where({
			checkpointKey: submissionReelKey(submission.themeProjectId, project.theme, Phase.BUILD),
			deletedAt: null,
			status: PostStatus.PUBLISHED,
			userId: project.userId,
		})
			.orderBy(post => post.createdAt.desc())
			.select("createdAt", "objectKey")
			.all()
		const demoVideoKey =
			reels.find(reel => {
				const postedAt = parseDbTimestamp(reel.createdAt).getTime()
				return postedAt <= handedInAt && (previousAt === null || postedAt > previousAt)
			})?.objectKey ?? null
		if (!demoVideoKey) {
			missing += 1
			console.warn(`no demo video found for hand-in ${submission.id} ("${project.title}")`)
			continue
		}
		plan.push({ demoVideoKey, id: submission.id, title: project.title })
	}

	console.log(
		`${submissions.length} build hand-ins without a demo video: ${plan.length} to backfill, ${failures} failure write-ups, ${missing} with no video anywhere`,
	)
	for (const row of plan.slice(0, 5)) console.log(`  hand-in ${row.id} in "${row.title}"`)

	if (plan.length === 0) return
	if (!commit) {
		console.log("\ndry run; pass --commit to write")
		return
	}

	for (const row of plan)
		await db.orm.public.PhaseSubmission.where({ id: row.id }).update({ demoVideoKey: row.demoVideoKey })
	console.log(`updated ${plan.length} hand-ins`)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exit(1)
} finally {
	await db.close()
}
