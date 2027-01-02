import { describe, expect, test } from "bun:test"
import { COINS_PER_HOUR } from "@/lib/config/printers"
import { WARMUP_WEEK_ID } from "@/lib/config/program"
import { PhaseStatus } from "@/lib/enums"
import type { StoreSnapshot } from "@/lib/queries/store"
import { DESIGN_CLOSED_REASON, deriveTrail, EMPTY, PASSED_REASON } from "@/lib/trail"
import type { Project } from "@/lib/types"

const NOW = Date.UTC(2026, 0, 5, 12)

function snapshot(over: Partial<StoreSnapshot> = {}): StoreSnapshot {
	return {
		bankedCoins: 0,
		coins: 0,
		designDeadlineAt: null,
		designHandInUntil: {},
		experience: null,
		goalId: "ender-3-v3-se",
		hackatimeStaleWeeks: [],
		journalWindow: { earliest: "2026-01-05", today: "2026-01-05" },
		manualHoursByDay: {},
		now: NOW,
		offBookHours: {},
		onboardingDone: false,
		overlapUncheckedWeeks: [],
		owedReels: [],
		participantGoal: null,
		phaseStatusByWeek: {},
		programTimezone: "UTC",
		progress: {},
		projectIdByWeek: {},
		projects: [],
		reopenedWeeks: [],
		streak: 0,
		viewer: { canAccessAdmin: false, id: "u1", image: null, isAdmin: false, isReviewer: false, name: "Maker" },
		warmups: {},
		warmupsCloseAt: NOW + 1_000_000,
		weekClosesAt: {},
		weekExtensions: {},
		weekOpensAt: {},
		...over,
	}
}

const doneEntry = (minutes: number) => ({ ...EMPTY, done: true, minutes })

describe("the design deadline over the trail", () => {
	const deadline = NOW - 1000
	// Week 2 has passed on its (already capped) close, with hours logged and nothing handed in.
	const passedWeek = (over: Partial<StoreSnapshot>) =>
		snapshot({
			offBookHours: { 2: 10 },
			progress: { "w2-project": doneEntry(0), "w2-reel-idea": doneEntry(0) },
			weekClosesAt: { 2: deadline },
			weekOpensAt: { 2: NOW - 2_000_000 },
			...over,
		})

	test("a design week's Submit stays shut once the deadline has closed it, even with hours logged", () => {
		expect(deriveTrail(passedWeek({ designDeadlineAt: deadline }), NOW).isUnlocked("w2-submit")).toBe(false)
	})

	test("a returned design keeps its Submit open past the deadline while it can still be handed in", () => {
		const returned = {
			designDeadlineAt: deadline,
			phaseStatusByWeek: { 2: PhaseStatus.update_requested },
			progress: { "w2-submit": doneEntry(0) },
		}
		const open = deriveTrail(passedWeek({ ...returned, designHandInUntil: { 2: NOW + 5000 } }), NOW)
		expect(open.isUnlocked("w2-submit")).toBe(true)
		expect(open.currentCheckpointId).toBe("w2-submit")
		expect(open.deadlineOf(open.weekOf(2))).not.toBe(open.weekDeadline(2))

		const over = deriveTrail(passedWeek({ ...returned, designHandInUntil: { 2: NOW } }), NOW)
		expect(over.isUnlocked("w2-submit")).toBe(false)
	})

	test("a wiped rejection's passed week reopens its New project until the deadline, when no project holds it", () => {
		const reopened = { progress: {}, reopenedWeeks: [2] }
		const open = deriveTrail(passedWeek({ ...reopened, designDeadlineAt: NOW + 5000 }), NOW)
		expect(open.isUnlocked("w2-project")).toBe(true)
		expect(open.lockReason("w2-project")).toBeNull()

		const closed = deriveTrail(passedWeek({ ...reopened, designDeadlineAt: deadline }), NOW)
		expect(closed.isUnlocked("w2-project")).toBe(false)
		expect(closed.lockReason("w2-project")).toBe(PASSED_REASON)
	})

	test("a passed design week that was not wiped keeps its New project shut", () => {
		const notWiped = { progress: {}, reopenedWeeks: [] }
		const trail = deriveTrail(passedWeek({ ...notWiped, designDeadlineAt: NOW + 5000 }), NOW)
		expect(trail.isUnlocked("w2-project")).toBe(false)
		expect(trail.lockReason("w2-project")).toBe(PASSED_REASON)
	})

	test("a reopened week whose project already exists keeps its New project shut", () => {
		const held = { progress: {}, projectIdByWeek: { 2: "project-2" }, reopenedWeeks: [2] }
		const trail = deriveTrail(passedWeek({ ...held, designDeadlineAt: NOW + 5000 }), NOW)
		expect(trail.isUnlocked("w2-project")).toBe(false)
		expect(trail.lockReason("w2-project")).toBe(PASSED_REASON)
	})

	test("a reopened design takes new entries past the deadline, and its Submit whatever the hours say", () => {
		const reopened = {
			designDeadlineAt: deadline,
			designHandInUntil: { 2: NOW + 5000 },
			offBookHours: {},
			phaseStatusByWeek: { 2: PhaseStatus.update_requested },
			progress: {
				"w2-entry-1": doneEntry(60),
				"w2-project": doneEntry(0),
				"w2-reel-idea": doneEntry(0),
			},
			weekClosesAt: { 2: NOW + 5000 },
		}
		const trail = deriveTrail(passedWeek(reopened), NOW)
		expect(trail.isUnlocked("w2-entry-1")).toBe(true)
		expect(trail.isUnlocked("w2-entry-2")).toBe(true)
		expect(trail.isUnlocked("w2-submit")).toBe(true)
	})

	test("Submit stays shut on an open week whose design can't be handed in", () => {
		const trail = deriveTrail(passedWeek({ designDeadlineAt: deadline, weekClosesAt: { 2: NOW + 5000 } }), NOW)
		expect(trail.isUnlocked("w2-entry-1")).toBe(true)
		expect(trail.isUnlocked("w2-submit")).toBe(false)
		expect(trail.lockReason("w2-submit")).toBe(DESIGN_CLOSED_REASON)
	})

	test("a passed design week still takes a late hand-in when no deadline is set", () => {
		expect(deriveTrail(passedWeek({ designDeadlineAt: null }), NOW).isUnlocked("w2-submit")).toBe(true)
	})

	test("the trail names the design deadline for the shell, and says when it has passed", () => {
		const ahead = deriveTrail(passedWeek({ designDeadlineAt: NOW + 5000 }), NOW)
		expect(ahead.designDeadlineAt).toBe(NOW + 5000)
		expect(ahead.designDeadline).toContain("at")
		expect(ahead.designDeadlinePassed).toBe(false)

		const behind = deriveTrail(passedWeek({ designDeadlineAt: NOW - 1 }), NOW)
		expect(behind.designDeadlinePassed).toBe(true)

		const none = deriveTrail(passedWeek({ designDeadlineAt: null }), NOW)
		expect(none.designDeadline).toBeNull()
		expect(none.designDeadlineAt).toBeNull()
		expect(none.designDeadlinePassed).toBe(false)
	})

	test("a build week's Submit is not held by the design deadline", () => {
		const trail = deriveTrail(
			snapshot({
				designDeadlineAt: deadline,
				offBookHours: { 6: 10 },
				weekClosesAt: { 6: deadline },
				weekOpensAt: { 6: NOW - 2_000_000 },
			}),
			NOW,
		)
		expect(trail.isUnlocked("w6-submit")).toBe(true)
	})
})

describe("deriveTrail", () => {
	test("reads the clock for opening and closing a week", () => {
		const trail = deriveTrail(snapshot({ weekClosesAt: { 1: NOW + 1 }, weekOpensAt: { 1: NOW - 1 } }), NOW)
		expect(trail.weekStarted(1)).toBe(true)
		expect(trail.weekPassed(1)).toBe(false)
		expect(deriveTrail(snapshot({ weekClosesAt: { 1: NOW } }), NOW).weekPassed(1)).toBe(true)
	})

	test("sums journal minutes and tracked time into a week's hours", () => {
		const trail = deriveTrail(snapshot({ offBookHours: { 1: 1 }, progress: { "w1-entry-1": doneEntry(60) } }), NOW)
		expect(trail.weekHours(1)).toBe(2)
		expect(trail.hoursOf(trail.weekOf(1))).toBe(2)
	})

	test("unlocks the next entry only once the one before it is done", () => {
		const trail = deriveTrail(snapshot({ weekOpensAt: { 2: NOW - 1 } }), NOW)
		expect(trail.isUnlocked("w2-project")).toBe(true)
		expect(trail.isUnlocked("w2-entry-1")).toBe(false)
		expect(trail.lockReason("w2-entry-1")).toContain("New project")

		const after = deriveTrail(
			snapshot({
				progress: { "w2-project": doneEntry(0), "w2-reel-idea": doneEntry(0) },
				weekOpensAt: { 2: NOW - 1 },
			}),
			NOW,
		)
		expect(after.isUnlocked("w2-entry-1")).toBe(true)
	})

	test("a week whose hours are tracked but not written up can still be submitted", () => {
		// Ten Hackatime hours and no devlog: the reel clock is at zero, so no progress reel is due and Submit
		// must not wait on one. Reading the reel against the week's total made this a deadlock.
		const trail = deriveTrail(
			snapshot({
				offBookHours: { 2: 10 },
				progress: { "w2-project": doneEntry(0), "w2-reel-idea": doneEntry(0) },
				weekOpensAt: { 2: NOW - 1 },
			}),
			NOW,
		)
		expect(trail.weekHours(2)).toBe(10)
		expect(trail.reelHours(2)).toBe(0)
		expect(trail.isUnlocked("w2-reel-1")).toBe(false)
		expect(trail.isUnlocked("w2-submit")).toBe(true)
	})

	test("a reel the written devlogs have earned still holds Submit", () => {
		// The same tracked time, now written up onto one entry: the reel is due, so it gates the week as usual.
		const trail = deriveTrail(
			snapshot({
				offBookHours: { 2: 10 },
				progress: {
					"w2-entry-1": doneEntry(0),
					"w2-project": doneEntry(0),
					"w2-reel-idea": doneEntry(0),
				},
				weekOpensAt: { 2: NOW - 1 },
			}),
			NOW,
		)
		expect(trail.reelHours(2)).toBe(10)
		expect(trail.isUnlocked("w2-reel-1")).toBe(true)
		expect(trail.isUnlocked("w2-submit")).toBe(false)
		expect(trail.lockReason("w2-submit")).toContain("5h progress reel")
	})

	test("projects the coins of unreviewed weeks, skipping decided ones", () => {
		const trail = deriveTrail(
			snapshot({
				offBookHours: { 1: 10 },
				phaseStatusByWeek: { 2: "approved", 3: "rejected" },
				weekOpensAt: { 1: NOW - 1 },
			}),
			NOW,
		)
		const earnFrom = trail.weeks[0]?.earnFrom ?? 0
		expect(trail.pendingCoins(1)).toBe(Math.max(0, 10 - earnFrom) * COINS_PER_HOUR)
		expect(trail.pendingCoins(3)).toBe(Math.max(0, 10 - earnFrom) * COINS_PER_HOUR)
	})

	test("a returned week's Submit is current ahead of the next undone checkpoint", () => {
		const trail = deriveTrail(
			snapshot({
				offBookHours: { 2: 10 },
				phaseStatusByWeek: { 2: "update_requested" },
				progress: {
					"w2-project": doneEntry(0),
					"w2-reel-idea": doneEntry(0),
					"w2-submit": doneEntry(0),
				},
				weekOpensAt: { 1: NOW - 1, 2: NOW - 1 },
			}),
			NOW,
		)
		expect(trail.currentCheckpointId).toBe("w2-submit")

		// The same returned week after its Monday-to-Sunday window ran out: the puck reads shut, but the design deadline is still open, so it is still where next points.
		const passed = deriveTrail(
			snapshot({
				designDeadlineAt: NOW + 100_000,
				offBookHours: { 2: 10 },
				phaseStatusByWeek: { 2: "update_requested" },
				progress: {
					"w2-project": doneEntry(0),
					"w2-reel-idea": doneEntry(0),
					"w2-submit": doneEntry(0),
				},
				weekClosesAt: { 2: NOW - 1000 },
				weekOpensAt: { 1: NOW - 1, 2: NOW - 1 },
			}),
			NOW,
		)
		expect(passed.currentCheckpointId).toBe("w2-submit")
	})

	test("finds a warm-up by project and addresses its checkpoints by id", () => {
		const project: Project = {
			buildStatus: PhaseStatus.draft,
			coverImageKey: null,
			description: "A synth.",
			designStatus: PhaseStatus.draft,
			githubRepo: null,
			id: "warm1",
			name: "Synth",
			starter: false,
			starterProjectId: null,
			tier: 1,
			weekId: WARMUP_WEEK_ID,
		}
		const trail = deriveTrail(
			snapshot({
				projects: [project],
				warmups: { warm1: { closesAt: NOW + 1000, offBookHours: 2, phase: "design" } },
			}),
			NOW,
		)
		const week = trail.warmupWeekOf("warm1")
		if (!week) throw new Error("the warm-up has no week")
		expect(week.id).toBe(WARMUP_WEEK_ID)
		expect(week.checkpoints.at(-1)?.id).toBe("wu-warm1-submit")
		expect(trail.hoursOf(week)).toBe(2)
		expect(trail.passedOf(week)).toBe(false)
	})
})
