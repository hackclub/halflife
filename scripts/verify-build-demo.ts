import { Phase, PhaseStatus, Theme } from "../src/lib/enums"
import { HttpError } from "../src/lib/errors"
import db from "../src/lib/prisma8"
import { formatDbTimestamp } from "../src/lib/time"

/**
 * End-to-end check of the build hand-in gate in `submitPhase`.
 *
 * A build hands in evidence with the submission: the demo video of it working attached as `demoVideoKey`, or – when the maker says it does not work yet – a write-up of why it does not work in the notes instead. The sheet asks which and refuses to carry on without the matching evidence, and the server holds the same gate, so a hand-in that bypasses the sheet cannot reach review with nothing to judge it by. Neither half is visible to the compiler, so both are asserted here against a scratch database:
 *
 * 1. A build with neither video nor write-up is refused, as is one whose write-up is a shrug.
 * 2. A build with a real write-up gets past the demo gate (it is then refused by the repo checks in this fixture, which is the point: the refusal moved on).
 * 3. A demo key that was never confirmed, or is somebody else's, is refused as evidence like any other upload.
 * 4. A confirmed demo video is stored on the hand-in, and a design carrying one is refused.
 *
 * Run with `bun run verify:build-demo` against a scratch database. Fixture users are deleted at the end.
 */

let failures = 0
function check(label: string, actual: unknown, expected: unknown) {
	const pass = JSON.stringify(actual) === JSON.stringify(expected)
	if (!pass) failures++
	console.log(
		`${pass ? "PASS" : "FAIL"}  ${label}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
	)
}

const DEMO_MESSAGE = "Attach a video of the project working before submitting this build"
const WRITEUP =
	"The display initialises but stays blank because the reset pin is floating. Next revision ties it through a 10k to 3V3."
const DESCRIPTION =
	"A macropad with three keys and a rotary encoder, built on a custom PCB and driven by a small firmware the maker wrote from scratch."

async function main() {
	const { submitPhase } = await import("../src/lib/submissions")
	const { ensureThemeProject } = await import("../src/lib/provisioning")

	const stamp = Date.now()
	const users: string[] = []

	async function fixture(label: string) {
		const user = await db.orm.public.User.create({
			email: `build-demo-${label}-${stamp}@example.test`,
			joinedProgramAt: formatDbTimestamp(new Date()),
			name: `Build Demo ${label}`,
			verificationStatus: "verified",
		})
		users.push(user.id)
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

	// What `submitPhase` said, or "OK" when the hand-in went through. Argument order matches the function: notes, carts, demo video, then the rest the fixture leaves at their defaults.
	async function attempt(run: () => Promise<unknown>): Promise<string> {
		try {
			await run()
			return "OK"
		} catch (err) {
			return err instanceof HttpError ? err.message : String(err)
		}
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
	const honestOutcome = await attempt(() => submitPhase(honest.user.id, honest.project.id, Phase.BUILD, WRITEUP))
	check("a build with a failure write-up passes the demo gate", honestOutcome.includes(DEMO_MESSAGE), false)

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
		byteSize: 12345,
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

	for (const id of users) await db.orm.public.User.where({ id }).delete()
	console.log(failures === 0 ? "\nAll build demo checks passed." : `\n${failures} check(s) failed.`)
	await db.close()
	process.exit(failures === 0 ? 0 : 1)
}

try {
	await main()
} catch (err) {
	console.error(err)
	await db.close()
	process.exit(1)
}
