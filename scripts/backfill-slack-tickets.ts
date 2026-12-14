import { backfillHelpTickets } from "../src/lib/site/ticket-store"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Seed the help-ticket history from the questions already in #half-life-help, so the "N previous tickets" note on a new ticket is right for people who asked before the table existed. Safe to run again.
 */
async function main(): Promise<void> {
	const channel = process.env.SLACK_HELP_CHANNEL_ID
	if (!channel) throw new Error("SLACK_HELP_CHANNEL_ID is not set")

	const result = await backfillHelpTickets(channel)
	console.log("help tickets backfilled:", result)
	if (!result.exhausted) console.warn("channel history was not fully walked; run again to continue")
}

await runBackfill(main)
