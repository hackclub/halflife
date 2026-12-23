import { after } from "next/server"
import { markProjectCreated } from "@/lib/analytics"
import { AuditAction } from "@/lib/audit"
import { Role } from "@/lib/enums"
import { getOnboardingState, resetOnboarding, submitStep } from "@/lib/onboarding"
import { toOnboardingView } from "@/lib/onboarding-view"
import { assertWeekStarted } from "@/lib/program"
import { enableRepoSync } from "@/lib/repo-sync"
import { logGateAudit } from "@/lib/rpc/router-helpers"
import { sessionProcedure, writeProcedure, writeRoleProcedure } from "@/lib/rpc/server"
import { onboardingStepSchema } from "@/lib/schemas/onboarding"

/**
 * The first-checkpoint state machine: read the canonical view, submit one step, or (admins only) reset your own run.
 *
 * The week gate and the deferred side effects are the route's own, in the same order: `assertWeekStarted(1)` runs before any state change on every step, and the audit, the project-created analytics stamp and the repo-sync enable all happen `after()` the response, exactly as they did over REST. Every response keeps the `{ onboarding: view }` wrapper the clients already parse.
 */

export const onboardingRouter = {
	/** The canonical onboarding view for the caller. */
	getState: sessionProcedure.handler(async ({ context }) => ({
		onboarding: toOnboardingView(await getOnboardingState(context.gate.user.id)),
	})),

	/**
	 * An admin walking the first checkpoint again as a participant would.
	 *
	 * Their own onboarding only, never someone else's: this is for checking the flow, and there is no id to pass. Admin-only because the setup answers are otherwise taken once, and a participant resetting theirs could re-roll a starter project's tier lock.
	 */
	reset: writeRoleProcedure(Role.ADMIN).handler(async ({ context }) => {
		await resetOnboarding(context.gate.user.id)

		after(() =>
			logGateAudit(context.gate, {
				action: AuditAction.ADMIN_RESET_ONBOARDING,
				targetId: context.gate.user.id,
				targetType: "User",
			}),
		)

		return { onboarding: toOnboardingView(await getOnboardingState(context.gate.user.id)) }
	}),

	/** Submit one onboarding step and return the next canonical view. */
	submitStep: writeProcedure.input(onboardingStepSchema).handler(async ({ context, input }) => {
		// Get started is week 1's first checkpoint, so it waits for week 1 too. The intro and the tab tour do not: they are the browser's, and play for a new account whatever the date.
		await assertWeekStarted(1, context.gate.user.id)

		const result = await submitStep(context.gate.user.id, input)

		// The analytics stamp for a named project: after the response, since it is nothing the person is waiting on, and quiet about its own failures.
		if (result.touchedProject) after(() => markProjectCreated(result.state.project.id, context.gate.user.id))

		// A repo chosen on the last step is written to GitHub after the response. Its failure is recorded on the project (and shown on its page), not thrown back at someone who has just finished setup.
		if (result.repoRequest) {
			// Read the repo out here: the narrowing above does not survive into the deferred closure, so the `!` that used to bridge it is not needed.
			const { repo } = result.repoRequest
			after(async () => {
				try {
					// Nobody is there to ask, so a repo with a JOURNAL.md or BOM.csv of its own is left alone: the project page asks.
					await enableRepoSync(result.state.project.id, context.gate.user.id, repo, false)
				} catch (err) {
					console.error("[onboarding] repo sync setup failed:", err)
				}
			})
		}

		after(() =>
			logGateAudit(context.gate, {
				action: result.completed ? AuditAction.USER_COMPLETE_ONBOARDING : AuditAction.USER_ADVANCE_ONBOARDING,
				metadata: { reached: result.state.reached, step: input.step },
				targetId: context.gate.user.id,
				targetType: "User",
			}),
		)

		return { onboarding: toOnboardingView(result.state) }
	}),
}
