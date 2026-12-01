import { z } from "zod"
import { ok, parseBody } from "@/lib/api"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { settleStuckTopUp } from "@/lib/shop-grant-card-topup"

interface Params {
	params: Promise<{ id: string }>
}

const settleSchema = z.strictObject({ landed: z.boolean() })

/**
 * Say whether a top-up that has no recorded outcome landed on HCB.
 *
 * Only for an attempt the read back could not settle. The answer is recorded with an audit row, and the card can be topped up again once it is no longer waiting.
 */
export const POST = withWritePermission(
	Permission.FULFILL_ORDERS,
	async (req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params
		const parsed = await parseBody(req, settleSchema)
		if (parsed.error) return parsed.error
		await settleStuckTopUp(id, parsed.data.landed, gate.user)
		return ok({ settled: true })
	},
)
