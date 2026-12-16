import { check } from "./shared"

const row = (amountCents: number, createdAt: string | null) => ({
	amountCents,
	createdAt,
	memo: null,
	senderEmail: null,
	senderId: null,
	transactionId: null,
})

export async function checkHcb(): Promise<void> {
	/* ── 5c. HCB disbursement reconciliation ──────────────────────────────── */
	//
	// The one path that decides whether a timed-out top-up is re-sent. An unreadable payload must be ambiguous, never absent: "nothing landed" is the state that pays twice.
	const { reconcileDisbursement } = await import("../../src/lib/hcb")
	const attemptedAt = new Date(Date.UTC(2026, 0, 1, 0, 0))
	const listed = (...rows: ReturnType<typeof row>[]) => ({ kind: "listed" as const, rows })
	check(
		"hcb · unreadable payload is ambiguous, never absent",
		reconcileDisbursement({ kind: "unreadable" }, 3000, attemptedAt).kind === "ambiguous",
	)
	check("hcb · an empty grant is absent", reconcileDisbursement(listed(), 3000, attemptedAt).kind === "absent")
	check(
		"hcb · one matching top-up in the window landed",
		reconcileDisbursement(listed(row(3000, "2026-01-01T00:02:00Z")), 3000, attemptedAt).kind === "landed",
	)
	check(
		"hcb · two matching top-ups are ambiguous",
		reconcileDisbursement(
			listed(row(3000, "2026-01-01T00:02:00Z"), row(3000, "2026-01-01T00:03:00Z")),
			3000,
			attemptedAt,
		).kind === "ambiguous",
	)
	check(
		"hcb · a matching top-up before the window is absent",
		reconcileDisbursement(listed(row(3000, "2025-12-30T00:00:00Z")), 3000, attemptedAt).kind === "absent",
	)
	check(
		"hcb · an unparseable timestamp is ambiguous",
		reconcileDisbursement(listed(row(3000, "not-a-date")), 3000, attemptedAt).kind === "ambiguous",
	)
}
const stats = (...items: { name: string; total_seconds: number }[]) => ({ data: { projects: items } })

export async function checkHackatimeSeconds(): Promise<void> {
	/* ── 5d. Hackatime project seconds ─────────────────────────────────────── */
	//
	// Approval reads this live, so the difference between "genuinely zero" and "Hackatime no longer lists that project" decides whether someone is paid zero silently or the decision is refused.
	const { projectSecondsFrom } = await import("../../src/lib/hackatime")

	const presentZero = projectSecondsFrom(stats({ name: "firmware", total_seconds: 0 }), "firmware")
	check("hackatime · present with 0s is a live zero", !presentZero.stale && presentZero.seconds === 0)

	const presentSeconds = projectSecondsFrom(stats({ name: "firmware", total_seconds: 4321 }), "firmware")
	check("hackatime · present seconds are read", !presentSeconds.stale && presentSeconds.seconds === 4321)

	const renamed = projectSecondsFrom(stats({ name: "firmware-v2", total_seconds: 4321 }), "firmware")
	check(
		"hackatime · a renamed project is stale, not zero",
		Boolean(renamed.stale && renamed.notFound && renamed.seconds === 0),
	)

	const missingFromEmpty = projectSecondsFrom(stats(), "firmware")
	check(
		"hackatime · a name missing from an empty list is stale",
		Boolean(missingFromEmpty.stale && missingFromEmpty.notFound),
	)

	const noList = projectSecondsFrom({ data: {} }, "firmware")
	check("hackatime · a response with no list is stale", noList.stale && !noList.notFound)

	const nullBody = projectSecondsFrom(null, "firmware")
	check("hackatime · a null body is stale", nullBody.stale && !nullBody.notFound)
}
export async function checkHackatimeOverlap(): Promise<void> {
	/* ── 5d-ii. Hackatime overlap with Lapse recordings ──────────────────── */

	// A Lapse recording of a sitting and the Hackatime time tracked over it are the same minutes. Hackatime answers how much of the project it tracked inside each recording window, and that is what comes off the link. These decide how much comes off, so the boundaries are the whole risk – an off-by-one here is somebody underpaid.
	const {
		mergeIntervals,
		capSubtraction,
		timelapseWindow,
		windowsForLink,
		overlapWindowsFor,
		clipWindow,
		parseCachedOverlap,
		overlapFromCache,
	} = await import("../../src/lib/hours-overlap")
	const { accountRecordings, rollUpHours } = await import("../../src/lib/hours")
	const { HoursSource: Source } = await import("../../src/lib/enums")

	const T = 1_700_000_000_000
	const recording = timelapseWindow(T, 7200)
	check("overlap · a recording with a start and duration is a window", recording !== null)
	const recordingWindow = recording ?? { end: 0, start: 0 }

	// A recording names the project it was filmed under. Only that link takes its time, in any phase or week.
	const named = { hackatimeProject: "firmware", window: recordingWindow }
	const otherName = { hackatimeProject: "macropad", window: recordingWindow }
	const unnamed = { hackatimeProject: null, window: recordingWindow }
	check(
		"overlap · a link takes the recordings that name its project, and the unnamed ones too",
		windowsForLink([named, otherName, unnamed], "firmware").length === 2,
	)
	check(
		"overlap · a recording under another project name is left out",
		windowsForLink([otherName], "firmware").length === 0,
	)
	check(
		"overlap · a recording with no project name is measured against every link",
		windowsForLink([unnamed], "firmware").length === 1,
	)
	check("overlap · a link with no name takes nothing", windowsForLink([named], "").length === 0)

	// Two recordings of the same minutes are one window to measure, so the minutes are asked about once.
	const twice = overlapWindowsFor(
		[
			named,
			{ hackatimeProject: "firmware", window: { end: recordingWindow.end + 600, start: recordingWindow.start + 600 } },
		],
		"firmware",
	)
	check(
		"overlap · overlapping recordings measure as one window",
		twice.length === 1 && twice[0]?.end === recordingWindow.end + 600,
	)

	// The window Hackatime is asked about is clipped to the week the link counts: a recording from another week counts only where the two overlap.
	check(
		"overlap · a window inside the week is asked about whole",
		clipWindow({ end: 200, start: 100 }, { fromSeconds: 0, toSeconds: 300 })?.end === 200,
	)
	check(
		"overlap · a window past the week is clipped to it",
		clipWindow({ end: 400, start: 250 }, { fromSeconds: 0, toSeconds: 300 })?.end === 300,
	)
	check(
		"overlap · a window outside the week is not asked about",
		clipWindow({ end: 400, start: 350 }, { fromSeconds: 0, toSeconds: 300 }) === null,
	)
	check("overlap · with no week the window stands", clipWindow({ end: 400, start: 350 }, null)?.start === 350)

	// Hackatime's answer is cached per window. Only a window it was measured for counts, and a value this did not write counts for nothing.
	const measured = parseCachedOverlap({
		windows: [{ end: recordingWindow.end, seconds: 7200, start: recordingWindow.start }],
	})
	check("overlap · a measured window is read back", measured?.length === 1)
	check(
		"overlap · a measured window answers with Hackatime's seconds",
		overlapFromCache([recordingWindow], measured) === 7200,
	)
	check(
		"overlap · a window never measured is unchecked, not zero",
		overlapFromCache([{ end: recordingWindow.end + 1, start: recordingWindow.start }], measured) === null,
	)
	check("overlap · no cache at all is unchecked", overlapFromCache([recordingWindow], null) === null)
	check("overlap · a shape this did not write is no measurement", parseCachedOverlap([{ end: 2, start: 1 }]) === null)
	check("overlap · a null cache is no measurement", parseCachedOverlap(null) === null)

	// The subtraction, as the ledger applies it. A journal entry claims two hours with a two-hour recording, beside a link reporting two hours tracked over the same period, and Hackatime says the same two hours sit inside the recording.
	const measuredLink = {
		cachedOverlap: { windows: [{ end: recordingWindow.end, seconds: 7200, start: recordingWindow.start }] },
		cachedSeconds: 7200,
		hackatimeProject: "firmware",
		hoursApproved: null,
	}
	const devlog = [
		{
			hoursApproved: null,
			hoursClaimed: 2,
			hoursSource: Source.MANUAL,
		},
	]
	const namedRecordings = { undated: [], unwindowed: false, windows: [named] }

	const deduped = rollUpHours(devlog, [measuredLink], null, namedRecordings)
	check(
		"rollup · the same sitting counts once, not twice",
		deduped.computedTotal === 2 && deduped.journalHours === 2 && deduped.hackatimeHours === 0,
		`got total ${deduped.computedTotal}, hackatime ${deduped.hackatimeHours}`,
	)
	check("rollup · the subtracted overlap is reported", deduped.hackatimeOverlapSeconds === 7200)
	check("rollup · a measured overlap is not unknown", !deduped.hackatimeOverlapUnknown)

	// Case 4: a recording on a tracked entry (not a devlog) names the project. Its sitting is not claimed through the journal, so the Hackatime time it covers does not count either.
	const trackedEntry = [{ hoursApproved: null, hoursClaimed: 2, hoursSource: Source.HACKATIME_TRACKED }]
	const notADevlog = rollUpHours(trackedEntry, [measuredLink], null, namedRecordings)
	check(
		"rollup · a recording with no devlog takes its Hackatime time out, and adds none",
		notADevlog.computedTotal === 0 && notADevlog.hackatimeHours === 0 && notADevlog.journalHours === 0,
		`got total ${notADevlog.computedTotal}`,
	)
	// The same holds for a deleted entry: the recording is still on Lapse, so Hackatime's time over it is still not counted.
	const deletedEntry = rollUpHours([], [measuredLink], null, namedRecordings)
	check(
		"rollup · a deleted entry's recording still takes its Hackatime time out",
		deletedEntry.computedTotal === 0 && deletedEntry.hackatimeHours === 0,
		`got total ${deletedEntry.computedTotal}`,
	)
	// A recording filmed in another week, naming this link, is taken out of it all the same.
	const otherWeek = rollUpHours([], [measuredLink], null, namedRecordings)
	check("rollup · a recording from another week takes its Hackatime time out", otherWeek.hackatimeHours === 0)

	// Case 2: a devlog whose recording names no project is still measured against the link. The label is missing, not the sitting: Hackatime's seconds inside the window are what comes off, and an unmeasured unnamed window is unchecked rather than counted.
	const unnamedRecordings = { undated: [], unwindowed: false, windows: [unnamed] }
	const unnamedTotal = rollUpHours(devlog, [measuredLink], null, unnamedRecordings)
	check(
		"rollup · a recording with no project name is deduplicated like a named one",
		unnamedTotal.computedTotal === 2
			&& unnamedTotal.hackatimeHours === 0
			&& unnamedTotal.hackatimeOverlapSeconds === 7200
			&& !unnamedTotal.hackatimeOverlapUnknown,
		`got total ${unnamedTotal.computedTotal}`,
	)

	// Case 3b: a recording naming another project does not touch this link, even on the same devlog.
	const otherTotal = rollUpHours(devlog, [measuredLink], null, { undated: [], unwindowed: false, windows: [otherName] })
	check(
		"rollup · a recording naming another project does not deduplicate this link",
		otherTotal.computedTotal === 4 && otherTotal.hackatimeHours === 2,
		`got total ${otherTotal.computedTotal}, hackatime ${otherTotal.hackatimeHours}`,
	)

	// A recording with no measurement yet: the overlap may exist and nothing here can say. Left in, and flagged.
	const coldLink = { ...measuredLink, cachedOverlap: null }
	const cold = rollUpHours(devlog, [coldLink], null, namedRecordings)
	check(
		"rollup · an unmeasured overlap is flagged and left in, not guessed",
		cold.hackatimeOverlapUnknown && cold.computedTotal === 4 && cold.hackatimeOverlapSeconds === 0,
		`unknown=${cold.hackatimeOverlapUnknown}, total=${cold.computedTotal}`,
	)

	// Coverage that could not be read through (Lapse unreachable) leaves the dated windows measured but the overlap unchecked: a recording's seconds may sit inside this link and nothing can say.
	const unwindowedTotal = rollUpHours(devlog, [measuredLink], null, { undated: [], unwindowed: true, windows: [named] })
	check(
		"rollup · unreadable coverage flags the overlap unknown while dated windows still deduct",
		unwindowedTotal.hackatimeOverlapUnknown
			&& unwindowedTotal.hackatimeHours === 0
			&& unwindowedTotal.hackatimeOverlapSeconds === 7200,
		`unknown=${unwindowedTotal.hackatimeOverlapUnknown}, hackatime ${unwindowedTotal.hackatimeHours}`,
	)

	// An account recording attached nowhere is an orphan: its window joins the coverage, so its Hackatime seconds come off a link even though no journal entry carries it. One already attached is not added twice, and an orphan with no usable window is kept as undated instead.
	const orphan = {
		createdAt: T,
		durationSeconds: 7200,
		hackatimeProject: "firmware",
		id: "orphan1",
		ownerId: "maker",
		playbackUrl: "https://example.invalid/v.mp4",
		thumbnailUrl: null,
		title: "Orphan sitting",
		visibility: "PUBLIC" as const,
	}
	const merged = accountRecordings({ attachedIds: ["attached1"], undated: [], unwindowed: false, windows: [] }, [
		orphan,
		{ ...orphan, id: "attached1" },
	])
	check(
		"rollup · an orphan account recording joins the coverage once",
		merged.windows.length === 1 && merged.windows[0]?.hackatimeProject === "firmware" && !merged.unwindowed,
		`windows ${merged.windows.length}, unwindowed ${merged.unwindowed}`,
	)
	const mergedUndated = accountRecordings(merged, [{ ...orphan, durationSeconds: 0, id: "orphan2" }])
	check(
		"rollup · an undated orphan is kept as undated, not dropped",
		!mergedUndated.unwindowed && mergedUndated.undated.some(undated => undated.id === "orphan2"),
	)

	// A measurement made for one week's share of a recording takes only that share off.
	const partial = {
		...measuredLink,
		cachedOverlap: { windows: [{ end: recordingWindow.end, seconds: 3600, start: recordingWindow.start }] },
	}
	const partialTotal = rollUpHours(devlog, [partial], null, namedRecordings)
	check(
		"rollup · the measured seconds are what comes off, not the whole recording",
		partialTotal.hackatimeHours === 1 && partialTotal.computedTotal === 3,
	)

	// Overlap can never take a link below zero: Hackatime's own counting can run a little over the link's total.
	check("rollup · a subtraction is capped at the link's own seconds", capSubtraction(3600, 7200) === 3600)
	check("rollup · nothing to subtract from subtracts nothing", capSubtraction(0, 7200) === 0)
	check("rollup · junk subtracts nothing", capSubtraction(Number.NaN, 7200) === 0)

	// A reviewer override is a decision, not a computed value, and stands. It is never reported as unchecked either, even when a recording could not be windowed.
	const overridden = rollUpHours(devlog, [{ ...measuredLink, hoursApproved: 5 }], null, namedRecordings)
	check(
		"rollup · a reviewer override is not deduplicated",
		overridden.hackatimeHours === 5 && overridden.computedTotal === 7 && !overridden.hackatimeOverlapUnknown,
		`got ${overridden.computedTotal}`,
	)
	const overriddenUnwindowed = rollUpHours(devlog, [{ ...measuredLink, hoursApproved: 5 }], null, {
		undated: [],
		unwindowed: true,
		windows: [],
	})
	check(
		"rollup · a reviewer override stands over unreadable coverage too",
		overriddenUnwindowed.computedTotal === 7 && !overriddenUnwindowed.hackatimeOverlapUnknown,
		`got ${overriddenUnwindowed.computedTotal}`,
	)

	// A tracked project linked to both phases: DESIGN keeps the shared stretch, so the BUILD link carries a
	// pair measurement and those seconds come off BUILD before any Lapse subtraction. The same sitting must not
	// be paid as design and build.
	const pairedLink = {
		cachedOverlap: { windows: [{ end: recordingWindow.end, seconds: 1800, start: recordingWindow.start }] },
		cachedPairOverlap: { from: recordingWindow.start, seconds: 3600, to: recordingWindow.end },
		cachedSeconds: 7200,
		hackatimeProject: "firmware",
		hoursApproved: null,
	}
	const pairedTotal = rollUpHours([], [pairedLink], null, namedRecordings)
	check(
		"rollup · the shared stretch comes off BUILD, before the recording deduction",
		pairedTotal.hackatimeHours === 0.5
			&& pairedTotal.hackatimePairOverlapSeconds === 3600
			&& pairedTotal.hackatimeOverlapSeconds === 1800
			&& !pairedTotal.hackatimePairOverlapUnknown,
		`got hackatime ${pairedTotal.hackatimeHours}, pair ${pairedTotal.hackatimePairOverlapSeconds}, lapse ${pairedTotal.hackatimeOverlapSeconds}`,
	)
	const pairedOverride = rollUpHours([], [{ ...pairedLink, hoursApproved: 5 }], null, namedRecordings)
	check(
		"rollup · a reviewer override on a paired link stands untouched",
		pairedOverride.hackatimeHours === 5 && pairedOverride.hackatimePairOverlapSeconds === 0,
		`got ${pairedOverride.hackatimeHours}`,
	)
	const pairedCold = rollUpHours([], [{ ...pairedLink, cachedPairOverlap: { seconds: "3600" } }], null)
	check(
		"rollup · an unreadable pair measurement is unchecked, not subtracted",
		pairedCold.hackatimePairOverlapUnknown && pairedCold.hackatimePairOverlapSeconds === 0,
		`unknown=${pairedCold.hackatimePairOverlapUnknown}`,
	)

	// Genuinely different work on the same project stays additive: an hour of building that was never recorded.
	const distinct = rollUpHours(
		devlog,
		[{ cachedOverlap: null, cachedSeconds: 3600, hackatimeProject: "firmware", hoursApproved: null }],
		null,
		{ undated: [], unwindowed: false, windows: [] },
	)
	check(
		"rollup · untracked hours still add to a journal entry",
		distinct.computedTotal === 3,
		`got ${distinct.computedTotal}`,
	)

	// The common case: nobody records anything, so the two tools add up as they always did.
	check(
		"rollup · an unrecorded project is unchanged",
		rollUpHours(devlog, [measuredLink], null, { undated: [], unwindowed: false, windows: [] }).computedTotal === 4,
	)

	// A frozen phase keeps the number it was approved at.
	check(
		"rollup · a frozen phase reports its frozen total",
		rollUpHours(devlog, [measuredLink], 9, namedRecordings).effectiveHours === 9,
	)

	// A link missing its fields is read as nothing, never as NaN.
	const missingOverride = rollUpHours(
		devlog,
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verification script over an untyped source
		[{ cachedSeconds: 7200, hackatimeProject: "firmware" }] as never,
		null,
		{ undated: [], unwindowed: false, windows: [] },
	)
	check(
		"rollup · a link missing hoursApproved is not read as an override",
		Number.isFinite(missingOverride.hackatimeHours),
	)
	check(
		"rollup · a link missing cachedSeconds counts as nothing rather than NaN",
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- verification script over an untyped source
		rollUpHours(devlog, [{ hoursApproved: null }] as never, null, { undated: [], unwindowed: false, windows: [] })
			.hackatimeHours === 0,
	)

	// Merging is what stops two windows describing one minute from counting it twice.
	check(
		"overlap · overlapping windows merge into one",
		mergeIntervals([
			{ end: 100, start: 0 },
			{ end: 150, start: 50 },
		]).length === 1,
	)
	check(
		"overlap · disjoint windows stay apart",
		mergeIntervals([
			{ end: 100, start: 0 },
			{ end: 300, start: 200 },
		]).length === 2,
	)

	// Without a start there is no window, and inventing one from the row's own created_at would subtract the wrong sitting's time.
	check("overlap · no recording start means no window", timelapseWindow(null, 7200) === null)
	check("overlap · a zero-length recording is no window", timelapseWindow(T, 0) === null)
}
export async function checkJustification(): Promise<void> {
	/* ── 6d. The Airtable justification columns ─────────────────────────────── */
	//
	// The `Justification - …` columns on a submission row are the evidence a grant reviewer reads, and the pipeline merges them into one blob on the row. Two things about them are pinned here, because both fail silently: a column we have nothing for must be left OUT of the payload rather than written blank (a blank erases the only record of evidence the base holds – the Lapse links on the pre-season rows came from the form and were never given to Postgres), and the technical-features column carries only the reviewer's technical-features box, never a dump of maker journal text.
	const { justificationValues, NO_FEATURES_RECORDED, reviewerTechnicalFeaturesCell, timelapseLinks } = await import(
		"../../src/lib/airtable/justification"
	)
	const { Phase: JustPhase, Theme: JustTheme } = await import("../../src/lib/enums")
	{
		const description = "A moonboard case, 3D printed in PLA."
		const source = {
			bomItems: [{ name: "PLA filament", purpose: "the case itself", quantity: 2 }],
			description,
			hackatimeProjects: ["firmware"],
			hackatimeUserId: "8539",
			lapseLinks: ["https://lapse.hackclub.com/timelapse/abc"],
			workSessions: [
				{
					content: "Modelled it and printed a test fit.",
					createdAt: new Date("2026-10-06T10:00:00Z"),
					effectiveDate: "2026-10-06",
					hoursClaimed: 3,
					title: "Modelling",
				},
			],
		}

		// The reviewer's cell is their own box contents, trimmed, and nothing about the build is copied there.
		check(
			"justification · the technical features are the reviewer's own words",
			reviewerTechnicalFeaturesCell("  KiCad PCB.  ") === "KiCad PCB.",
		)
		check(
			"justification · no reviewer words writes the never-empty marker",
			reviewerTechnicalFeaturesCell(null) === NO_FEATURES_RECORDED,
			reviewerTechnicalFeaturesCell(null),
		)

		const values = justificationValues(source, {
			eventStart: new Date("2026-10-05T00:00:00.000Z"),
			phase: JustPhase.DESIGN,
			theme: JustTheme.PCB,
		})
		check("justification · the Hackatime account is written", values.hackatimeId === "8539")
		check(
			"justification · a Hackatime project carries the week it was tracked in",
			values.hackatimeProjects === "firmware (2026-10-05 to 2026-10-11)",
			values.hackatimeProjects,
		)
		check("justification · the Lapse links are written", values.lapseLinks === source.lapseLinks[0])

		// The rule that keeps a re-sync from destroying evidence: an evidence column we have nothing for is left out of the payload, not written as an empty string. Airtable treats an empty string as "clear this cell".
		const bare = justificationValues(
			{
				bomItems: [],
				description: null,
				hackatimeProjects: [],
				hackatimeUserId: null,
				lapseLinks: [],
				workSessions: [],
			},
			{ eventStart: new Date("2026-10-05T00:00:00.000Z"), phase: JustPhase.BUILD, theme: JustTheme.PCB },
		)
		check(
			"justification · an empty evidence column is omitted, not blanked",
			Object.keys(bare).length === 1 && bare.specificTechnicalFeatures === NO_FEATURES_RECORDED,
			bare.specificTechnicalFeatures,
		)

		// A recording is watched on Lapse by its own id; a row with no Lapse id is watched at its playback URL.
		check(
			"justification · a Lapse timelapse is watched on Lapse",
			timelapseLinks([{ externalId: "abc", playbackUrl: null }])[0] === "https://lapse.hackclub.com/timelapse/abc",
		)
		check(
			"justification · a timelapse with no Lapse id is watched where it was put",
			timelapseLinks([{ externalId: null, playbackUrl: "https://cdn.test/a.mp4" }])[0] === "https://cdn.test/a.mp4",
		)
	}
}
