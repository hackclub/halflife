import { mcp } from "@orpc/mcp"
import { z } from "zod"
import { HttpError } from "@/lib/errors"
import { cancelGrantCard, reconcileGrantCard } from "@/lib/grant-card-actions"
import { createGrantCardBatch } from "@/lib/grant-card-batch"
import { createGrantCardExportBatch } from "@/lib/grant-card-export"
import { findMakerGrantCards } from "@/lib/grant-card-lookup"
import { processCardGrantBatch } from "@/lib/grant-card-process"
import {
	previewCoinSwap,
	previewConvertedReissue,
	reissueConvertedCard,
	swapCoinsForGrant,
} from "@/lib/grant-card-swap"
import { issuedCardForProject, previewGrantCardTopUp, topUpGrantCard } from "@/lib/grant-card-topup"
import { settleOpenTopUp } from "@/lib/open-top-up-settle"
import { Permission } from "@/lib/permissions"
import { permissionProcedure, writePermissionProcedure } from "@/lib/rpc/server"
import { grantCardBatchSchema, grantCardExportSchema, grantCardProcessSchema } from "@/lib/schemas/admin"
import { cuid, idInput } from "@/lib/schemas/common"

/**
 * The admin grant-card writes the grants console drives from the browser.
 *
 * Only the calls a client actually makes live here: freezing a preview into a batch, processing the next chunk of one, and freezing a preview into an import file. The reads behind the same pages (preview, batch detail, export history, CSV download) have no fetch caller – the server pages read the same library functions directly – so they stay where they are rather than growing dead procedures; cancel and reconcile ride the generic `ActionButton` and migrate with it, not before it.
 *
 * Every procedure carries the write-permission gate its route carried, takes the route's own input schema, and returns the library function's result typed by inference (the two creates also declare an output schema, because the client validates exactly those shapes today and the schema costs one line). The fingerprint re-validation inside the library functions is untouched: a stale confirmation still refuses rather than issuing a different set.
 */

const manageCredit = writePermissionProcedure(Permission.MANAGE_CREDIT)
const manageCreditRead = permissionProcedure(Permission.MANAGE_CREDIT)

/** A top-up amount in cents. The ceiling is no sort of policy, only a guard against a stray zero moving a thousand dollars. */
const topUpAmount = z.object({ amountCents: z.number().int().min(1).max(100_000) })

/** A returned card, and how much of what was left to send it again: all of it when unnamed. */
const coinSwap = z.object({ amountCents: z.number().int().min(100).max(100_000).optional(), id: cuid }).strict()

/** A top-up that names the project rather than the card. `cardId` is only needed when the project has several issued cards. */
const projectTopUpTarget = z.object({ cardId: cuid.optional(), projectId: cuid }).strict()

export const grantCardsRouter = {
	/** Cancel a live card grant and return its remaining balance to the organisation. */
	cancelCard: manageCredit
		.input(idInput)
		.handler(({ context, input }) =>
			cancelGrantCard(input.id, { email: context.gate.user.email, id: context.gate.user.id }),
		),

	/** Freeze a preview into a batch of pending card grants. */
	createBatch: manageCredit
		.input(grantCardBatchSchema)
		.output(z.object({ batchId: z.string(), totalCents: z.number() }))
		.handler(({ context, input }) =>
			createGrantCardBatch({
				admin: { email: context.gate.user.email, id: context.gate.user.id },
				fingerprint: input.fingerprint,
			}),
		),

	/** Freeze a preview into an import file. */
	createExport: manageCredit
		.input(grantCardExportSchema)
		.output(z.object({ batchId: z.string(), csv: z.string(), filename: z.string(), totalCents: z.number() }))
		.handler(({ context, input }) =>
			createGrantCardExportBatch({
				admin: { email: context.gate.user.email, id: context.gate.user.id },
				fingerprint: input.fingerprint,
			}),
		),

	/**
	 * Every grant card one maker holds, found from anything that names them.
	 *
	 * The read behind the admin panel's Maker tab, so an agent can answer "what has this person got" from a link or an address it was given, rather than needing the card ids first.
	 */
	findMakerCards: manageCreditRead
		.meta(
			mcp.tool({
				annotations: { readOnlyHint: true },
				description:
					"List every grant card one maker holds – project cards and shop cards, with each card's status, amount, project or order, and HCB grant id. Find the maker with one query: their email, user id, a project, order or card id, an HCB card grant id (cdg_… or bare), or a link to any of those (an HCB grant page, a project page, a fulfillment link). Read-only.",
			}),
		)
		.input(z.object({ query: z.string().trim().min(1).max(500) }).strict())
		.handler(async ({ input }) => {
			const found = await findMakerGrantCards(input.query)
			if (!found)
				throw new HttpError(
					"NOT_FOUND",
					"No maker matches that. Try their email, a project or order id, a card id, an HCB grant id, or a link to one of those",
				)
			return found
		}),

	/** What topping one issued grant up would cost: what HCB holds now, the tier limit, and the coins past it. Reads HCB; writes nothing. */
	previewCardTopUp: manageCreditRead
		.input(idInput.and(topUpAmount))
		.handler(({ input }) => previewGrantCardTopUp(input.id, input.amountCents)),

	/** What swapping a returned card's coins for a new grant would send and take. Writes nothing. */
	previewCoinSwap: manageCreditRead
		.meta(
			mcp.tool({
				annotations: { readOnlyHint: true },
				description:
					"Preview swapping a returned design grant card's return coins back for a new HCB grant: what was spent, what is left of the grant, how much would be sent and how many coins taken. id is the returned card's id (from findMakerCards). Read-only.",
			}),
		)
		.input(coinSwap)
		.handler(({ input }) => previewCoinSwap(input.id, input.amountCents)),

	/** What sending a converted card's money again would send. Writes nothing. */
	previewConvertedReissue: manageCreditRead
		.meta(
			mcp.tool({
				annotations: { readOnlyHint: true },
				description:
					'Preview reissuing a design grant card that was converted to an HCB reimbursement report (hcbStatus "canceled" on a RETURNED card in findMakerCards) as a new grant card. id is the converted card\'s id. Read-only.',
			}),
		)
		.input(coinSwap)
		.handler(({ input }) => previewConvertedReissue(input.id, input.amountCents)),

	/**
	 * What a top-up on a project would cost, read from the project's own issued card: the same preview as `previewCardTopUp`, without the card id. The response names the card it priced.
	 */
	previewProjectCardTopUp: manageCreditRead.input(projectTopUpTarget.and(topUpAmount)).handler(async ({ input }) => {
		const cardId = await issuedCardForProject(input.projectId, input.cardId)
		return { cardId, ...(await previewGrantCardTopUp(cardId, input.amountCents)) }
	}),

	/**
	 * Process the next chunk of a batch.
	 *
	 * One call is one chunk, as it was over REST: the client loops until `remaining` reaches zero, each call is short enough to survive the proxy timeout, and a closed tab leaves a resumable batch rather than half a request.
	 */
	processBatch: manageCredit.input(grantCardProcessSchema.extend({ id: cuid })).handler(({ context, input }) =>
		processCardGrantBatch({
			admin: { email: context.gate.user.email, id: context.gate.user.id },
			batchId: input.id,
			limit: input.limit,
		}),
	),

	/** Ask HCB whether an ambiguous attempt actually created a grant. */
	reconcileCard: manageCredit
		.input(idInput)
		.handler(({ context, input }) =>
			reconcileGrantCard(input.id, { email: context.gate.user.email, id: context.gate.user.id }),
		),

	/** Send a converted card's money again as a new, tracked grant, once staff have deleted its reimbursement report on HCB. */
	reissueConvertedCard: manageCredit
		.meta(
			mcp.tool({
				annotations: { destructiveHint: true },
				description:
					"Convert an open HCB reimbursement back into a grant card: send a new, tracked grant for what was left on a converted design card. The old card cannot be reopened, and HCB's API cannot read or delete the report, so a person must first delete it on HCB; deleting, not rejecting, since a rejected report can be reopened. Set reportDeleted only after they have told you it is deleted, never on your own assumption, or the maker is paid twice. A report already paid out must not be reissued. Preview with previewConvertedReissue first.",
			}),
		)
		.input(coinSwap.extend({ reportDeleted: z.literal(true) }))
		.handler(({ context, input }) =>
			reissueConvertedCard(input.id, input.amountCents, {
				email: context.gate.user.email,
				id: context.gate.user.id,
			}),
		),

	/** Say whether an unsettled top-up landed, after checking the grant on HCB, so its card can be topped up or cancelled again. Takes a project card's id or a prize card's. */
	settleTopUp: manageCredit
		.meta(
			mcp.tool({
				annotations: { destructiveHint: true },
				description:
					"Settle a grant card top-up with no recorded outcome (the request was cut off, or HCB could not confirm it), which blocks its card (project or prize) until someone checks HCB. Only call it once the grant has been checked on HCB. landed: true records the top-up; landed: false gives the maker's coins back. A wrong answer loses or doubles money. admin_grantCards_findMakerCards lists unsettledTopUp on each card.",
			}),
		)
		.input(z.object({ cardId: cuid, landed: z.boolean() }).strict())
		.handler(({ context, input }) =>
			settleOpenTopUp(input.cardId, input.landed, { email: context.gate.user.email, id: context.gate.user.id }),
		),

	/** Take back the coins paid for a returned card and send that money again as a new, tracked grant. */
	swapCoinsForGrant: manageCredit
		.meta(
			mcp.tool({
				annotations: { destructiveHint: true },
				description:
					"Reissue a returned design grant card: take back the coins the maker was paid for it and send a new HCB grant, for example to pay for a reprint. Sends everything left of the grant unless amountCents names less, and takes the matching coins at $1 per coin. Money already spent is never sent again. The new card is tracked, so its unspent part is paid as coins if returned. Use this instead of creating a grant by hand on HCB. Preview with previewCoinSwap first.",
			}),
		)
		.input(coinSwap)
		.handler(({ context, input }) =>
			swapCoinsForGrant(input.id, input.amountCents, { email: context.gate.user.email, id: context.gate.user.id }),
		),

	/**
	 * Add money to one issued grant card on HCB.
	 *
	 * Within the project's tier grant plus $3 the top-up is free; past that the excess is taken from the maker's coins at a dollar a coin, before anything is sent, and refunded if HCB definitely did not land it.
	 */
	topUpCard: manageCredit
		.meta(
			mcp.tool({
				annotations: { destructiveHint: true },
				description:
					"Top up one issued HCB grant card by amountCents. Free while the card's total granted, plus what the project's cancelled and returned cards spent, stays within its tier grant plus $3; past that, the excess is subtracted from the maker's coin balance at $1 per coin (rounded up). Preview with previewCardTopUp first.",
			}),
		)
		.input(idInput.and(topUpAmount))
		.handler(({ context, input }) =>
			topUpGrantCard(input.id, input.amountCents, { email: context.gate.user.email, id: context.gate.user.id }),
		),

	/**
	 * Top up a project's issued card by amountCents, naming the project rather than the card. The same charge and send as `topUpCard`; the response names the card that was topped up.
	 */
	topUpProjectCard: manageCredit
		.meta(
			mcp.tool({
				annotations: { destructiveHint: true },
				description:
					"Top up a project's issued HCB grant card by amountCents, given the project id (cardId only if the project has several issued cards). Free while the card's total granted, plus what the project's cancelled and returned cards spent, stays within its tier grant plus $3; past that, the excess is subtracted from the maker's coin balance at $1 per coin (rounded up). Preview with previewProjectCardTopUp first.",
			}),
		)
		.input(projectTopUpTarget.and(topUpAmount))
		.handler(async ({ context, input }) => {
			const cardId = await issuedCardForProject(input.projectId, input.cardId)
			return {
				cardId,
				...(await topUpGrantCard(cardId, input.amountCents, {
					email: context.gate.user.email,
					id: context.gate.user.id,
				})),
			}
		}),
}
