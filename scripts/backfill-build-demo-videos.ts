import { BUILD_WRITEUP_MIN_CHARS } from "../src/lib/config/program"
import { Phase } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { buildDemoObjectKey } from "../src/lib/reel-gate"

/**
 * Copy each legacy build's closing-reel video onto its hand-in.
 *
 * Builds used to hand in their demo as a published submission reel, and the unified row read the video back from that post. Builds now attach the video to the hand-in itself (`PhaseSubmission.demoVideoKey`), so this copies the newest published closing reel for the project onto every one of its build hand-ins that has no demo video yet. Hand-ins with a failure write-up (a build that does not work yet) are left alone: they have no video by design. Hand-ins with neither may predate the reel requirement or have had their reel hidden or deleted; they are reported and left for an admin to chase.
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
		.select("id", "notes", "themeProjectId")
		.include("themeProject", project => project.select("theme", "title", "userId"))
		.all()

	const plan: { demoVideoKey: string; id: string; title: string }[] = []
	let failures = 0
	let missing = 0

	for (const submission of submissions) {
		if ((submission.notes ?? "").trim().length >= BUILD_WRITEUP_MIN_CHARS) {
			failures += 1
			continue
		}
		const project = submission.themeProject
		if (!project) {
			missing += 1
			continue
		}
		const demoVideoKey = await buildDemoObjectKey(db, project.userId, submission.themeProjectId, project.theme)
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
