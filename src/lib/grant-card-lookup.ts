import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { displayName } from "@/lib/display-name"
import db from "@/lib/prisma8"
import { escapeLikePattern } from "@/lib/text"
import { getUserGrantCards, type UserGrantCards } from "@/lib/user-grant-cards"

/**
 * Finding a maker from whatever staff have to hand, then listing their grant cards.
 *
 * The admin grant pages name a card by its own id, and a project or order by theirs, but a person asking about a maker often starts with none of those – an HCB grant link, a project link from a ticket, an order number from a shop message. One resolver turns any of them into the account, and reuses the user page's card read so both surfaces show the same rows.
 */

/** What the query matched: a card, an email, an order, a project or the account itself. */
export type MakerMatch = "card" | "email" | "order" | "project" | "user"

export interface MakerGrantCards {
	cards: UserGrantCards
	maker: { id: string; name: string }
	matchedBy: MakerMatch
}

export interface LookupTerms {
	/** An email address to match case-insensitively, whole. */
	email: string | null
	/** Ids to try against the card, order, project and account tables, in the order given. */
	ids: string[]
	orderNumber: number | null
}

function parseUrl(value: string): URL | null {
	if (!/^https?:\/\//i.test(value)) return null
	try {
		return new URL(value)
	} catch {
		return null
	}
}

/**
 * What a pasted value could name, without asking the database.
 *
 * Accepts a bare id, an HCB grant id with its `cdg_` prefix, an email, an order number (`34` or `#34`), or a link – HCB's grant page, a project or user page, or a fulfillment link that names its order in the query. An unknown value simply produces terms that match nothing, so nothing here has to decide whether an id is real.
 */
export function lookupTerms(raw: string): LookupTerms {
	const query = raw.trim()
	const terms: LookupTerms = { email: null, ids: [], orderNumber: null }
	if (!query) return terms

	const url = parseUrl(query)
	if (url) {
		const order = url.searchParams.get("order")?.trim()
		if (order) terms.ids.push(order)
		const last = url.pathname.split("/").findLast(Boolean)
		// HCB's grant page names the grant with its prefix; the tables store the bare hashid.
		if (last && /^\d+$/.test(last)) terms.orderNumber = Number(last)
		else if (last) terms.ids.push(last.replace(/^cdg_/i, ""))
		return terms
	}

	if (query.includes("@")) {
		terms.email = query
		return terms
	}

	const numbered = /^#?(\d+)$/.exec(query)
	if (numbered?.[1]) {
		terms.orderNumber = Number(numbered[1])
		return terms
	}

	// The prefix is HCB's address for the grant; the tables store the bare hashid.
	terms.ids.push(query.replace(/^cdg_/i, ""))
	return terms
}

async function forMaker(userId: string, matchedBy: MakerMatch): Promise<MakerGrantCards | null> {
	const [user, cards] = await Promise.all([
		db.orm.public.User.whereUnique({ id: userId }).select("displayName", "name").first(),
		getUserGrantCards(userId),
	])
	if (!user) return null
	return { cards, maker: { id: userId, name: displayName(user, "A maker") }, matchedBy }
}

async function byId(id: string): Promise<MakerGrantCards | null> {
	const shopCard = await db.orm.public.HcbShopGrantCard.where(card => or(card.id.eq(id), card.hcbCardGrantId.eq(id)))
		.include("shopOrder", parent => parent.select("userId"))
		.first()
	if (shopCard?.shopOrder) return forMaker(shopCard.shopOrder.userId, "card")

	const projectCard = await db.orm.public.HcbGrantCard.where(card => or(card.id.eq(id), card.hcbCardGrantId.eq(id)))
		.select("userId")
		.first()
	if (projectCard) return forMaker(projectCard.userId, "card")

	const orderRow = await db.orm.public.ShopOrder.where({ id }).select("userId").first()
	if (orderRow) return forMaker(orderRow.userId, "order")

	const projectRow = await db.orm.public.ThemeProject.where({ id }).select("userId").first()
	if (projectRow) return forMaker(projectRow.userId, "project")

	const userRow = await db.orm.public.User.where({ id }).select("id").first()
	return userRow ? forMaker(userRow.id, "user") : null
}

/**
 * Every grant card one maker holds, or null when nothing matches.
 *
 * Tried in order: the email, the order number, then each id against a shop card, a project card, an order, a project and an account. The first match wins, and a maker found by a card is still listed whole – the question is what they hold, not only the card that was named.
 */
export async function findMakerGrantCards(raw: string): Promise<MakerGrantCards | null> {
	const terms = lookupTerms(raw)
	if (terms.email) {
		const user = await db.orm.public.User.where(candidate =>
			candidate.email.ilike(escapeLikePattern(terms.email ?? "")),
		)
			.select("id")
			.first()
		const found = user ? await forMaker(user.id, "email") : null
		if (found) return found
	}
	if (terms.orderNumber !== null) {
		const order = await db.orm.public.ShopOrder.where({ orderNumber: terms.orderNumber }).select("userId").first()
		const found = order ? await forMaker(order.userId, "order") : null
		if (found) return found
	}
	for (const id of terms.ids) {
		const found = await byId(id)
		if (found) return found
	}
	return null
}
