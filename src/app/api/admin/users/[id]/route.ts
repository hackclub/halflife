import { fail, ok } from "@/lib/api"
import { type AuthedContext, withPermission } from "@/lib/guards"
import { canReadDisputes, hasRole, Permission, Role } from "@/lib/permissions"
import { getUserDetail } from "@/lib/queries/admin-users"

export const dynamic = "force-dynamic"

interface Params {
	params: Promise<{ id: string }>
}

/**
 * The user detail read stays REST (the admin page reads it server-side); the flags PATCH beside it is the `admin.updateUserFlags` RPC procedure.
 */

export const GET = withPermission(
	Permission.VIEW_USERS,
	async (_req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params

		const detail = await getUserDetail(id, {
			includeDisputes: canReadDisputes(gate.roles),
			includeSensitive: hasRole(gate.roles, Role.ADMIN) || hasRole(gate.roles, Role.AUDITOR),
		})
		if (!detail) return fail("NOT_FOUND", "User not found")
		return ok(detail)
	},
)
