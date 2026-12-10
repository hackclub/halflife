import type { z } from "zod"
import { checkHackatimeOverlap, checkHackatimeSeconds, checkHcb, checkJustification } from "./ledger"
import {
	checkCountdown,
	checkFetchRetry,
	checkJournalImages,
	checkPrinterAwards,
	checkReviewStages,
	checkTickets,
	checkUploadKeys,
	checkVideoSignatures,
} from "./platform"
import { checkBomCsv, checkRepoFiles, checkRepoRefs } from "./repo"
import { check } from "./shared"

export async function bodies(): Promise<void> {
	const { onboardingStepSchema } = await import("../../src/lib/schemas/onboarding")
	const { projectUpdateSchema, submitSchema } = await import("../../src/lib/schemas/project")
	const { sessionCreateSchema } = await import("../../src/lib/schemas/session")
	const { createPostSchema, likeSchema } = await import("../../src/lib/schemas/feed")
	const { bomImportSchema, repoSyncSettingsSchema } = await import("../../src/lib/schemas/project")
	const { purchaseSchema } = await import("../../src/lib/schemas/shop")
	const { setGoalSchema } = await import("../../src/lib/schemas/goal")
	const { createReportSchema } = await import("../../src/lib/schemas/report")
	const { shopRegionSchema, itemRegionPriceSchema } = await import("../../src/lib/schemas/admin")
	const { programEventCreateSchema, programEventUpdateSchema } = await import("../../src/lib/schemas/admin")
	const { shopRegionPreferenceSchema } = await import("../../src/lib/schemas/shop")

	const journal = "x".repeat(200)

	const cases: [string, z.ZodType, unknown][] = [
		["onboarding · experience", onboardingStepSchema, { experience: "A_LITTLE", step: "experience" }],
		["onboarding · week", onboardingStepSchema, { step: "week" }],
		["onboarding · project", onboardingStepSchema, { description: "Three keys.", step: "project", title: "Macropad" }],
		["onboarding · idea", onboardingStepSchema, { starterProjectId: null, step: "idea" }],
		["onboarding · tier", onboardingStepSchema, { requestedTier: 2, step: "tier" }],
		["onboarding · tracking", onboardingStepSchema, { dismissed: false, step: "tracking" }],
		["addProject", projectUpdateSchema, { description: "Three keys.", requestedTier: 1, title: "Macropad" }],
		["setProjectTier", projectUpdateSchema, { requestedTier: 3 }],
		["takeStarter", projectUpdateSchema, { requestedTier: 1, starterProjectId: "starbie" }],
		["dropStarter", projectUpdateSchema, { starterProjectId: null }],
		[
			"logSession",
			sessionCreateSchema,
			{
				content: journal,
				hoursClaimed: 1.5,
				phase: "DESIGN",
				timelapses: [{ lapseId: "cm1lapse0000timelapse" }],
				title: "Routed it",
			},
		],
		[
			"logSession · no clips",
			sessionCreateSchema,
			{ content: journal, hoursClaimed: 2, phase: "BUILD", timelapses: [], title: "Soldered" },
		],
		[
			"postReel · idea",
			createPostSchema,
			{
				caption: "hello there",
				checkpointKey: "w1-reel-idea",
				kind: "IDEA",
				objectKey: "posts/u/a.mp4",
				themeProjectId: "cmxxxxxxxxxxxxxxxxxxxxxxx",
			},
		],
		[
			"postReel · progress",
			createPostSchema,
			{
				caption: "ten hours in",
				checkpointKey: "w3-reel-2",
				kind: "PROGRESS",
				objectKey: "posts/u/a.mp4",
				themeProjectId: null,
			},
		],
		[
			"postReel · closing",
			createPostSchema,
			{
				caption: "week done",
				checkpointKey: "w10-reel-submission",
				kind: "SUBMISSION",
				objectKey: "posts/u/a.mp4",
				themeProjectId: null,
			},
		],
		["submitPhase", submitSchema, { attachmentKeys: ["sessions/u/cart.png"], notes: "it works", phase: "DESIGN" }],
		["submitPhase · no notes", submitSchema, { attachmentKeys: [], phase: "BUILD" }],
		[
			"submitPhase · demo video",
			submitSchema,
			{ attachmentKeys: [], demoVideoKey: "posts/u/demo.mp4", phase: "BUILD" },
		],
		// Declining is a plain flag like the partial agreement: absent means false, and strict mode still refuses unknown keys.
		["submitPhase · declined funding", submitSchema, { fundingDeclined: true, phase: "DESIGN" }],
		// The printer branch carries a machine and the two funding branches must not. The store sends `{ goal }` alone for those, so a schema that grew a required printer would break every one of them at once.
		["setGoal · printer", setGoalSchema, { goal: "PRINTER", printerGoalId: "bambu-a1-mini" }],
		["setGoal · funding all weeks", setGoalSchema, { goal: "FULL_FUNDING" }],
		["setGoal · funding some weeks", setGoalSchema, { goal: "PARTIAL_FUNDING" }],
		["like", likeSchema, { liked: true }],
		["shopRegion", shopRegionSchema, { id: "eu", name: "Europe" }],
		["itemRegionPrice", itemRegionPriceSchema, { priceCredits: 40, regionId: "eu" }],
		["itemRegionPrice · clear", itemRegionPriceSchema, { priceCredits: null, regionId: "eu" }],
		["shopRegionPreference", shopRegionPreferenceSchema, { regionId: "eu" }],
		["shopRegionPreference · default", shopRegionPreferenceSchema, { regionId: null }],
		[
			"report",
			createReportSchema,
			{ details: "same clip five times", reason: "SPAM", target: "REEL", targetId: "cmxxxxxxxxxxxxxxxxxxxxxxx" },
		],
		[
			"buy",
			purchaseSchema,
			{
				deliveryPreference: "SHIP",
				idempotencyKey: "01234567-89ab-cdef-0123-456789abcdef",
				quantity: 1,
				shopItemId: "printer-ender-3-v3-se",
			},
		],
		["repoSync · on", repoSyncSettingsSchema, { enabled: true, repo: "https://github.com/maker/hackpad" }],
		["repoSync · off", repoSyncSettingsSchema, { enabled: false }],
		// The import body is optional in full: an empty POST is the preview, which is the harmless act, and the client only says `apply` when it means it.
		["bomImport · preview", bomImportSchema, {}],
		["bomImport · apply replace", bomImportSchema, { apply: true, replace: true }],
		[
			"onboarding · repo step",
			onboardingStepSchema,
			{ enabled: true, repo: "https://github.com/maker/hackpad", step: "repo" },
		],
		["onboarding · repo skipped", onboardingStepSchema, { enabled: false, step: "repo" }],
		[
			"programEvent · create",
			programEventCreateSchema,
			{
				colour: "CORAL",
				description: "Bring whatever is stuck.",
				endsAt: "2026-10-13T20:00:00.000Z",
				published: true,
				repeatWeeks: 4,
				startsAt: "2026-10-13T19:00:00.000Z",
				title: "Weekly office hours",
			},
		],
		// The whole series is a create-only field: an edit moves one occurrence.
		["programEvent · edit", programEventUpdateSchema, { colour: "SKY", endsAt: null, title: "Moved to 8" }],
	]

	// The sync target is a repo URL the picker offered, and only that: a bare `owner/name` cannot say which forge it means, and a host-less slug is not something a picker produces.
	check(
		"body · repoSync rejects a bare slug",
		!repoSyncSettingsSchema.safeParse({ enabled: true, repo: "maker/hackpad" }).success,
	)
	check(
		"body · repoSync accepts a GitLab nested-group URL",
		repoSyncSettingsSchema.safeParse({ enabled: true, repo: "https://gitlab.com/group/sub/repo" }).success,
	)
	// A repo field wants a repository. An Onshape document is one CAD file opened in a browser, so in the repo column it is read as the project's source and is found out at submission. Refused where it is typed, and pointed at the demo links.
	const onshapeDoc = "https://cad.onshape.com/documents/abc123/w/def456/e/ghi789"
	check(
		"body · a project repo refuses an Onshape document",
		!projectUpdateSchema.safeParse({ githubRepo: onshapeDoc }).success,
	)
	check(
		"body · a project repo still accepts another forge",
		projectUpdateSchema.safeParse({ githubRepo: "https://codeberg.org/maker/hackpad" }).success,
	)
	const { validateRepoField } = await import("../../src/lib/repo")
	check("repo field · an Onshape link is refused", validateRepoField("cad.onshape.com/documents/abc123").error !== null)
	check(
		"repo field · a lookalike host is not Onshape",
		validateRepoField("https://onshape.example.com/me/repo").error === null,
	)
	// An empty body is a preview, not a write: the defaults have to be false on both axes or a stray POST would replace the list.
	const importDefaults = bomImportSchema.safeParse({})
	check(
		"body · bomImport defaults to a preview, not a write",
		importDefaults.success && !importDefaults.data.apply && !importDefaults.data.replace,
	)
	check("body · bomImport rejects an unknown field", !bomImportSchema.safeParse({ write: true }).success)

	// The review email's project identity is a pair of Airtable override columns. email-tools only forwards a Loops field whose value changed, so these are separate fields the decision writes; a typo in either name means the workflow silently ignores it and the email names the wrong project.
	const { reviewOverrideValues } = await import("../../src/lib/airtable/sync-labels")
	const { LOOPS_REVIEW_OVERRIDE } = await import("../../src/lib/airtable/schema")
	const overrides = reviewOverrideValues("Macropad", 3)
	check(
		"loops overrides · name the decided project",
		overrides[LOOPS_REVIEW_OVERRIDE.projectName]?.startsWith("Macropad") === true,
	)
	check(
		"loops overrides · name the decided week",
		overrides[LOOPS_REVIEW_OVERRIDE.projectWeek]?.startsWith("Week 3") === true,
	)
	check(
		"loops overrides · use the columns email-tools reads as overrides",
		Object.keys(overrides).every(field => field.startsWith("Loops - Override - ")),
	)

	await checkFetchRetry()
	await checkUploadKeys()
	await checkVideoSignatures()
	await checkReviewStages()
	await checkHcb()
	await checkHackatimeSeconds()
	await checkHackatimeOverlap()
	await checkPrinterAwards()
	await checkJournalImages()
	await checkRepoFiles()
	await checkBomCsv()
	await checkCountdown()
	await checkRepoRefs()
	await checkTickets()
	await checkJustification()

	for (const [name, schema, body] of cases) {
		const parsed = schema.safeParse(body)
		check(
			`body · ${name}`,
			parsed.success,
			parsed.success ? "" : parsed.error.issues.map(i => `${i.path.join(".") || "(root)"} ${i.message}`).join("; "),
		)
	}
}
