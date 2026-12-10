import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { check } from "./shared"

/* ── 1. Methods ──────────────────────────────────────────────────────────── */

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap(name => {
		const full = join(dir, name)
		return statSync(full).isDirectory() ? walk(full) : full.endsWith(".ts") || full.endsWith(".tsx") ? [full] : []
	})
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const

function routeTable(): Map<string, Set<string>> {
	const table = new Map<string, Set<string>>()
	for (const file of walk("src/app/api")) {
		if (!file.endsWith("route.ts")) continue
		const source = readFileSync(file, "utf8")
		const found = new Set<string>()
		// Both forms are in use: `export const POST = withRoute(...)` and `export async function POST(...)`.
		for (const method of METHODS)
			if (new RegExp(`export (const|async function) ${method}\\b`).test(source)) found.add(method)

		// Either separator: `relative` hands back backslashes on Windows.
		const url = `/${relative("src/app", file.replace(/[\\/]route\.ts$/, ""))
			.split(/[\\/]/)
			.filter(segment => !segment.startsWith("("))
			.join("/")}`
		table.set(url, found)
	}
	return table
}

function clientCalls(): { file: string; path: string; methods: string[] }[] {
	const calls: { file: string; path: string; methods: string[] }[] = []
	for (const file of [...walk("src/app"), ...walk("src/lib"), ...walk("src/components")]) {
		if (file.includes("/app/api/")) continue
		const source = readFileSync(file, "utf8")
		for (const match of source.matchAll(/fetch\(\s*(`[^`]*`|"[^"]*"|'[^']*')/g)) {
			// Group 1 is always there when the regex matched; the fallback keeps the type honest without a non-null assertion.
			const path = match[1]?.slice(1, -1) ?? ""
			if (!path.startsWith("/api")) continue
			// The options object follows the URL. Capturing up to the first `)` used to end inside `JSON.stringify(...)` whenever a body is serialised before `method:` is stated, so every such call read as GET. Scan to the fetch's own closing paren instead.
			const options = fetchOptions(source, (match.index ?? 0) + match[0].length)
			// A method can be a literal or a ternary; collect every literal offered.
			const methods = [...options.matchAll(/method:\s*(?:\w+\s*\?\s*)?"(\w+)"(?:\s*:\s*"(\w+)")?/g)]
				.flatMap(m => [m[1], m[2]])
				.filter((m): m is string => Boolean(m))
			calls.push({ file, methods: methods.length > 0 ? methods : ["GET"], path })
		}
		// The two call forms the fetch scan cannot see: an ActionButton posts to its url prop without ever writing fetch(, and sendJson carries its URL as an argument. Both default to POST unless the same tag or options object names another method. (A call through a variable – fetch(url) – still reads as nothing, which is how the BOM panel's deleted route survived until it was read by hand.)
		for (const match of source.matchAll(/\burl=\{?`(\/api[^`]*)`\}?|\burl="(\/api[^"]*)"/g)) {
			const path = match[1] ?? match[2] ?? ""
			const at = match.index ?? 0
			const start = source.lastIndexOf("<", at)
			// The tag's closing > – skipping the > of any => in a prop value, which would end the scan inside the tag.
			let end = at
			while (end !== -1 && source[end - 1] === "=") end = source.indexOf(">", end + 1)
			const method = /method="(\w+)"/.exec(source.slice(start, end === -1 ? at + 400 : end))?.[1] ?? "POST"
			calls.push({ file, methods: [method], path })
		}
		for (const match of source.matchAll(/\bsendJson(?:Parsed)?\(\s*(?:[\w.]+\s*,\s*)?["'`](\/api[^"'`]*)["'`]/g)) {
			const path = match[1] ?? ""
			const options = fetchOptions(source, (match.index ?? 0) + match[0].length)
			const method = /method:\s*"(\w+)"/.exec(options)?.[1] ?? "POST"
			calls.push({ file, methods: [method], path })
		}
	}
	return calls
}

/**
 * The text of a `fetch(url, ...)` call from just after the URL literal through its closing paren, tracking depth past nested calls and skipping string literals, so `method:` is read from the whole options object.
 */
function fetchOptions(source: string, from: number): string {
	let depth = 1 // inside fetch's own paren
	let i = from
	let quote: string | null = null
	while (i < source.length && depth > 0 && i - from < 2000) {
		const c = source[i]
		if (quote) {
			if (c === "\\") i++
			else if (c === quote) quote = null
		} else if (c === '"' || c === "'" || c === "`") quote = c
		else if (c === "(") depth++
		else if (c === ")") depth--
		i++
	}
	return source.slice(from, i)
}

/**
 * The oRPC calls the typed client makes (`src/lib/rpc/client`), which no `fetch("/api/...")` literal announces.
 *
 * The paths are the router's shape written out by hand, as with the store calls above: each procedure path must be
 * served by the catch-all route, which the walker sees as `/api/rpc/[...rest]` and matches across segments. The
 * typed client itself cannot drift from the router – that is the compiler's job now – so what this table pins is
 * that every procedure a client calls still has a serving route, and that the serving route still exports the
 * method the RPC transport posts with.
 */
const RPC_CALLS: { path: string; methods: string[] }[] = [
	{ methods: ["POST"], path: "/api/rpc/admin/grantCards/createBatch" },
	{ methods: ["POST"], path: "/api/rpc/admin/grantCards/createExport" },
	{ methods: ["POST"], path: "/api/rpc/admin/grantCards/processBatch" },
	{ methods: ["POST"], path: "/api/rpc/feed/addPublicLinks" },
	{ methods: ["POST"], path: "/api/rpc/feed/createComment" },
	{ methods: ["POST"], path: "/api/rpc/feed/createPost" },
	{ methods: ["POST"], path: "/api/rpc/feed/deletePost" },
	{ methods: ["POST"], path: "/api/rpc/feed/list" },
	{ methods: ["POST"], path: "/api/rpc/feed/listComments" },
	{ methods: ["POST"], path: "/api/rpc/feed/listMySubmissionReels" },
	{ methods: ["POST"], path: "/api/rpc/feed/recordView" },
	{ methods: ["POST"], path: "/api/rpc/feed/setLike" },
	{ methods: ["POST"], path: "/api/rpc/handoff/claim" },
	{ methods: ["POST"], path: "/api/rpc/handoff/mint" },
	{ methods: ["POST"], path: "/api/rpc/handoff/poll" },
	{ methods: ["POST"], path: "/api/rpc/review/addNote" },
	{ methods: ["POST"], path: "/api/rpc/review/addTimelineComment" },
	{ methods: ["POST"], path: "/api/rpc/review/adjustHours" },
	{ methods: ["POST"], path: "/api/rpc/review/claim" },
	{ methods: ["POST"], path: "/api/rpc/review/closeDispute" },
	{ methods: ["POST"], path: "/api/rpc/review/decide" },
	{ methods: ["POST"], path: "/api/rpc/review/overrideDecision" },
	{ methods: ["POST"], path: "/api/rpc/review/releaseClaim" },
	{ methods: ["POST"], path: "/api/rpc/review/removeNote" },
	{ methods: ["POST"], path: "/api/rpc/review/removeTimelineComment" },
	{ methods: ["POST"], path: "/api/rpc/review/replyToDispute" },
	{ methods: ["POST"], path: "/api/rpc/review/returnDisputeForChanges" },
	{ methods: ["POST"], path: "/api/rpc/review/robertAction" },
	{ methods: ["POST"], path: "/api/rpc/review/saveSessionHours" },
	{ methods: ["POST"], path: "/api/rpc/review/saveUnified" },
	{ methods: ["POST"], path: "/api/rpc/review/sendDisputeBack" },
	{ methods: ["POST"], path: "/api/rpc/review/sporkAction" },
	{ methods: ["POST"], path: "/api/rpc/me/get" },
	{ methods: ["POST"], path: "/api/rpc/me/identityNeeded" },
	{ methods: ["POST"], path: "/api/rpc/me/npsState" },
	{ methods: ["POST"], path: "/api/rpc/me/referralLink" },
	{ methods: ["POST"], path: "/api/rpc/me/setGoal" },
	{ methods: ["POST"], path: "/api/rpc/me/setTimezone" },
	{ methods: ["POST"], path: "/api/rpc/me/shippingAddressNeeded" },
	{ methods: ["POST"], path: "/api/rpc/me/submitNpsScore" },
	{ methods: ["POST"], path: "/api/rpc/me/submitNpsTexts" },
	{ methods: ["POST"], path: "/api/rpc/onboarding/getState" },
	{ methods: ["POST"], path: "/api/rpc/onboarding/reset" },
	{ methods: ["POST"], path: "/api/rpc/onboarding/submitStep" },
	{ methods: ["POST"], path: "/api/rpc/projects/addBomItem" },
	{ methods: ["POST"], path: "/api/rpc/projects/deleteBomItem" },
	{ methods: ["POST"], path: "/api/rpc/projects/getBom" },
	{ methods: ["POST"], path: "/api/rpc/projects/getRepoSync" },
	{ methods: ["POST"], path: "/api/rpc/projects/importBomFromRepo" },
	{ methods: ["POST"], path: "/api/rpc/projects/linkHackatimeProject" },
	{ methods: ["POST"], path: "/api/rpc/projects/listHackatimeLinks" },
	{ methods: ["POST"], path: "/api/rpc/projects/listHackatimeProjects" },
	{ methods: ["POST"], path: "/api/rpc/projects/replyToDispute" },
	{ methods: ["POST"], path: "/api/rpc/projects/disputeReview" },
	{ methods: ["POST"], path: "/api/rpc/projects/setBomTaxShipping" },
	{ methods: ["POST"], path: "/api/rpc/projects/setRepoSync" },
	{ methods: ["POST"], path: "/api/rpc/projects/syncRepoNow" },
	{ methods: ["POST"], path: "/api/rpc/projects/unlinkHackatimeProject" },
	{ methods: ["POST"], path: "/api/rpc/projects/updateBomItem" },
	{ methods: ["POST"], path: "/api/rpc/shop/cancelOrder" },
	{ methods: ["POST"], path: "/api/rpc/shop/changeDelivery" },
	{ methods: ["POST"], path: "/api/rpc/shop/createOrder" },
	{ methods: ["POST"], path: "/api/rpc/shop/listItems" },
	{ methods: ["POST"], path: "/api/rpc/shop/listOrders" },
	{ methods: ["POST"], path: "/api/rpc/shop/setRegion" },
	{ methods: ["POST"], path: "/api/rpc/projects/create" },
	{ methods: ["POST"], path: "/api/rpc/projects/createSession" },
	{ methods: ["POST"], path: "/api/rpc/projects/createWarmup" },
	{ methods: ["POST"], path: "/api/rpc/projects/deleteProject" },
	{ methods: ["POST"], path: "/api/rpc/projects/linkSyncRepo" },
	{ methods: ["POST"], path: "/api/rpc/projects/preflight" },
	{ methods: ["POST"], path: "/api/rpc/projects/submit" },
	{ methods: ["POST"], path: "/api/rpc/projects/unsubmit" },
	{ methods: ["POST"], path: "/api/rpc/projects/update" },
	{ methods: ["POST"], path: "/api/rpc/projects/updateSession" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/cancelShopGrantCard" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/createItem" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/createMerchant" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/createPurchase" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/createRegion" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/createVendor" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/decideOrder" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/issueOrderGrantCard" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/listOrderPurchases" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/listVendorOptions" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/reconcileShopGrantCard" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/retireItem" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/runGrantCardTopUps" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/sendGrantCardBatch" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/setItemRegionPrice" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/settleTopUp" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/updateFulfillment" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/updateItem" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/updateMerchant" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/updatePurchase" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/updateRegion" },
	{ methods: ["POST"], path: "/api/rpc/admin/shop/updateVendor" },
	{ methods: ["POST"], path: "/api/rpc/feed/deleteComment" },
	{ methods: ["POST"], path: "/api/rpc/feed/removePublicLink" },
	{ methods: ["POST"], path: "/api/rpc/lapse/list" },
	{ methods: ["POST"], path: "/api/rpc/lapse/resolve" },
	{ methods: ["POST"], path: "/api/rpc/reports/create" },
]

const routes = routeTable()

function routeFor(path: string): Set<string> | null {
	const clean = (path.split("?")[0] ?? "").replaceAll(/\$\{[^}]*\}/g, "X").replace(/\/$/, "")
	// A static segment beats the variable one it shares a slot with – `bom/import` is its own route, not `bom/[itemId]` – and Next resolves it that way, so a client calling `bom/import` must be checked against the import route. The fewest variables is that rule spelled out; without it the walker could hand back `[itemId]` and report a POST as a 405 that Next would never send.
	let best: { methods: Set<string>; dynamic: number } | null = null
	for (const [url, methods] of routes) {
		// A catch-all segment (`[...rest]`, the RPC mount) spans the remaining path, segments and all; a plain `[id]` is exactly one.
		const pattern = url.replaceAll(/\[\.\.\.[^\]]+\]/g, ".+").replaceAll(/\[[^\]]+\]/g, "[^/]+")
		if (!new RegExp(`^${pattern}$`).test(clean)) continue
		const dynamic = (url.match(/\[/g) ?? []).length
		if (!best || dynamic < best.dynamic) best = { dynamic, methods }
	}
	return best?.methods ?? null
}

export function checkRouteMethods(): void {
	for (const call of [...clientCalls(), ...RPC_CALLS.map(c => ({ ...c, file: "src/lib/rpc/client.ts" }))]) {
		const exported = routeFor(call.path)
		const label = `${call.path} [${call.methods.join("/")}]`
		if (!exported) {
			check(label, false, "no route handles this path")
			continue
		}
		const missing = call.methods.filter(m => !exported.has(m))
		check(label, missing.length === 0, `route exports ${[...exported].toSorted().join("/") || "nothing"}`)
	}
}
