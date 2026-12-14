import { backfillAnalytics } from "../src/lib/analytics"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Fill in the analytics markers (first project, first reel, active days, weekly hours and milestones) from what the database already holds, for everyone who was here before they were tracked. Safe to run again, and rebuilds every person's active days from their time entries outright.
 */
async function main(): Promise<void> {
	const counts = await backfillAnalytics()
	console.log("analytics backfilled:", counts)
}

await runBackfill(main)
