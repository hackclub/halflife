import { Phase, PhaseStatus, Theme } from "../src/lib/enums"
import { HttpError } from "../src/lib/errors"
import db from "../src/lib/prisma8"
import { formatDbTimestamp } from "../src/lib/time"
import { createChecker } from "./lib/verify"

/**
 * End-to-end check of the build hand-in gate in `submitPhase`.
 *
 * A build hands in evidence with the submission: the demo video of it working attached as `demoVideoKey`, or – when the maker says it does not work yet – a failure write-up in two halves instead, what broke and how the maker would fix it, at least 300 characters in each. The sheet asks which and refuses to carry on without the matching evidence, and the server holds the same gate, so a hand-in that bypasses the sheet cannot reach review with nothing to judge it by. Neither half is visible to the compiler, so both are asserted here against a scratch database:
 *
 * 1. A build with neither video nor write-up is refused, as is one whose write-up is a shrug, and as is one with only one half of the write-up at length.
 * 2. A build with a real write-up gets past the demo gate (it is then refused by the repo checks in this fixture, which is the point: the refusal moved on), and one handing in a video and a write-up together is refused.
 * 3. A demo key that was never confirmed, or is somebody else's, is refused as evidence like any other upload.
 * 4. A confirmed demo video is stored on the hand-in, and a design carrying one is refused.
 *
 * Run with `bun run verify:build-demo` against a scratch database. Fixture users are deleted at the end.
 */

const checker = createChecker()
const { check } = checker

/** Scratch fixture users, deleted in the finally below even when a check throws. */
const scratchUserIds: string[] = []

const DEMO_MESSAGE = "Attach a video of the project working before submitting this build"
const WHAT_BROKE =
	"The display initialises but stays blank every time, including on the unmodified demo sketch, and a second board does the same so it is not a dead panel. Continuity from the reset line to the RP2040 shows the line floating, and the logic analyser shows reset never leaves the low state after power-up, which matches the blank screen exactly."
const HOW_TO_FIX =
	"Pull the reset pin up through a 10k resistor to 3V3 so it cannot float at power-up, and bodge the same change onto this board with a jumper wire from the pin to 3V3 through the resistor to prove the diagnosis first. Then rerun the demo sketch, watch the display clear to the test pattern, and carry the pull-up into the next board revision."
const DESCRIPTION =
	"A macropad with three keys and a rotary encoder, built on a custom PCB and driven by a small firmware the maker wrote from scratch."

// What `submitPhase` said, or "OK" when the hand-in went through.
async function attempt<T>(run: () => Promise<T>): Promise<string> {
	try {
		await run()
		return "OK"
	} catch (err) {
		return err instanceof HttpError ? err.message : String(err)
	}
}

async function main() {
	const { submitPhase } = await import("../src/lib/submissions")
	const { ensureThemeProject } = await import("../src/lib/provisioning")

	const stamp = Date.now()

	async function fixture(label: string) {
		const user = await db.orm.public.User.create({
			email: `build-demo-${label}-${stamp}@example.test`,
			joinedProgramAt: formatDbTimestamp(new Date()),
			name: `Build Demo ${label}`,
			verificationStatus: "verified",
		})
		scratchUserIds.push(user.id)
		const project = await ensureThemeProject(user.id, Theme.PCB)
		await db.orm.public.ThemeProject.where({ id: project.id }).update({
			coverImageKey: `covers/${user.id}/cover.png`,
			description: DESCRIPTION,
			designStatus: PhaseStatus.approved,
			title: `Build demo ${label}`,
		})
		await db.orm.public.WorkSession.create({
			content: "Assembled the board and soldered the headers.",
			effectiveDate: "2026-12-01",
			hoursClaimed: 5,
			phase: Phase.BUILD,
			themeProjectId: project.id,
			title: "Build sitting",
		})
		return { project, user }
	}

	const bare = await fixture("bare")
	check(
		"a build with no video and no write-up is refused",
		(await attempt(() => submitPhase(bare.user.id, bare.project.id, Phase.BUILD, null))).includes(DEMO_MESSAGE),
		true,
	)

	const shrug = await fixture("shrug")
	check(
		"a build with a shrug instead of a write-up is refused",
		(await attempt(() => submitPhase(shrug.user.id, shrug.project.id, Phase.BUILD, "it is broken"))).includes(
			DEMO_MESSAGE,
		),
		true,
	)

	const honest = await fixture("honest")
	const honestOutcome = await attempt(() =>
		submitPhase(honest.user.id, honest.project.id, Phase.BUILD, null, [], null, false, false, false, {
			failureHowToFix: HOW_TO_FIX,
			failureWhatBroke: WHAT_BROKE,
		}),
	)
	check("a build with a failure write-up passes the demo gate", honestOutcome.includes(DEMO_MESSAGE), false)

	const half = await fixture("half")
	check(
		"a build with only one half of the write-up at length is refused, naming the short half",
		(
			await attempt(() =>
				submitPhase(half.user.id, half.project.id, Phase.BUILD, null, [], null, false, false, false, {
					failureHowToFix: "tie it to 3V3",
					failureWhatBroke: WHAT_BROKE,
				}),
			)
		).includes("how you would fix it ("),
		true,
	)

	const ghost = await fixture("ghost")
	check(
		"a demo video that was never uploaded is refused",
		(
			await attempt(() =>
				submitPhase(ghost.user.id, ghost.project.id, Phase.BUILD, null, [], `posts/${ghost.user.id}/ghost.mp4`),
			)
		).includes("has not been confirmed"),
		true,
	)

	const foreign = await fixture("foreign")
	check(
		"a demo video that is somebody else's is refused",
		(
			await attempt(() =>
				submitPhase(foreign.user.id, foreign.project.id, Phase.BUILD, null, [], "posts/someone-else/demo.mp4"),
			)
		).includes("not yours"),
		true,
	)

	const filmed = await fixture("filmed")
	const demoKey = `posts/${filmed.user.id}/demo.mp4`
	await db.orm.public.UploadedObject.create({
		byteSize: 12_345,
		contentType: "video/mp4",
		folder: "posts",
		objectKey: demoKey,
		userId: filmed.user.id,
	})
	const handedIn = await submitPhase(
		filmed.user.id,
		filmed.project.id,
		Phase.BUILD,
		null,
		[],
		demoKey,
		false,
		false,
		false,
		{},
		{ force: true },
	)
	check("a confirmed demo video is stored on the hand-in", handedIn.demoVideoKey, demoKey)

	const both = await fixture("both")
	const bothKey = `posts/${both.user.id}/demo.mp4`
	await db.orm.public.UploadedObject.create({
		byteSize: 12_345,
		contentType: "video/mp4",
		folder: "posts",
		objectKey: bothKey,
		userId: both.user.id,
	})
	check(
		"a build handing in a demo video and a failure write-up together is refused",
		(
			await attempt(() =>
				submitPhase(both.user.id, both.project.id, Phase.BUILD, null, [], bothKey, false, false, false, {
					failureHowToFix: HOW_TO_FIX,
					failureWhatBroke: WHAT_BROKE,
				}),
			)
		).includes("not both"),
		true,
	)

	const design = await fixture("design")
	// The fixture's design stands approved, which refuses the hand-in for status before the demo check is reached.
	await db.orm.public.ThemeProject.where({ id: design.project.id }).update({ designStatus: PhaseStatus.draft })
	const designOutcome = await attempt(() =>
		submitPhase(
			design.user.id,
			design.project.id,
			Phase.DESIGN,
			null,
			[],
			`posts/${design.user.id}/demo.mp4`,
			false,
			false,
			false,
			{},
			{ force: true },
		),
	)
	console.log(`  (design hand-in said: ${designOutcome})`)
	check("a design carrying a demo video is refused", designOutcome.includes("only handed in with a build"), true)

	console.log(
		checker.failureCount() === 0 ? "\nAll build demo checks passed." : `\n${checker.failureCount()} check(s) failed.`,
	)
	process.exitCode = checker.failureCount() === 0 ? 0 : 1
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exitCode = 1
} finally {
	// Scratch fixtures are deleted even when a check threw mid-run, reverse order so dependents go first.
	for (const id of scratchUserIds.toReversed())
		await db.orm.public.User.where({ id })
			.delete()
			.catch(() => undefined)
	await db.close()
}
