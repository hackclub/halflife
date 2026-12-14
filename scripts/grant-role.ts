import { Role } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { runBackfill } from "./lib/airtable-backfill"

/** `yarn grant-role you@example.com ADMIN` – the local bootstrap path. */
async function main(): Promise<void> {
	const [email, roleArg] = process.argv.slice(2)
	if (!email || !roleArg) throw new Error("usage: yarn grant-role <email> <ADMIN|REVIEWER|FULFILLER|AUDITOR>")
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verification script over an untyped source
	const role = roleArg.toUpperCase() as Role
	if (!Object.values(Role).includes(role)) throw new Error(`unknown role: ${roleArg}`)

	const user = await db.orm.public.User.where({ email }).select("id").first()
	if (!user) throw new Error(`no user with email ${email}, sign in once first`)

	await db.orm.public.UserRole.createAll([{ grantedBy: "cli", role, userId: user.id }], { onConflict: "skip" })
	console.log(`granted ${role} to ${email}`)
}

await runBackfill(main)
