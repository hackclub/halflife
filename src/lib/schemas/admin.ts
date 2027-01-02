import { z } from "zod"
import {
	EventColour,
	PrinterAwardStatus,
	Role,
	ShopFulfillmentMethod,
	ShopFulfillmentStage,
	ShopItemCategory,
	ShopPurchaseStatus,
	Theme,
} from "@/lib/enums"
import { isSlackUserId } from "@/lib/legacy-shop-dm-policy"
import { boundedText, cuid, httpsUrl, isTimeZone, phaseSchema } from "@/lib/schemas/common"
import { MAX_SESSION_HOURS } from "@/lib/schemas/session"
import { parseCalendarDay } from "@/lib/time"

export const roleChangeSchema = z.object({ role: z.enum(Role) }).strict()

export const userFlagsSchema = z
	.object({
		/**
		 * Trimmed, but NOT lowercased: the local part of an address is case-sensitive per RFC 5321, and folding it is a silent edit to someone's data that nobody asked for.
		 *
		 * `pipe` rather than a trailing `.transform()` because the trim has to run BEFORE the format check - `z.email()` on the raw value rejects a pasted address with surrounding whitespace outright, so an ordinary copy-and-paste would fail rather than be tidied.
		 *
		 * Case is normalised in exactly one place: the uniqueness check in the route compares insensitively, so two spellings of one address still cannot both become rows.
		 */
		email: z.string().trim().pipe(z.email().max(320)).optional(),
		fraudFlagged: z.boolean().optional(),
		/** Clear only. Time is given to one project or one week, never to a whole account. */
		submissionExtensionUntil: z.null().optional(),
	})
	.strict()

export const projectExtensionSchema = z
	.object({
		starterProjectId: z.string().trim().min(1).max(64).nullable().optional(),
		submissionExtensionUntil: z.coerce.date().nullable().optional(),
		theme: z.enum(Theme).optional(),
	})
	.strict()
	.refine(
		b => b.submissionExtensionUntil !== undefined || b.theme !== undefined || b.starterProjectId !== undefined,
		"Nothing to change",
	)

/** One program week's extension. A null clears it, which deletes the row rather than storing an expired date. */
export const weekExtensionSchema = z.object({ submissionExtensionUntil: z.coerce.date().nullable() }).strict()

/**
 * An admin acting on one phase of a project. The reason is required, because the audit row is the only record of why the admin did it.
 */
export const phaseReasonSchema = z
	.object({
		phase: phaseSchema,
		reason: boundedText(1000, 1),
	})
	.strict()

/**
 * Correcting one journal entry's claimed hours. The ceiling is the participant's own, so an admin cannot write a figure the maker could not have logged. The reason is required because the audit row is the only record of why a claim changed.
 */
export const sessionHoursSchema = z
	.object({
		hoursClaimed: z.number().min(0).max(MAX_SESSION_HOURS),
		reason: boundedText(1000, 1),
	})
	.strict()

/**
 * Correcting whether the maker declined parts funding on their newest design hand-in. The reason is required, because the audit row is the only record of why an admin rewrote the maker's own choice.
 */
export const fundingDeclinedSchema = z
	.object({
		fundingDeclined: z.boolean(),
		reason: boundedText(1000, 1),
	})
	.strict()

/**
 * Giving a project's returned phase one more submission. `until` is the last day (`YYYY-MM-DD`, in the programme's timezone) a design may be handed in again past the design deadline; it defaults to a week from today. A build has no such deadline, so it takes none.
 */
export const extraSubmissionSchema = z
	.object({
		phase: phaseSchema,
		reason: boundedText(1000, 1),
		until: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.optional(),
	})
	.strict()

/** A reply in a dispute thread. Required and non-empty: a blank reply answers nothing. */
export const disputeMessageSchema = z.object({ body: boundedText(2000, 1) }).strict()

/** The fingerprint a preview returned; the batch may only pay exactly that snapshot. */
export const grantCardBatchSchema = z.object({ fingerprint: boundedText(64, 64) }).strict()

/** The fingerprint a preview returned; the CSV may only hold exactly that snapshot. */
export const grantCardExportSchema = z.object({ fingerprint: boundedText(64, 64) }).strict()

/** How many card grants one process call may attempt. */
export const grantCardProcessSchema = z.object({ limit: z.number().int().min(1).max(20).optional() }).strict()

export const creditAdjustSchema = z
	.object({
		amount: z
			.number()
			.int()
			.min(-10_000, "Amount must be within ±10,000 per adjustment")
			.max(10_000, "Amount must be within ±10,000 per adjustment")
			.refine(n => n !== 0, "Amount cannot be zero"),
		/**
		 * Which pot to move. Defaults to spendable – an admin correcting someone's balance almost always means ordinary coins, and topping up the printer fund should be a deliberate choice rather than the accident of an omitted field.
		 */
		bucket: z.enum(["SPENDABLE", "BANKED"]).default("SPENDABLE"),
		reason: boundedText(1000, 1),
		userId: cuid,
	})
	.strict()

/** Moving a printer award along its fulfilment path (or revoking it). */
export const printerAwardUpdateSchema = z
	.object({
		/** Recorded on the audit row; the server requires one to revoke. */
		note: boundedText(2000).optional().default(""),
		status: z.enum(PrinterAwardStatus),
		trackingCarrier: boundedText(120).optional(),
		trackingNumber: boundedText(200).optional(),
	})
	.strict()

/** A Stripe merchant network ID as HCB stores it: the Yellow Pages value, not the MCC. */
const merchantIdSchema = z.string().trim().min(1).max(64)

/**
 * The most merchant IDs one list may carry. Generous because it has to be: a Yellow Pages merchant runs to
 * roughly fifteen hundred network IDs (Amazon), and an item linked to one flattens all of them into its
 * allowlist. Bounded because unbounded is a storage shape a scripted admin session could grow without limit.
 */
const MAX_MERCHANT_IDS = 5000

/** How many cards one bulk send may create. Each is a separate HCB call, so a batch is kept small enough to finish in one request. */
export const SHOP_GRANT_CARD_BATCH_MAX = 25

/**
 * One item's share of a bulk card send.
 *
 * The allowlist is required here rather than defaulted from the item: a bulk send is how a whole run of orders gets paid at once, and an empty list would quietly make every card in it unrestricted. The list is the item's merchants' IDs as the page read them, so it is never typed in here.
 */
export const shopGrantCardBatchSchema = z
	.object({
		grantCardMerchantIds: z.array(merchantIdSchema).min(1, "This item has no merchant IDs yet").max(MAX_MERCHANT_IDS),
		orderIds: z.array(z.string().trim().min(1).max(64)).min(1).max(SHOP_GRANT_CARD_BATCH_MAX),
		shopItemId: z.string().trim().min(1).max(64),
	})
	.strict()

/** A grant card merchant: a vendor, with every Stripe network ID it can be charged under. */

/** A merchant's fields with no defaults, so the create and update schemas can each decide what an absent field means. A default survives `.partial()`, which would blank the IDs and note of an edit that sent only `archived`. */
const grantCardMerchantFields = Object.freeze({
	merchantIds: z.array(merchantIdSchema).max(MAX_MERCHANT_IDS),
	name: boundedText(120, 1),
	sourceNote: z.string().trim().max(300),
})

export const grantCardMerchantSchema = z
	.object({
		...grantCardMerchantFields,
		merchantIds: grantCardMerchantFields.merchantIds.default([]),
		sourceNote: grantCardMerchantFields.sourceNote.default(""),
	})
	.strict()

/** An edit changes only the fields it sends, and `archived` archives or restores the merchant. */
export const grantCardMerchantUpdateSchema = z
	.object({ ...grantCardMerchantFields, archived: z.boolean() })
	.partial()
	.strict()

/** A vendor prizes are bought from. Its fields have no defaults on the update schema, so an edit that sends only `archived` leaves the name and note alone. */
const shopVendorFields = Object.freeze({
	name: boundedText(120, 1),
	sourceNote: z.string().trim().max(300),
})

export const shopVendorSchema = z
	.object({ ...shopVendorFields, sourceNote: shopVendorFields.sourceNote.default("") })
	.strict()

/** An edit changes only the fields it sends, and `archived` archives or restores the vendor. */
export const shopVendorUpdateSchema = z
	.object({ ...shopVendorFields, archived: z.boolean() })
	.partial()
	.strict()

/** A purchase's date, as a date input sends it: YYYY-MM-DD, or nothing. */
const purchaseDay = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date as YYYY-MM-DD")
	.nullable()

/** One shop order a purchase covers, and how many of the item it takes. */
const purchaseLineSchema = z.object({ quantity: z.number().int().min(1).max(100), shopOrderId: cuid }).strict()

/** A purchase's fields with no defaults, so the create and update schemas can each decide what an absent field means. */
const shopPurchaseFields = Object.freeze({
	costCents: z.number().int().min(0).max(100_000_000).nullable(),
	currency: z
		.string()
		.regex(/^[A-Z]{3}$/, "Use a three-letter currency code, such as EUR")
		.nullable(),
	deliveredAt: purchaseDay,
	lines: z.array(purchaseLineSchema).min(1, "A purchase covers at least one order").max(50),
	note: z.string().trim().max(1000),
	orderedAt: purchaseDay,
	status: z.enum(ShopPurchaseStatus),
	trackingCarrier: z.string().trim().max(120),
	trackingNumber: z.string().trim().max(120),
	vendorId: cuid,
	vendorOrderRef: z.string().trim().max(120),
	/** An empty link is no link. */
	vendorUrl: z.union([httpsUrl, z.literal("")]).nullable(),
})

/** A cost is an amount and a currency together, or neither. */
const costHasCurrency = (v: { costCents?: number | null; currency?: string | null }) =>
	(v.costCents === null || v.costCents === undefined) === (v.currency === null || v.currency === undefined)

/** Each shop order appears once: a purchase can't count the same order twice. */
const linesAreUnique = (v: { lines?: { shopOrderId: string }[] }) =>
	!v.lines || new Set(v.lines.map(line => line.shopOrderId)).size === v.lines.length

export const shopPurchaseSchema = z
	.object({
		...shopPurchaseFields,
		costCents: shopPurchaseFields.costCents.default(null),
		currency: shopPurchaseFields.currency.default(null),
		deliveredAt: shopPurchaseFields.deliveredAt.default(null),
		note: shopPurchaseFields.note.default(""),
		orderedAt: shopPurchaseFields.orderedAt.default(null),
		status: shopPurchaseFields.status.default(ShopPurchaseStatus.PLACED),
		trackingCarrier: shopPurchaseFields.trackingCarrier.default(""),
		trackingNumber: shopPurchaseFields.trackingNumber.default(""),
		vendorOrderRef: shopPurchaseFields.vendorOrderRef.default(""),
		vendorUrl: shopPurchaseFields.vendorUrl.default(null),
	})
	.strict()
	.refine(costHasCurrency, "A cost needs a currency, and a currency needs a cost")
	.refine(linesAreUnique, "Each order can appear only once in a purchase")

/** An edit changes only the fields it sends. A `lines` list replaces the whole set of orders. */
export const shopPurchaseUpdateSchema = z
	.object(shopPurchaseFields)
	.partial()
	.strict()
	.refine(linesAreUnique, "Each order can appear only once in a purchase")

/** How many buyers one legacy-order send may message. Each is a Slack call pair, so a send is kept small enough to finish in one request. */
export const LEGACY_SHOP_DM_SEND_MAX = 25

/** The buyers the admin picked from the preview. Duplicates are dropped rather than sent twice. */
export const legacyShopDmSendSchema = z
	.object({
		userIds: z
			.array(z.string().trim().min(1).max(64))
			.min(1)
			.max(LEGACY_SHOP_DM_SEND_MAX)
			.transform(ids => [...new Set(ids)]),
	})
	.strict()

/** A Slack user ID typed into the test form. Checked as a shape only: Slack itself says whether the user exists. */
export const legacyShopDmTestSchema = z
	.object({
		slackId: z.string().trim().refine(isSlackUserId, "Enter a Slack user ID, such as U0123ABCDE"),
	})
	.strict()

/** A shop item's fields with no defaults, so the create and update schemas can each decide what an absent field means. */
const shopItemFields = Object.freeze({
	active: z.boolean(),
	category: z.enum(ShopItemCategory),
	/** Dollars, rounded to the cent on write. */
	costUsd: z.number().min(0).max(100_000).nullable().optional(),
	description: boundedText(2000, 1),
	/** The IDs of the grant card merchants linked to the item, not the IDs themselves. */
	grantCardMerchants: z.array(z.string().trim().min(1).max(64)).max(MAX_MERCHANT_IDS),
	id: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.regex(/^[a-z0-9][a-z0-9-]*$/, "Lowercase letters, digits and hyphens"),
	imageUrl: httpsUrl.nullable().optional(),
	maxPerUser: z.number().int().min(0),
	name: boundedText(120, 1),
	priceCredits: z.number().int().min(0).max(1_000_000),
	requiresPrinterQualified: z.boolean(),
	sortOrder: z.number().int(),
	stock: z.number().int().min(0).nullable(),
})

export const shopItemSchema = z
	.object({
		...shopItemFields,
		active: shopItemFields.active.default(true),
		category: shopItemFields.category.default("PRINTER_UPGRADE"),
		grantCardMerchants: shopItemFields.grantCardMerchants.default([]),
		maxPerUser: shopItemFields.maxPerUser.default(1),
		requiresPrinterQualified: shopItemFields.requiresPrinterQualified.default(true),
		sortOrder: shopItemFields.sortOrder.default(0),
		stock: shopItemFields.stock.default(null),
	})
	.strict()

/**
 * An edit changes only the fields it sends. Built from the default-free fields rather than `shopItemSchema.partial()`: a default survives `.partial()`, so a price-only edit used to come back with `requiresPrinterQualified: true`, `category: "PRINTER_UPGRADE"` and `maxPerUser: 1`, and quietly locked and recategorised the item.
 */
export const shopItemUpdateSchema = z.object(shopItemFields).omit({ id: true }).partial().strict()

/**
 * A sales region: a hand-assigned slug (it appears in analytics and has to survive a rename) and a display name.
 */
export const shopRegionSchema = z
	.object({
		id: z
			.string()
			.trim()
			.min(1)
			.max(64)
			.regex(/^[a-z0-9][a-z0-9-]*$/, "Lowercase letters, digits and hyphens"),
		name: boundedText(80, 1),
		sortOrder: z.number().int().default(0),
	})
	.strict()

export const shopRegionUpdateSchema = z
	.object({
		active: z.boolean().optional(),
		name: boundedText(80, 1).optional(),
		sortOrder: z.number().int().optional(),
	})
	.strict()
	.refine(b => b.name !== undefined || b.sortOrder !== undefined || b.active !== undefined, "Nothing to change")

/**
 * One region's coin price for one shop item. Null clears the override back to base pricing.
 */
export const itemRegionPriceSchema = z
	.object({
		priceCredits: z.number().int().min(0).max(1_000_000).nullable(),
		regionId: boundedText(64, 1),
	})
	.strict()

export const orderDecisionSchema = z.discriminatedUnion("action", [
	z
		.object({
			action: z.literal("FULFILL"),
			trackingCarrier: boundedText(120).optional(),
			trackingNumber: boundedText(200).optional(),
		})
		.strict(),
	z.object({ action: z.literal("REJECT"), reason: boundedText(1000, 1) }).strict(),
	z.object({ action: z.literal("HOLD"), reason: boundedText(1000, 1) }).strict(),
	/** Change the reason an order on hold shows the participant. Only an order already on hold can take it. */
	z.object({ action: z.literal("UPDATE_HOLD"), reason: boundedText(1000, 1) }).strict(),
	/** Take an order off hold, back to pending, and clear its hold reason. */
	z.object({ action: z.literal("RELEASE_HOLD") }).strict(),
])

/** Either or both; `method: null` clears a choice made by mistake. */
export const orderFulfillmentSchema = z
	.object({
		method: z.enum(ShopFulfillmentMethod).nullable().optional(),
		stage: z.enum(ShopFulfillmentStage).optional(),
	})
	.strict()
	.refine(b => b.method !== undefined || b.stage !== undefined, "Nothing to change")

/**
 * Creating an event on the programme calendar.
 *
 * `startsAt` and `endsAt` arrive as ISO strings from `datetime-local` inputs, so they are coerced rather than typed as dates on the wire. The end is optional and independent: an open call has no end, and a call with a start but a blank end is a common mistake rather than a nonsense one.
 *
 * `repeatWeeks` asks the route to write the whole series in one go rather than making an admin press create ten times. It is a number of *weeks*, so the occurrences land on the same weekday; the route owns the arithmetic and the audit row records how many were made.
 */
/**
 * A required instant from the ISO string a JSON body carries.
 *
 * `z.coerce.date()` on its own turns `null` into 1970-01-01, which is a valid date and so passes validation: an event could be created in 1970, or moved there, by a client that cleared the field without disabling its submit button. A missing start is a missing field, not a moment.
 */
const requiredInstant = z.preprocess(value => (value === null ? undefined : value), z.coerce.date())

/**
 * The penalties an admin can hand down and lift.
 *
 * One route, one discriminated union, because the four actions differ by at most a couple of fields and two extra endpoints invite drift. Suspension requires an end date (a suspension without one is a ban); hiding content on a ban is opt-in - moderation damage is. Unban's restore flag covers only what the ban itself hid, stamped `hiddenByBanAt`, so content hidden separately for other reasons stays hidden.
 */
export const penaltySchema = z.discriminatedUnion("action", [
	z
		.object({
			action: z.literal("SUSPEND"),
			reason: boundedText(1000, 1),
			// A suspension already over when it is written is a no-op the admin sees as "no penalty on record"; refusing it is clearer than storing a stale row.
			until: requiredInstant.refine(until => until.getTime() > Date.now(), "Pick a suspension end in the future"),
		})
		.strict(),
	z
		.object({
			action: z.literal("BAN"),
			hideContent: z.boolean().default(false),
			reason: boundedText(1000, 1),
		})
		.strict(),
	z.object({ action: z.literal("UNSUSPEND") }).strict(),
	z
		.object({
			action: z.literal("UNBAN"),
			restoreContent: z.boolean().default(false),
		})
		.strict(),
])

export const programEventCreateSchema = z
	.object({
		colour: z.enum(EventColour).default(EventColour.SLATE),
		description: boundedText(2000).nullable().optional(),
		endsAt: z.coerce.date().nullable().optional(),
		published: z.boolean().default(true),
		/** 1 is a one-off. Capped at a year of weeks so a stray keypress cannot ask for ten thousand rows. */
		repeatWeeks: z.number().int().min(1).max(52).default(1),
		startsAt: requiredInstant,
		title: boundedText(120, 1),
	})
	.strict()
	.refine(b => b.endsAt === null || b.endsAt === undefined || b.endsAt > b.startsAt, {
		error: "An event has to end after it starts",
		path: ["endsAt"],
	})

/**
 * Editing one occurrence.
 *
 * No `repeatWeeks`: a series is edited one occurrence at a time on purpose, since that is the edit that actually gets made. `null` is the clear for a nullable field, so a half-finished draft can be emptied rather than only set.
 */
export const programEventUpdateSchema = z
	.object({
		colour: z.enum(EventColour).optional(),
		description: boundedText(2000).nullable().optional(),
		endsAt: z.coerce.date().nullable().optional(),
		published: z.boolean().optional(),
		startsAt: requiredInstant.optional(),
		title: boundedText(120, 1).optional(),
	})
	.strict()
	.refine(b => Object.keys(b).length > 0, "Nothing to change")

/**
 * A calendar day in the programme's timezone, as `YYYY-MM-DD`. Null removes the deadline it sets. A day that does not exist (30 February) is refused rather than rolled over into March.
 */
const lastDay = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Use a day, e.g. 2026-12-20")
	.refine(day => parseCalendarDay(day) !== null, "That is not a real day")
	.nullable()
	.optional()

export const programSettingsSchema = z
	.object({
		airtableSyncEnabled: z.boolean().optional(),
		/** Open reports that remove one reel or comment from the feed. 0 turns automatic takedown off. */
		autoTakedownReportThreshold: z.number().int().min(0).max(100).optional(),
		/** The last day build weeks take work. No extension moves it. */
		buildSubmissionsLastDay: lastDay,
		/** The last day a design can be submitted. Only an extension from staff goes past it. */
		designSubmissionsLastDay: lastDay,
		eventStartDate: z.coerce.date().optional(),
		grantReissueEnabled: z.boolean().optional(),
		/**
		 * The program's own IANA zone, e.g. "America/New_York".
		 *
		 * Checked here rather than trusted: every week boundary, journal date and streak is computed through `Intl.DateTimeFormat`, which throws on a name that is not a zone, so one typo would otherwise take down every trail snapshot, every session write and the admin program page at once.
		 */
		programTimezone: boundedText(64, 1)
			.refine(isTimeZone, "That is not a timezone this server knows, e.g. America/New_York")
			.optional(),
		repoSyncEnabled: z.boolean().optional(),
		reviewClaimTtlMinutes: z.number().int().min(5).max(240).optional(),
		shopClosesAt: z.coerce.date().nullable().optional(),
		shopGraceDays: z.number().int().min(0).max(90).optional(),
		shopOpen: z.boolean().optional(),
		submissionsCloseAt: z.coerce.date().nullable().optional(),
		submissionsOpen: z.boolean().optional(),
	})
	.strict()

export const rsvpSchema = z
	.object({
		email: z.email().max(320),
		firstName: boundedText(120).optional(),
		lastName: boundedText(120).optional(),
		pronouns: boundedText(60).optional(),
		referredBy: boundedText(64).optional(),
		signupPage: boundedText(200).optional(),
		utmSource: boundedText(200).optional(),
	})
	.strict()

/** Unauthenticated landing-page signup. Freeform referral/UTM input is capped, never validated for shape. */
export const subscribeSchema = z
	.object({
		email: z.email().max(320),
		ref: boundedText(128).optional(),
		utmCampaign: boundedText(128).optional(),
		utmMedium: boundedText(128).optional(),
		utmSource: boundedText(128).optional(),
	})
	.strict()

/** An admin's repo sync of one project's parts list. Without `apply` it only reads the file and says what it holds. */
export const bomRepoSyncSchema = z.object({ apply: z.boolean().default(false) }).strict()

/** Put back the parts list one sync replaced, named by the audit row that sync wrote. */
export const bomUndoSchema = z.object({ auditId: cuid }).strict()
