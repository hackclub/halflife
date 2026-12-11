import "../src/lib/auth"
import { syncHcaProfile } from "../src/lib/hca-profile"
import db from "../src/lib/prisma8"

/**
 * Fill in `User.displayName` – HCA's nickname, the name the site shows – for everyone who signed in before the column existed, so the platform stops showing full names only as people happen to come back.
 *
 * HCA is asked through each account's own refresh token, exactly as a sign-in asks it, so this needs no privileged key and writes only what HCA answers. An account whose token no longer refreshes is left falling back to the full name and is picked up on their next sign-in, as is anyone with no HCA account at all (a Stasis import has no token to ask with).
 *
 * Paced, because it is two HCA calls per person in the program. Safe to run again: it starts from the rows still missing a display name.
 *
 * Dry run by default (prints how many accounts would be asked); pass `--commit` to write. Run with `bun run hca:backfill-display-names` for the count, or `bun scripts/backfill-display-names.ts --commit` to fill them.
 */
const PACE_MS = 250

async function main() {
	const users = await db.orm.public.User.where({ displayName: null })
		.where(user => user.accounts.some(account => account.providerId.eq("hca")))
		.orderBy(user => user.createdAt.asc())
		.select("id")
		.all()
	if (users.length === 0) {
		console.log("every account with an HCA identity already has a display name")
		return
	}
	if (!process.argv.includes("--commit")) {
		console.log(`dry run: ${users.length} account(s) missing a display name would be asked (pass --commit to write)`)
		return
	}

	const started = Date.now()
	let filled = 0
	let left = 0
	for (const user of users) {
		// Also refreshes the verification status and the address on file, which is what a sign-in would have done anyway. Never throws.
		await syncHcaProfile(user.id)
		const row = await db.orm.public.User.whereUnique({ id: user.id }).select("displayName").first()
		if (row?.displayName) filled += 1
		else {
			left += 1
			console.warn(`no answer from HCA for ${user.id}; they keep the full name until their next sign-in`)
		}
		await Bun.sleep(PACE_MS)
	}

	console.log(
		`display names: ${filled} filled, ${left} still falling back to the full name, ${users.length} asked in ${((Date.now() - started) / 1000).toFixed(1)}s`,
	)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exit(1)
} finally {
	await db.close()
}
