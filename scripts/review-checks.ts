import { runReviewChecks } from "../src/lib/review-checks/run"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Draft Claude's technical features and deflation for every design waiting at T2 that has none yet (see `src/lib/review-checks/run.ts`). The `review-checks` job runs this every ten minutes; it needs ffmpeg, git and tesseract, which the image has.
 *
 * It asks Claude for real, once per design and once or more per Lapse recording, and writes what comes back to `review_check`. Nothing it writes changes an approval: an admin swaps a draft in at T2.
 *
 * Run `bun --conditions=react-server scripts/review-checks.ts [--minutes=60]`. Nothing new is started after that many minutes.
 */

const minutes = Number(process.argv.find(arg => arg.startsWith("--minutes="))?.slice("--minutes=".length) ?? 60)

await runBackfill(async () => {
	if (!(minutes > 0)) throw new Error("--minutes must be a number above 0")
	await runReviewChecks(minutes * 60_000)
})
