import { check, me } from "./shared"

export async function checkFetchRetry(): Promise<void> {
	/* ── 2b. fetchWithRetry ─────────────────────────────────────────────────── */
	//
	// A transient failure at an identity endpoint used to abort an OAuth callback with a raw TimeoutError. The retry is the fix, and these pin the parts that matter: it retries what is worth retrying, leaves a 4xx alone, gives up after the retries, and never leaks an oversized body into memory.
	const { fetchWithRetry } = await import("../../src/lib/fetch-retry")
	const realFetch = globalThis.fetch

	// Silence the waits; the tests are about attempts, not wall time.
	const originalSetTimeout = globalThis.setTimeout
	await (async () => {
		// Node's own timers hand arguments through setTimeout (a socket's connect timeout gets its context that way), and those keep the real timer. Only the retry's plain wait, which takes none, runs at once.
		// oxlint-disable typescript/no-unsafe-type-assertion -- verification script over an untyped source
		globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
			if (args.length > 0) return originalSetTimeout(fn, ms, ...args)
			fn()
			return 0
		}) as unknown as typeof setTimeout
		// oxlint-enable typescript/no-unsafe-type-assertion
		try {
			// A transport error twice, then success: two failures, one answer.
			let attempts = 0
			globalThis.fetch = () => {
				attempts++
				if (attempts < 3) {
					const err = new Error("aborted") as Error & { name: string }
					err.name = "TimeoutError"
					throw err
				}
				return Promise.resolve(new Response('{"ok":true}', { status: 200 }))
			}
			const res = await fetchWithRetry("https://example.test/a", { retries: 2 })
			check("fetch-retry · a timeout is retried until it lands", attempts === 3 && res.status === 200)

			// A 4xx is a real answer, not a blip.
			let seen = 0
			globalThis.fetch = () => {
				seen++
				return Promise.resolve(new Response("nope", { status: 401 }))
			}
			const unauthorized = await fetchWithRetry("https://example.test/b", { retries: 2 })
			check("fetch-retry · a 4xx is not retried", seen === 1 && unauthorized.status === 401)

			// A 5xx is worth another go.
			let fives = 0
			globalThis.fetch = () => {
				fives++
				return Promise.resolve(new Response("bad", { status: 503 }))
			}
			const down = await fetchWithRetry("https://example.test/c", { retries: 2 })
			check("fetch-retry · a 5xx is retried then returned", fives === 3 && down.status === 503)

			// Exhausting the retries throws rather than returning nothing.
			let threw = false
			globalThis.fetch = () => {
				const err = new Error("nope") as Error & { name: string }
				err.name = "TimeoutError"
				throw err
			}
			try {
				await fetchWithRetry("https://example.test/d", { retries: 1 })
			} catch {
				threw = true
			}
			check("fetch-retry · a persistent failure throws", threw)

			// A body larger than the cap is refused rather than buffered whole.
			globalThis.fetch = () =>
				Promise.resolve(new Response("x", { headers: { "content-length": String(8 * 1024 * 1024) }, status: 200 }))
			let oversizeThrew = false
			try {
				await fetchWithRetry("https://example.test/e", { retries: 0 })
			} catch {
				oversizeThrew = true
			}
			check("fetch-retry · an oversized body is refused", oversizeThrew)
		} finally {
			globalThis.fetch = realFetch
			globalThis.setTimeout = originalSetTimeout
		}
	})()
}

export async function checkUploadKeys(): Promise<void> {
	/* ── 3. Upload key ownership ───────────────────────────────────────────── */
	//
	// Keys are not secrets: the feed returns a full video URL for every reel, so any participant can read another's key. Every place a client hands one back has to check it, or a stranger's timelapse becomes evidence for hours nobody worked.
	const { isOwnedKey } = await import("../../src/lib/uploads/r2")
	const you = "cmu99999900004ku8jx1dqi92"
	const keyCases: [string, boolean][] = [
		[`posts/${me}/a.mp4`, true],
		[`timelapses/${me}/b.mp4`, true],
		[`sessions/${me}/cart.png`, true],
		[`posts/${you}/a.mp4`, false],
		[`posts/${me}/../${you}/a.mp4`, false],
		[`posts/${me}/%2e%2e/${you}/a.mp4`, false],
		[`covers/${me}/a%2fb.png`, false],
		[`${me}/a.mp4`, false],
		["a.mp4", false],
		["", false],
	]
	for (const [key, owned] of keyCases)
		check(`key · ${key || "(empty)"} ${owned ? "is mine" : "is not mine"}`, isOwnedKey(me, key) === owned)
}

const asciiBytes = (s: string) => Array.from(s, c => c.codePointAt(0) ?? 0)

export async function checkVideoSignatures(): Promise<void> {
	const { isVideoBytes } = await import("../../src/lib/uploads/r2")
	/* ── 4. Video container signatures ─────────────────────────────────────── */
	//
	// A MIME type and an extension are only claims; the bytes decide. The `ftyp` box is shared with HEIC/AVIF/JPEG-2000 images, so the brand has to be a video one – otherwise a still image renamed `.mp4` becomes a reel.
	const isoFile = (major: string, compatible: string[] = []) => {
		const body = [
			0,
			0,
			0,
			0,
			...asciiBytes("ftyp"),
			...asciiBytes(major),
			0,
			0,
			0,
			0,
			...compatible.flatMap(asciiBytes),
		]
		const size = body.length
		body[0] = (size >>> 24) & 0xff
		body[1] = (size >>> 16) & 0xff
		body[2] = (size >>> 8) & 0xff
		body[3] = size & 0xff
		return new Uint8Array(body)
	}
	const videoCases: [string, Uint8Array, boolean][] = [
		["mp4 · isom", isoFile("isom", ["isom", "avc1"]), true],
		["mp4 · unknown major, avc1 compatible", isoFile("zzzz", ["mp42", "avc1"]), true],
		["mov · qt  ", isoFile("qt  "), true],
		["heic · image", isoFile("heic", ["mif1", "heic"]), false],
		["avif · image", isoFile("avif", ["avif", "mif1"]), false],
		["webm · vp8 video", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...asciiBytes("V_VP8"), 0, 0, 0, 0]), true],
		["webm · av1 video", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...asciiBytes("V_AV1"), 0, 0, 0, 0]), true],
		["webm · audio only", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...asciiBytes("A_OPUS"), 0, 0, 0]), false],
		["webm · magic only", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]), false],
		["plain text", new TextEncoder().encode("hello world!"), false],
	]
	for (const [name, bytes, isVideo] of videoCases)
		check(`bytes · ${name} ${isVideo ? "is video" : "is not video"}`, isVideoBytes(bytes) === isVideo)
}
export async function checkReviewStages(): Promise<void> {
	const { PhaseStatus } = await import("../../src/lib/enums")
	/* ── 5b-iv. The reviewer-activity ring, one state per project ──────────── */
	//
	// The ring counts projects, not ships: a project with two phases or a resubmission must land in exactly one slice, so its total is the number of projects submitted. The state is the same one the projects grid colours a card from, so the ring and the cards cannot disagree.
	const { projectReviewState } = await import("../../src/lib/review-state")
	check(
		"review ring · a design approved while the build waits reads as approved",
		projectReviewState(PhaseStatus.approved, PhaseStatus.draft) === "approved",
	)
	check(
		"review ring · a build in review wins over an approved design",
		projectReviewState(PhaseStatus.approved, PhaseStatus.in_review) === "pending",
	)
	check(
		"review ring · a returned phase wins over a pending one",
		projectReviewState(PhaseStatus.update_requested, PhaseStatus.in_review) === "changes",
	)
	check(
		"review ring · a rejection wins over everything",
		projectReviewState(PhaseStatus.rejected, PhaseStatus.approved) === "rejected",
	)
	check(
		"review ring · a project that never left draft is in no slice",
		projectReviewState(PhaseStatus.draft, PhaseStatus.draft) === "not_started",
	)
}
export async function checkPrinterAwards(): Promise<void> {
	/* ── 5e. Printer award transitions ─────────────────────────────────────── */
	const { canMovePrinterAward } = await import("../../src/lib/printer-award")
	check(
		"printer · qualified can be locked or revoked",
		canMovePrinterAward("QUALIFIED", "ADDRESS_LOCKED") && canMovePrinterAward("QUALIFIED", "REVOKED"),
	)
	check("printer · cannot ship before packing", !canMovePrinterAward("QUALIFIED", "SHIPPED"))
	check(
		"printer · delivered is final",
		!canMovePrinterAward("DELIVERED", "SHIPPED") && !canMovePrinterAward("DELIVERED", "REVOKED"),
	)
	check("printer · revoked is final", !canMovePrinterAward("REVOKED", "PACKING"))
	check("printer · a shipped award can still be delivered", canMovePrinterAward("SHIPPED", "DELIVERED"))
}

export async function checkJournalImages(): Promise<void> {
	/* ── 6. Journal image count ─────────────────────────────────────────────── */
	//
	// The evidence bar counts pictures, so the same picture pasted twice must count once – otherwise one image copied down an entry clears it.
	const { countImages } = await import("../../src/lib/markdown")
	const imageCases: [string, number][] = [
		["", 0],
		["![a](https://x/a.png)", 1],
		["![a](https://x/a.png)![a](https://x/a.png)", 1],
		["![a](https://x/a.png)![b](https://x/b.png)", 2],
		["![a](https://x/a.png) ![b](https://x/a.png) ![c](https://x/b.png)", 2],
		["![a](javascript:alert(1))", 0],
		["![a](https://x/a.png)![b](javascript:x)", 1],
	]
	for (const [source, expected] of imageCases)
		check(`images · "${source.slice(0, 40)}" → ${expected}`, countImages(source) === expected)
}
export async function checkCountdown(): Promise<void> {
	/* ── 6bbb. The landing page's week-1 countdown ──────────────────────────── */
	//
	// The countdown is the one place a wrong number is visible to every visitor, and the arithmetic is the only part of it that can silently be wrong – the clock and the markup are not worth pinning. A span carries down the units rather than being recomputed from the total, so 90 minutes is 1h 30m and never 1h 90m; a moment already past clamps to zero rather than counting negative.
	const { countdownParts } = await import("../../src/lib/site/countdown")
	{
		const DAY = 24 * 60 * 60 * 1000
		const HOUR = 60 * 60 * 1000
		const MIN = 60 * 1000

		check(
			"countdown · a full span splits into its units",
			JSON.stringify(countdownParts(3 * DAY + 9 * HOUR + 37 * MIN + 11 * 1000))
				=== JSON.stringify({ days: 3, hours: 9, minutes: 37, seconds: 11 }),
		)
		check(
			"countdown · minutes carry into hours",
			JSON.stringify(countdownParts(90 * MIN)) === JSON.stringify({ days: 0, hours: 1, minutes: 30, seconds: 0 }),
		)
		check(
			"countdown · seconds carry into minutes",
			JSON.stringify(countdownParts(61 * 1000)) === JSON.stringify({ days: 0, hours: 0, minutes: 1, seconds: 1 }),
		)
		check(
			"countdown · a past moment clamps to zero",
			JSON.stringify(countdownParts(-5000)) === JSON.stringify({ days: 0, hours: 0, minutes: 0, seconds: 0 }),
		)
		check(
			"countdown · a non-finite span is all zeroes",
			JSON.stringify(countdownParts(Number.NaN)) === JSON.stringify({ days: 0, hours: 0, minutes: 0, seconds: 0 }),
		)
		check(
			"countdown · the remainder is floored, not rounded up",
			countdownParts(59_999).seconds === 59 && countdownParts(59_999).minutes === 0,
		)
	}
}
export async function checkTickets(): Promise<void> {
	/* ── 6d. Ticket message buttons, resolve and reopen ─────────────────────── */
	//
	// A resolved thread message carries exactly one way back (the reopen button), and resolving strips every action block so a stale button can never act twice. Reopening restores the two resolution buttons with the fresh mirror reference. Pinned because the button values are the only state the stateless Slack flow has – a dropped field strands the ticket.
	const tickets = await import("../../src/lib/site/tickets")
	{
		const ref = {
			authorId: "U1",
			helpChannel: "C1",
			helpTs: "111.222",
			permalink: null,
			ticketsChannel: "C2",
			ticketsTs: "333.444",
		}
		const actions = tickets.threadResolveActions(ref)
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verification script over an untyped source
		const elements = (actions.elements ?? []) as { action_id: string; value?: string }[]
		const buttons = elements.filter(el => typeof el.action_id === "string")
		check(
			"tickets · resolve actions carry both buttons",
			actions.block_id === "self_resolve_actions" && buttons.length === 2,
		)
		check(
			"tickets · button values round-trip the ref",
			buttons.every(b => {
				try {
					// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verification script over an untyped source
					const parsed = JSON.parse(b.value ?? "") as { helpTs?: string; ticketsTs?: string }
					return parsed.helpTs === ref.helpTs && parsed.ticketsTs === ref.ticketsTs
				} catch {
					return false
				}
			}),
		)

		const open = [{ text: { text: "reminders", type: "mrkdwn" }, type: "section" }, actions]
		const atResolve = { ...ref, ticketsTs: "555.666" }
		const resolved = tickets.resolveBlocks(open, "U9", undefined, atResolve)
		const resolvedIds = new Set(resolved.map(b => b.block_id))
		check(
			"tickets · resolving swaps actions for note plus reopen",
			!resolvedIds.has("self_resolve_actions")
				&& resolvedIds.has("ticket_resolved")
				&& resolvedIds.has("reopen_actions"),
		)
		check(
			"tickets · reminders survive resolving",
			resolved.some(b => b.type === "section"),
		)

		const atReopen = { ...ref, ticketsTs: "777.888" }
		const reopened = tickets.reopenBlocks(resolved, atReopen)
		const reopenedIds = new Set(reopened.map(b => b.block_id))
		check(
			"tickets · reopening restores resolve buttons with the fresh mirror",
			reopenedIds.has("self_resolve_actions")
				&& !reopenedIds.has("reopen_actions")
				&& !reopenedIds.has("ticket_resolved"),
		)
		const restored = reopened.find(b => b.block_id === "self_resolve_actions")
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verification script over an untyped source
		const restoredElements = (restored?.elements ?? []) as { value?: string }[]
		const restoredValues = restoredElements.map(el => el.value ?? "")
		check(
			"tickets · restored buttons point at the new mirror",
			restoredValues.length === 2 && restoredValues.every(v => v.includes("777.888")),
		)
	}
}
