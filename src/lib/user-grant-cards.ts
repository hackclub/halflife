import "server-only"
import db from "@/lib/prisma8"

/**
 * Every grant card one account holds, for the admin user page: the project grant cards from the CSV and HCB batches, and the shop cards its orders asked for.
 *
 * Read as rows rather than totals, because the question the tab answers is which card went where and what became of it.
 */

/** A top-up by hand that was started and whose outcome is not recorded. */
export interface InterruptedTopUp {
	amountCents: number
	chargedCoins: number
	fromCents: number
	startedAt: string
}

export interface UserProjectGrantCard {
	amountCents: number
	createdAt: string
	error: string | null
	/** HCB's grant id as HCB gave it, with or without `cdg_`. Null until HCB has issued the card. */
	hcbCardGrantId: string | null
	id: string
	interruptedTopUp: InterruptedTopUp | null
	issuedAt: string | null
	phase: string
	projectId: string
	projectTitle: string
	returnedAt: string | null
	status: string
}

export interface UserShopGrantCard {
	amountCents: number
	createdAt: string
	error: string | null
	/** HCB's grant id as HCB gave it, with or without `cdg_`. Null until HCB has issued the card. */
	hcbCardGrantId: string | null
	id: string
	interruptedTopUp: InterruptedTopUp | null
	issuedAt: string | null
	itemName: string
	orderId: string
	orderNumber: number
	status: string
}

export interface UserGrantCards {
	project: UserProjectGrantCard[]
	shop: UserShopGrantCard[]
}

export async function getUserGrantCards(userId: string): Promise<UserGrantCards> {
	const [projectCards, orders, openTopUps] = await Promise.all([
		db.orm.public.HcbGrantCard.where({ userId })
			.orderBy([card => card.createdAt.desc()])
			.select(
				"amountCents",
				"createdAt",
				"error",
				"hcbCardGrantId",
				"id",
				"issuedAt",
				"phase",
				"returnedAt",
				"status",
				"themeProjectId",
			)
			.all(),
		db.orm.public.ShopOrder.where({ userId })
			.select("id", "itemNameSnapshot", "orderNumber")
			.include("grantCards", cards =>
				cards.select("amountCents", "createdAt", "error", "hcbCardGrantId", "id", "issuedAt", "status"),
			)
			.all(),
		db.orm.public.GrantCardOpenTopUp.where({ userId })
			.select("amountCents", "cardId", "chargedCoins", "fromCents", "startedAt")
			.all(),
	])
	const interrupted = new Map(openTopUps.map(({ cardId, ...topUp }) => [cardId, topUp]))

	const projectIds = [...new Set(projectCards.map(card => card.themeProjectId))]
	const projects =
		projectIds.length === 0
			? []
			: await db.orm.public.ThemeProject.where(row => row.id.in(projectIds))
					.select("id", "title")
					.all()
	const titles = new Map(projects.map(row => [row.id, row.title] as const))

	const projectRows = projectCards.map(card => ({
		amountCents: card.amountCents,
		createdAt: card.createdAt,
		error: card.error,
		hcbCardGrantId: card.hcbCardGrantId,
		id: card.id,
		interruptedTopUp: interrupted.get(card.id) ?? null,
		issuedAt: card.issuedAt,
		phase: card.phase,
		projectId: card.themeProjectId,
		projectTitle: titles.get(card.themeProjectId) ?? "Untitled project",
		returnedAt: card.returnedAt,
		status: card.status,
	}))

	const shop = orders
		.flatMap(order =>
			order.grantCards.map(card => ({
				amountCents: card.amountCents,
				createdAt: card.createdAt,
				error: card.error,
				hcbCardGrantId: card.hcbCardGrantId,
				id: card.id,
				interruptedTopUp: interrupted.get(card.id) ?? null,
				issuedAt: card.issuedAt,
				itemName: order.itemNameSnapshot,
				orderId: order.id,
				orderNumber: order.orderNumber,
				status: card.status,
			})),
		)
		.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))

	return { project: projectRows, shop }
}
