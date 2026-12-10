import "server-only"
import type { JsonValue } from "@/lib/json"
import db from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

export const USER_AGENT = "halflife.hackclub.com"

export class TelescreenError extends Error {
	readonly status: number | null

	constructor(message: string, status: number | null = null) {
		super(message)
		this.name = "TelescreenError"
		this.status = status
	}
}

export const isRobertConfigured = (): boolean => Boolean(process.env.ROBERT_API_KEY)
export const isSporkConfigured = (): boolean => Boolean(process.env.SPORK_API_KEY)

export const nowText = (): string => formatDbTimestamp(new Date())

/** Robert's JSON shapes are its own; anything this module stores is checked against the schemas above first. */
export const json = (value: unknown): JsonValue =>
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, unicorn/prefer-structured-clone -- a JSON round trip is JSON by construction; structuredClone would keep Dates as Dates and let undefined through
	JSON.parse(JSON.stringify(value ?? null)) as JsonValue

export interface CheckRow {
	id: string
	robertId: string | null
	robertState: string | null
	themeProjectId: string
	trustScore: number | null
}

/** The project's row, made on first use. Two first uses can race; the unique index keeps one. */
export async function checkFor(themeProjectId: string): Promise<CheckRow> {
	const select = ["id", "robertId", "robertState", "themeProjectId", "trustScore"] as const
	const existing = await db.orm.public.TelescreenCheck.where({ themeProjectId })
		.select(...select)
		.first()
	if (existing) return existing
	try {
		await db.orm.public.TelescreenCheck.create({ themeProjectId })
	} catch (err) {
		const raced = await db.orm.public.TelescreenCheck.where({ themeProjectId })
			.select(...select)
			.first()
		if (!raced) throw err
		return raced
	}
	return db.orm.public.TelescreenCheck.where({ themeProjectId })
		.select(...select)
		.firstOrThrow()
}
