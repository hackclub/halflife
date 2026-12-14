import { AuditAction, logAuditTx } from "../src/lib/audit"
import { ShopPurchaseStatus } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { costPairIsValid, purchaseDayToDbTimestamp } from "../src/lib/shop-purchases"
import { isVendorArchived, vendorSlug } from "../src/lib/shop-vendors"
import { formatDbTimestamp } from "../src/lib/time"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Brings the vendor orders recorded in the fulfilment spreadsheets into the admin: the vendors they were bought from, and each vendor order with the shop orders it covers.
 *
 * The rows below are the ones the sheets record as actually placed, with the statuses and totals read from the vendors' own order pages. Rows the sheets record as not ordered, skipped or cancelled are left out on purpose, and so are the Pine64 rows, which were never bought.
 *
 * This writes purchases directly rather than through the purchase API. The API moves the stage of each order it covers, and these orders already have their outcome: a backfill must not reopen them. Each purchase and vendor is audit-logged with the backfill as the reason.
 *
 *   bun --conditions=react-server scripts/backfill-vendor-purchases.ts
 *       Dry run. Prints every vendor and purchase it would create, and which shop orders each one resolves to. Writes nothing.
 *
 *   bun --conditions=react-server scripts/backfill-vendor-purchases.ts --apply
 *       Creates the vendors that are missing and the purchases that aren't already recorded. Re-running skips anything already there.
 */

type Status = (typeof ShopPurchaseStatus)[keyof typeof ShopPurchaseStatus]

interface VendorSeed {
	name: string
	/** Prefix for the vendor's order pages. A vendor order's reference is appended. */
	orderPage?: string
	sourceNote: string
}

interface PurchaseSeed {
	costCents: number
	currency: string
	deliveredAt: string | null
	orderedAt: string
	/** Shop order numbers this vendor order covers, one unit each. */
	orderNumbers: number[]
	/** Full link, when the reference alone doesn't reach the page. */
	orderUrl?: string
	status: Status
	trackingCarrier: string
	trackingNumber: string
	vendor: string
	vendorOrderRef: string
}

const VENDORS: VendorSeed[] = [
	{
		name: "Amazon US",
		orderPage: "https://www.amazon.com/gp/your-account/order-details?orderID=",
		sourceNote: "amazon.com, shipping to the Hack Club account in Laurel, MD",
	},
	{
		name: "Amazon DE",
		orderPage: "https://www.amazon.de/gp/your-account/order-details?orderID=",
		sourceNote: "amazon.de, used for deliveries to Germany and Hungary",
	},
	{
		name: "DigiKey",
		sourceNote: "digikey.com, used for parts that Amazon doesn't stock or can't ship",
	},
]

const PURCHASES: PurchaseSeed[] = [
	// Amazon US, placed 30 Nov, delivered 2 Dec. Total $10.40.
	{
		costCents: 1040,
		currency: "USD",
		deliveredAt: "2026-12-02",
		orderedAt: "2026-11-30",
		orderNumbers: [106],
		status: ShopPurchaseStatus.DELIVERED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon US",
		vendorOrderRef: "111-6410532-6753865",
	},
	// Amazon US, placed 30 Nov, delivered 3 Dec. Total $10.47.
	{
		costCents: 1047,
		currency: "USD",
		deliveredAt: "2026-12-03",
		orderedAt: "2026-11-30",
		orderNumbers: [61],
		status: ShopPurchaseStatus.DELIVERED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon US",
		vendorOrderRef: "111-4662949-2739450",
	},
	// Amazon US, one parcel for two orders, placed 30 Nov, delivered 3 Dec. Total $20.45.
	{
		costCents: 2045,
		currency: "USD",
		deliveredAt: "2026-12-03",
		orderedAt: "2026-11-30",
		orderNumbers: [90, 92],
		status: ShopPurchaseStatus.DELIVERED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon US",
		vendorOrderRef: "111-6782772-6809038",
	},
	// Amazon US, placed 30 Nov, delivered 2 Dec. Total $10.62.
	{
		costCents: 1062,
		currency: "USD",
		deliveredAt: "2026-12-02",
		orderedAt: "2026-11-30",
		orderNumbers: [21],
		status: ShopPurchaseStatus.DELIVERED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon US",
		vendorOrderRef: "111-2024597-5570601",
	},
	// Amazon US, placed 2 Dec, not yet delivered. Total $10.47.
	{
		costCents: 1047,
		currency: "USD",
		deliveredAt: null,
		orderedAt: "2026-12-02",
		orderNumbers: [50],
		status: ShopPurchaseStatus.PLACED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon US",
		vendorOrderRef: "111-2191321-3638624",
	},
	// Amazon US, placed 2 Dec, not yet delivered. Total $6.27.
	{
		costCents: 627,
		currency: "USD",
		deliveredAt: null,
		orderedAt: "2026-12-02",
		orderNumbers: [84],
		status: ShopPurchaseStatus.PLACED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon US",
		vendorOrderRef: "111-0594499-1058643",
	},
	// Amazon US, placed 2 Dec, not yet delivered. Total $34.64.
	{
		costCents: 3464,
		currency: "USD",
		deliveredAt: null,
		orderedAt: "2026-12-02",
		orderNumbers: [107],
		status: ShopPurchaseStatus.PLACED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon US",
		vendorOrderRef: "111-4857492-2555423",
	},
	// Amazon DE, Prime one-day delivery, placed 4 Dec. Total $12.87 (charged in USD through Amazon's converter).
	{
		costCents: 1287,
		currency: "USD",
		deliveredAt: null,
		orderedAt: "2026-12-04",
		orderNumbers: [54],
		orderUrl: "https://www.amazon.de/gp/your-account/order-details?orderID=304-1751313-0165102",
		status: ShopPurchaseStatus.PLACED,
		trackingCarrier: "",
		trackingNumber: "",
		vendor: "Amazon DE",
		vendorOrderRef: "304-1751313-0165102",
	},
	// DigiKey, placed 2 Dec, shipped by USPS Ground Advantage the same day. Total $11.25.
	{
		costCents: 1125,
		currency: "USD",
		deliveredAt: null,
		orderedAt: "2026-12-02",
		orderNumbers: [91],
		orderUrl: "https://www.digikey.com/OrderHistory/ReviewOrder/9910000380176513",
		status: ShopPurchaseStatus.SHIPPED,
		trackingCarrier: "USPS Ground Advantage",
		trackingNumber: "9200190106460365786346",
		vendor: "DigiKey",
		vendorOrderRef: "103299777",
	},
]

const apply = process.argv.includes("--apply")

async function main(): Promise<void> {
	const orderNumbers = [...new Set(PURCHASES.flatMap(purchase => purchase.orderNumbers))]
	const orders = await db.orm.public.ShopOrder.where(order => order.orderNumber.in(orderNumbers))
		.select("id", "orderNumber")
		.all()
	const idByNumber = new Map(orders.map(order => [order.orderNumber, order.id]))
	const missing = orderNumbers.filter(number => !idByNumber.has(number))

	const existingVendors = await db.orm.public.ShopVendor.select("id", "name", "slug", "archivedAt").all()
	const vendorBySlug = new Map(existingVendors.map(vendor => [vendor.slug, vendor]))

	const plan: string[] = []
	let createdPurchases = 0
	for (const seed of PURCHASES) {
		const vendorSeed = VENDORS.find(seedVendor => seedVendor.name === seed.vendor)
		if (!vendorSeed) throw new Error(`no vendor seed for ${seed.vendor}`)
		if (!costPairIsValid(seed.costCents, seed.currency)) throw new Error(`bad cost for ${seed.vendorOrderRef}`)
		const orderedAt = purchaseDayToDbTimestamp(seed.orderedAt)
		const deliveredAt = seed.deliveredAt ? purchaseDayToDbTimestamp(seed.deliveredAt) : null
		if (orderedAt === null || (seed.deliveredAt && deliveredAt === null))
			throw new Error(`bad date for ${seed.vendorOrderRef}`)

		const slug = vendorSlug(seed.vendor)
		const vendor = vendorBySlug.get(slug)
		if (vendor && isVendorArchived(vendor.archivedAt)) throw new Error(`${seed.vendor} is archived; restore it first`)

		const unresolved = seed.orderNumbers.filter(number => !idByNumber.has(number))
		const existing = vendor
			? await db.orm.public.ShopOrderPurchase.where({ vendorId: vendor.id, vendorOrderRef: seed.vendorOrderRef })
					.select("id")
					.first()
			: null
		const covers = seed.orderNumbers.map(number => `#${number}`).join(", ")
		const state = existing
			? "already recorded, skipped"
			: unresolved.length > 0
				? `missing orders ${unresolved.join(", ")}, skipped`
				: "will create"
		plan.push(`${seed.vendor} ${seed.vendorOrderRef} (${seed.status}) covers ${covers}: ${state}`)
		if (!existing && unresolved.length === 0) createdPurchases += 1
	}

	console.log(`${apply ? "APPLY" : "DRY RUN"}: ${VENDORS.length} vendors, ${PURCHASES.length} vendor orders`)
	for (const line of plan) console.log(`  ${line}`)
	if (missing.length > 0) console.log(`  shop orders not found in this database: ${missing.join(", ")}`)

	if (!apply) {
		console.error(`dry run: nothing was changed. Pass --apply to create ${createdPurchases} vendor order(s)`)
		return
	}

	let created = 0
	for (const seed of PURCHASES) {
		const vendorSeed = VENDORS.find(vendor => vendor.name === seed.vendor)
		if (!vendorSeed) continue
		const slug = vendorSlug(seed.vendor)
		const unresolved = seed.orderNumbers.filter(number => !idByNumber.has(number))
		if (unresolved.length > 0) continue

		await db.transaction(async tx => {
			let vendorId = (await tx.orm.public.ShopVendor.whereUnique({ slug }).select("id").first())?.id
			if (!vendorId) {
				const vendor = await tx.orm.public.ShopVendor.create({
					name: vendorSeed.name,
					slug,
					sourceNote: vendorSeed.sourceNote,
				})
				vendorId = vendor.id
				await logAuditTx(tx, {
					action: AuditAction.ADMIN_CREATE_SHOP_VENDOR,
					actorEmail: null,
					actorId: null,
					metadata: { after: { name: vendor.name }, reason: "Backfilled from the fulfilment sheets" },
					targetId: vendor.id,
					targetType: "ShopVendor",
				})
			}
			const already = await tx.orm.public.ShopOrderPurchase.where({ vendorId, vendorOrderRef: seed.vendorOrderRef })
				.select("id")
				.first()
			if (already) return

			const purchase = await tx.orm.public.ShopOrderPurchase.create({
				costCents: seed.costCents,
				currency: seed.currency,
				deliveredAt: seed.deliveredAt ? purchaseDayToDbTimestamp(seed.deliveredAt) : null,
				note: "Backfilled from the fulfilment sheets",
				orderedAt: purchaseDayToDbTimestamp(seed.orderedAt),
				status: seed.status,
				trackingCarrier: seed.trackingCarrier,
				trackingNumber: seed.trackingNumber,
				vendorId,
				vendorOrderRef: seed.vendorOrderRef,
				vendorUrl: seed.orderUrl ?? (vendorSeed.orderPage ? `${vendorSeed.orderPage}${seed.vendorOrderRef}` : null),
			})
			for (const number of seed.orderNumbers)
				await tx.orm.public.ShopOrderPurchaseLine.create({
					purchaseId: purchase.id,
					quantity: 1,
					shopOrderId: idByNumber.get(number) ?? "",
				})
			await logAuditTx(tx, {
				action: AuditAction.ADMIN_CREATE_SHOP_PURCHASE,
				actorEmail: null,
				actorId: null,
				metadata: {
					after: { costCents: seed.costCents, currency: seed.currency, orders: seed.orderNumbers, status: seed.status },
					reason: "Backfilled from the fulfilment sheets",
				},
				targetId: purchase.id,
				targetType: "ShopOrderPurchase",
			})
			created += 1
		})
	}
	console.log(`created ${created} vendor order(s) at ${formatDbTimestamp(new Date())}`)
}

await runBackfill(main)
