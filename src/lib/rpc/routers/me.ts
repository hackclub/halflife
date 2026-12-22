import { readNpsState, writeNpsScore, writeNpsTexts } from "@/lib/airtable/nps"
import { requireAppBaseUrl } from "@/lib/app-url"
import { AuditAction, requestInfo } from "@/lib/audit"
import { avatarUrl } from "@/lib/avatar"
import { PRINTERS } from "@/lib/config/printers"
import { getBalances, getEarnedCredit } from "@/lib/currency"
import { ParticipantGoal } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { identityReminderNeeded } from "@/lib/identity-reminder-needed"
import { permissionsFor } from "@/lib/permissions"
import { getPrinterQualification } from "@/lib/printer"
import db from "@/lib/prisma8"
import { isTimeZone } from "@/lib/program"
import { logGateAuditTx } from "@/lib/rpc/router-helpers"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { setGoalSchema } from "@/lib/schemas/goal"
import { npsSubmitSchema, npsTextsSubmitSchema } from "@/lib/schemas/nps"
import { timezonePreferenceSchema } from "@/lib/schemas/timezone"
import { addressReminderNeeded } from "@/lib/shipping-address"
import { normalizeEmail, recordSignup } from "@/lib/site/signups"
import { parseNullableTimestamp } from "@/lib/time"

/**
 * The viewer's own account surface: profile read, timezone, the two reminder checks, NPS, referral link, and the participant goal.
 *
 * The guard split is the routes' own, deliberately uneven: the profile, both reminder checks and the NPS state are read procedures a suspended maker may still call, while timezone sync, NPS writes, the referral link and the goal are writes. The referral link stays a write procedure with no input – reading it assigns a code and writes the signup list, and that side effect must stay behind the same POST-shaped call every other write is behind, never a navigable read.
 *
 * The NPS skipped answers are preserved exactly: on reads a skip is a 200-shaped answer the modal treats as "nothing to ask", on writes it is the `UNAVAILABLE` refusal. A form that cannot save must never park a maker behind a modal that cannot be dismissed.
 */

export const meRouter = {
	/** Read-only about the viewer: their own profile, roles, credit and printer standing. */
	get: sessionProcedure.handler(async ({ context }) => {
		const [user, balances, earned, printer] = await Promise.all([
			db.orm.public.User.whereUnique({ id: context.gate.user.id })
				.select(
					"email",
					"hackatimeUserId",
					"id",
					"image",
					"name",
					"slackId",
					"submissionExtensionUntil",
					"verificationStatus",
				)
				.first(),
			db.transaction(tx => getBalances(tx, context.gate.user.id)),
			db.transaction(tx => getEarnedCredit(tx, context.gate.user.id)),
			getPrinterQualification(context.gate.user.id),
		])

		return {
			credit: { ...balances, earned },
			permissions: permissionsFor(context.gate.roles),
			printer,
			roles: context.gate.roles,
			user: user
				? {
						...user,
						hackatimeLinked: Boolean(user.hackatimeUserId),
						image: avatarUrl(user),
						submissionExtensionUntil: parseNullableTimestamp(user.submissionExtensionUntil)?.toISOString() ?? null,
					}
				: null,
		}
	}),

	/** Whether to show the identity reminder: approved work and no identity check cleared yet. */
	identityNeeded: sessionProcedure.handler(async ({ context }) => ({
		needed: await identityReminderNeeded(context.gate.user.id),
	})),

	/** Where the caller stands in the two-step NPS flow. */
	npsState: sessionProcedure.handler(async ({ context }) => {
		const state = await readNpsState(context.gate.user.id)
		if ("skipped" in state) return { score: null, skipped: state.skipped, textsDone: true }
		return state
	}),

	/**
	 * The signed-in participant's referral link: the landing page with their referral code on it.
	 *
	 * Codes live on the landing's signup list, keyed by email, so this asks the same `recordSignup` the landing uses. That hands back the code already assigned to this address – or, for someone who came straight to the platform and never signed up on the landing, assigns them one now, which is the only way they would ever get one.
	 */
	referralLink: writeProcedure.handler(async ({ context }) => {
		const email = normalizeEmail(context.gate.user.email)
		if (!email) throw new HttpError("UNPROCESSABLE", "Your account has no email to make a referral link from")

		// The origin is resolved before the signup is recorded: a link that cannot be built is a signup that need not be written.
		const origin = requireAppBaseUrl()

		const result = await recordSignup(email, "platform", { source: "platform", userId: context.gate.user.id })
		if (!result.ok || !result.referralCode)
			throw new HttpError("UNAVAILABLE", "Your referral link isn't available right now")

		return { link: `${origin}/?ref=${encodeURIComponent(result.referralCode)}` }
	}),

	/**
	 * What a participant is here for, and which printer if the answer is a printer.
	 *
	 * Both fields move in one write because they are one decision. Choosing a funding answer leaves `printerGoalId` exactly as it was rather than nulling it, and the answer reports the machine still stored.
	 */
	setGoal: writeProcedure.input(setGoalSchema).handler(async ({ context, input }) => {
		const { goal, printerGoalId } = input

		let printer: string | null = null
		if (goal === ParticipantGoal.PRINTER) {
			const found = printerGoalId ? PRINTERS.find(p => p.id === printerGoalId) : null
			if (!found) throw new HttpError("VALIDATION_FAILED", "Pick a printer to go with that goal")
			printer = found.id
		}

		const before = await db.orm.public.User.whereUnique({ id: context.gate.user.id })
			.select("participantGoal", "printerGoalId")
			.first()

		// A funding answer leaves the machine column alone, so the answer reports the machine that is still stored rather than claiming it was cleared.
		const storedPrinter = printer ?? before?.printerGoalId ?? null

		const { ip, userAgent } = await requestInfo()
		const who = {
			ip,
			targetId: context.gate.user.id,
			targetType: "User",
			userAgent,
		}

		// The update and its audits land together: the machine audit is the trail for the part that moves money, and a failure between the write and its audit would lose exactly that record (the retry then reads as no change).
		await db.transaction(async tx => {
			await tx.orm.public.User.where({ id: context.gate.user.id }).updateFirst({
				participantGoal: goal,
				...(printer ? { printerGoalId: printer } : {}),
			})

			// The machine has its own audit trail because it is the part that moves money: every design approval from here on mints against it.
			if (printer && before?.printerGoalId !== printer)
				await logGateAuditTx(tx, context.gate, {
					action: AuditAction.USER_SET_PRINTER_GOAL,
					...who,
					metadata: { printerGoalId: printer },
				})

			// The only interesting fact about a change is what it changed from, and for the two funding answers it is also the count the program reports on.
			await logGateAuditTx(tx, context.gate, {
				action: AuditAction.USER_SET_PARTICIPANT_GOAL,
				...who,
				metadata: { from: before?.participantGoal ?? null, printerGoalId: storedPrinter, to: goal },
			})
		})

		return { participantGoal: goal, printerGoalId: storedPrinter }
	}),

	/**
	 * The browser's own IANA zone, stored so the admin overview can place an account by continent and country.
	 *
	 * Refused unless the runtime knows the zone: a value that is not a real IANA name would land in the panels as `other` or a mislabelled country.
	 */
	setTimezone: writeProcedure.input(timezonePreferenceSchema).handler(async ({ context, input }) => {
		if (!isTimeZone(input.timezone))
			throw new HttpError("VALIDATION_FAILED", "That is not a timezone this server knows")

		await db.orm.public.User.where({ id: context.gate.user.id }).updateFirst({ timezone: input.timezone })

		return { timezone: input.timezone }
	}),

	/** Whether to show the shipping-address reminder: approved parts and no address in Hack Club Auth. */
	shippingAddressNeeded: sessionProcedure.handler(async ({ context }) => ({
		needed: await addressReminderNeeded(context.gate.user.id),
	})),

	/** Save the NPS score – the blocking first step. */
	submitNpsScore: writeProcedure.input(npsSubmitSchema).handler(async ({ context, input }) => {
		const result = await writeNpsScore(context.gate.user.id, input.howLikelyRecommend)
		if ("skipped" in result)
			throw new HttpError("UNAVAILABLE", "Your score couldn't be saved right now. Try again in a moment.")
		return { saved: true }
	}),

	/** Save the NPS follow-up texts and any revised score – the blocking second step. */
	submitNpsTexts: writeProcedure.input(npsTextsSubmitSchema).handler(async ({ context, input }) => {
		const result = await writeNpsTexts(context.gate.user.id, input)
		if ("skipped" in result)
			throw new HttpError("UNAVAILABLE", "Your feedback couldn't be saved right now. Try again in a moment.")
		return { saved: true }
	}),
}
