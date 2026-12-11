import { createHmac, randomBytes } from "node:crypto"
import { auth } from "../src/lib/auth"
import { Phase, PostKind, PostStatus, Role, Theme } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { formatDbTimestamp } from "../src/lib/time"
import { createChecker } from "./lib/verify"

/**
 * Does anything private reach a browser that should not have it?
 *
 * Asked against a RUNNING SERVER rather than by reading code, because the dangerous paths are the ones inspection misses. A React Server Component serialises whatever it hands a client component into the HTML, so a field nobody renders can still ship; and `include: { user: true }` pulls every column including the encrypted ones without naming a single one.
 *
 * 1. Two participants exist with sentinel values in every sensitive column. Signed in as one, no page and no API response may contain the other's email, Slack id, address, phone or birthday – nor, for the encrypted columns, the viewer's own. `/api/rpc/me/get` returning the viewer's OWN email and Slack id is expected and allowed: that is the endpoint's whole job.
 *
 * 2. A participant holding no role is refused by every staff surface. A 503 counts as refused: an unconfigured integration endpoint fails closed, which is the designed behaviour rather than a hole.
 *
 * Sentinels rather than real ciphertext, because the question is whether a COLUMN VALUE escapes, which does not depend on the encryption working.
 *
 * Needs the dev server on :3000 and a scratch database. Run with `bun run verify:pii`.
 */

const BASE = process.env.VERIFY_BASE_URL ?? "http://localhost:3000"

const checker = createChecker()
const { checkTrue: check } = checker

/** Scratch fixture users, deleted in the finally below even when a check throws. */
const scratchUserIds: string[] = []

const S = {
	address: "SENTINELSTREET",
	birthday: "SENTINELBIRTHDAY",
	otherEmail: "other-SENTINELEMAIL@example.test",
	otherSlack: "USENTINELSLACKB",
	phone: "SENTINELPHONE",
	probeEmail: "authz-SENTINEL@example.test",
	viewerEmail: "viewer-SENTINELEMAIL@example.test",
	viewerSlack: "USENTINELSLACKA",
}

async function makeUser(email: string, name: string, slackId: string) {
	const user = await db.orm.public.User.create({
		email,
		encryptedAddressCity: S.address,
		encryptedAddressStreet: S.address,
		encryptedBirthday: S.birthday,
		encryptedPhone: S.phone,
		joinedProgramAt: formatDbTimestamp(new Date()),
		name,
		onboardingCompletedAt: formatDbTimestamp(new Date()),
		slackId,
		verificationStatus: "verified",
	})
	scratchUserIds.push(user.id)
	return user
}

async function cookieFor(userId: string): Promise<string> {
	const token = randomBytes(32).toString("hex")
	await db.orm.public.Session.create({
		expiresAt: formatDbTimestamp(new Date(Date.now() + 864e5)),
		id: randomBytes(16).toString("hex"),
		token,
		userId,
	})
	const sig = createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
		.update(token)
		.digest("base64")
	const { authCookies } = await auth.$context
	return `${authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${sig}`)}`
}

/** Surfaces a participant is signed in for. */
const PARTICIPANT_PAGES = ["/", "/explore", "/reels", "/doomscroller", "/shop", "/projects", "/docs"]
const PARTICIPANT_APIS = ["/api/program", "/api/projects"]

/** Everything that shows another person's data or moves money. */
const STAFF_SURFACES: [string, string][] = [
	["GET", "/admin"],
	["GET", "/admin/users"],
	["GET", "/admin/audit"],
	["GET", "/admin/feed"],
	["GET", "/admin/fulfillment"],
	["GET", "/review"],
	["GET", "/api/admin/users"],
	["GET", "/api/admin/audit"],
	["GET", "/api/admin/shop/orders"],
	["GET", "/api/review/queue"],
	["GET", "/api/integrations/export/participants"],
	["POST", "/api/admin/credits"],
	["POST", "/api/admin/shop/items"],
]

async function main() {
	const { ensureThemeProject } = await import("../src/lib/provisioning")
	const { THEMES } = await import("../src/lib/config/program")

	for (const email of [S.viewerEmail, S.otherEmail, S.probeEmail])
		await db.orm.public.User.where({ email }).deleteAndCount()

	const viewer = await makeUser(S.viewerEmail, "Viewer Person", S.viewerSlack)
	const other = await makeUser(S.otherEmail, "Other Person", S.otherSlack)
	// Fixtures: every theme's project, as if each checkpoint had been opened.
	for (const u of [viewer, other]) for (const t of THEMES) await ensureThemeProject(u.id, t.id)

	// The other participant needs work, or they appear on none of these pages and the whole exercise passes by having nothing to leak.
	const project = await db.orm.public.ThemeProject.where({ theme: Theme.PCB, userId: other.id }).firstOrThrow()
	await db.orm.public.ThemeProject.where({ id: project.id }).update({
		description: "Theirs.",
		requestedTier: 1,
		title: "Other's board",
	})
	await db.orm.public.WorkSession.create({
		content: "Their journal entry, long enough to render.",
		effectiveDate: new Date().toISOString().slice(0, 10),
		hoursClaimed: 4,
		phase: Phase.DESIGN,
		themeProjectId: project.id,
		title: "Their session",
	})
	await db.orm.public.Post.create({
		caption: "their reel",
		checkpointKey: "w1-reel-1",
		kind: PostKind.PROGRESS,
		objectKey: `posts/${other.id}/x.mp4`,
		publishedAt: formatDbTimestamp(new Date()),
		status: PostStatus.PUBLISHED,
		themeProjectId: project.id,
		userId: other.id,
	})

	const cookie = await cookieFor(viewer.id)

	// The profile procedure is the viewer asking about themselves, so their own identifiers are the answer. Nobody else's, and no encrypted column, anywhere.
	const forbidden = (path: string): [string, string][] => [
		["another participant's email", S.otherEmail],
		["another participant's Slack id", S.otherSlack],
		["an address column", S.address],
		["a phone column", S.phone],
		["a birthday column", S.birthday],
		...(path === "/api/rpc/me/get"
			? []
			: ([
					["the viewer's own email", S.viewerEmail],
					["the viewer's own Slack id", S.viewerSlack],
				] as [string, string][])),
	]

	// The viewer's own avatar is fetched from Cachet by their Slack id, so that one URL necessarily carries it. Removing exactly that URL keeps the check honest about everywhere else the id could appear.
	const cachetBase = (process.env.CACHET_BASE_URL ?? "https://cachet.dunkirk.sh").replace(/\/$/, "")
	const ownAvatar = `${cachetBase}/users/${encodeURIComponent(S.viewerSlack)}/r`

	for (const path of [...PARTICIPANT_PAGES, `/u/${other.id}`, ...PARTICIPANT_APIS]) {
		const res = await fetch(`${BASE}${path}`, { headers: { cookie } })
		const text = (await res.text()).replaceAll(ownAvatar, "")
		const found = forbidden(path)
			.filter(([, needle]) => text.includes(needle))
			.map(([label]) => label)
		check(`${path} leaks nothing`, found.length === 0, found.join(", "))
	}

	// The feed is an RPC procedure now, so probe it the way the client calls it – a POST with the input wrapped
	// the way the RPC codec wraps it. The other participant's reel above is what would be in the page.
	const feedRes = await fetch(`${BASE}/api/rpc/feed/list`, {
		body: JSON.stringify({ json: { limit: 5 } }),
		headers: { "content-type": "application/json", cookie },
		method: "POST",
	})
	const feedText = (await feedRes.text()).replaceAll(ownAvatar, "")
	const feedFound = forbidden("/api/rpc/feed/list")
		.filter(([, needle]) => feedText.includes(needle))
		.map(([label]) => label)
	check("/api/rpc/feed/list leaks nothing", feedFound.length === 0, feedFound.join(", "))

	// The profile procedure likewise: the viewer's own identifiers are its whole job, everybody else's and every
	// encrypted column are not. It takes no input, so an empty JSON body is the call.
	const meRes = await fetch(`${BASE}/api/rpc/me/get`, {
		body: "{}",
		headers: { "content-type": "application/json", cookie },
		method: "POST",
	})
	const meText = (await meRes.text()).replaceAll(ownAvatar, "")
	const meFound = forbidden("/api/rpc/me/get")
		.filter(([, needle]) => meText.includes(needle))
		.map(([label]) => label)
	check("/api/rpc/me/get leaks nothing", meFound.length === 0, meFound.join(", "))

	// The shop catalogue likewise, through its listItems procedure.
	const itemsRes = await fetch(`${BASE}/api/rpc/shop/listItems`, {
		body: "{}",
		headers: { "content-type": "application/json", cookie },
		method: "POST",
	})
	const itemsText = (await itemsRes.text()).replaceAll(ownAvatar, "")
	const itemsFound = forbidden("/api/rpc/shop/listItems")
		.filter(([, needle]) => itemsText.includes(needle))
		.map(([label]) => label)
	check("/api/rpc/shop/listItems leaks nothing", itemsFound.length === 0, itemsFound.join(", "))

	// ── Staff surfaces, as somebody with no role at all ──────────────────────
	const nobody = await db.orm.public.User.create({
		email: S.probeEmail,
		joinedProgramAt: formatDbTimestamp(new Date()),
		name: "Ordinary",
		verificationStatus: "verified",
	})
	scratchUserIds.push(nobody.id)
	const theirCookie = await cookieFor(nobody.id)

	for (const [method, path] of STAFF_SURFACES) {
		const res = await fetch(`${BASE}${path}`, {
			headers: { "content-type": "application/json", cookie: theirCookie },
			method,
			...(method === "POST" ? { body: "{}" } : {}),
			redirect: "manual",
		})
		const text = await res.text()
		const refused =
			[401, 403, 404, 503].includes(res.status) || (res.status >= 300 && res.status < 400) || text.includes("/login")
		check(`${method} ${path} refuses a participant`, refused, `got ${res.status}`)
	}

	// A sanity check on the checker: ADMIN must actually get in, or every line above passes for the boring reason that nothing works.
	await db.orm.public.UserRole.create({ role: Role.ADMIN, userId: nobody.id })
	const asAdmin = await fetch(`${BASE}/api/admin/users`, { headers: { cookie: theirCookie } })
	check("and lets an ADMIN through", asAdmin.status === 200, `got ${asAdmin.status}`)

	console.log(
		checker.failureCount() === 0 ? "\nAll PII checks passed." : `\n${checker.failureCount()} check(s) failed.`,
	)
	process.exitCode = checker.failureCount() === 0 ? 0 : 1
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exitCode = 1
} finally {
	// Scratch fixtures are deleted even when a check threw mid-run.
	for (const id of scratchUserIds.toReversed())
		await db.orm.public.User.where({ id })
			.delete()
			.catch(() => undefined)
	await db.close()
	// Importing the auth module opens its own Prisma pool, so the process would otherwise stay alive after the checks finish.
	process.exit(process.exitCode ?? 0)
}
