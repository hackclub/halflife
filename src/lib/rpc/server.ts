import "server-only"
import { mcp } from "@orpc/mcp"
import { ORPCError, os } from "@orpc/server"
import type { NextResponse } from "next/server"
import type { ApiErrorBody } from "@/lib/api"
import { errorCode, errorMessage } from "@/lib/api-error"
import { describeDatabaseError, describeUnreachableDatabase, isDatabaseUnreachable } from "@/lib/db-error"
import { API_ERROR_STATUS, type ApiErrorCode, HttpError } from "@/lib/errors"
import {
	type AuthedContext,
	type Guard,
	isForeignWrite,
	requireActiveSession,
	requirePermission,
	requireSession,
	requireWritePermission,
	requireWriteRole,
} from "@/lib/guards"
import type { Permission, Role } from "@/lib/permissions"

/**
 * The oRPC procedure builders every migrated endpoint goes through.
 *
 * The mapping from the REST wrappers in `lib/guards` is deliberate and one-to-one: `withSession` becomes `sessionProcedure`, `withPermission(p)` becomes `permissionProcedure(p)`, and the handler receives the same `gate` the REST handlers do – plus Zod-validated `input` instead of a hand-called `parseBody`. A procedure and a route handler therefore read the same way, which is what makes migrating one endpoint at a time a matter of moving the body rather than rewriting it.
 *
 * Two cross-cutting behaviours live here so procedures do not each reinvent them:
 *
 * - **The gate.** `resolveAllowed` and friends answer a refusal as a `Guard` carrying a ready-made error response. Middleware turns that response back into the code and message it already holds and throws it, so the refusal a procedure sends is byte-for-byte the refusal the route it replaces sent. The cross-site write check runs first, exactly as `guardedRoute` runs it, whenever the request is known.
 * - **Error conversion.** Library code throws `HttpError` and `withRoute` used to translate that into a response. Procedures keep throwing it; the converter middleware below catches it at the procedure boundary and rethrows as an `ORPCError` carrying the same code, message and details, with the HTTP status supplied by the handler's `errorStatuses` map (the same `API_ERROR_STATUS` table `fail()` reads). Anything else is logged in the same one-line form `withRoute` uses and becomes a generic 500, so a procedure cannot leak an unhandled rejection or an internal message.
 */

export interface RpcInitialContext {
	/**
	 * A gate resolved by the caller, for in-process calls.
	 *
	 * The HTTP handler never sets this from request data – it constructs the initial context from the request alone, and the session is resolved from the headers as usual. It exists so server-side callers and tests can run a procedure against a known gate without a request context, the same way a caller fabricates context for a server-side client elsewhere.
	 */
	gate?: RpcGate
	/** The HTTP request, when the call arrived over HTTP. Absent for in-process calls (tests, server-side clients). */
	request?: Request
}

export type RpcGate = AuthedContext["gate"]

const base = os.$context<RpcInitialContext>()

function isApiErrorCode(code: string | undefined): code is ApiErrorCode {
	return code !== undefined && Object.hasOwn(API_ERROR_STATUS, code)
}

/** The refusal a guard already built, rethrown as the typed error the client branches on. */
async function guardFailure(response: NextResponse<ApiErrorBody>): Promise<ORPCError<ApiErrorCode, unknown>> {
	const body: unknown = await response
		.clone()
		.json()
		.catch(() => null)
	const code = errorCode(body)
	return new ORPCError(isApiErrorCode(code) ? code : "INTERNAL", {
		message: errorMessage(body, "Request refused"),
	})
}

/** One middleware per guard shape: resolve the gate, refuse as the REST wrapper refused, otherwise hand the gate to the handler. */
function gateMiddleware(resolveGuard: () => Promise<Guard>) {
	return base.middleware(async ({ context, next }) => {
		if (context.request && isForeignWrite(context.request))
			throw new ORPCError("FORBIDDEN", { message: "Cross-site requests are not accepted" })
		const gate = context.gate ?? (await resolveGuard())
		if (gate.error) throw await guardFailure(gate.error)
		return next({ context: { gate } })
	})
}

/**
 * Translate the errors the existing code already throws.
 *
 * `HttpError` keeps its code, message and details; the status comes from `API_ERROR_STATUS` via the handler's `errorStatuses`, so a code can never disagree with its status here either. An unknown throw is logged the way `withRoute` logs it and answered generically – the client sees "Something went wrong", never the internal message.
 */
const convertErrors = base.middleware(async ({ next }) => {
	try {
		return await next()
	} catch (err) {
		if (err instanceof ORPCError) throw err
		if (err instanceof HttpError) throw new ORPCError(err.code, { cause: err, data: err.details, message: err.message })
		console.error(
			`[rpc] unhandled error: ${isDatabaseUnreachable(err) ? describeUnreachableDatabase(err) : describeDatabaseError(err)}`,
		)
		throw new ORPCError("INTERNAL", { cause: err, message: "Something went wrong" })
	}
})

/**
 * The read/write split of the builders below is the MCP annotation split too: `readOnlyHint` is the one hint a client may act on without asking, so it is set here once rather than per procedure.
 * Write builders say so explicitly instead of leaving it unknown, which is what keeps an MCP client from treating a mutation like a read.
 */
const readBase = base.meta(mcp.tool({ annotations: { readOnlyHint: true } }))
const writeBase = base.meta(mcp.tool({ annotations: { readOnlyHint: false } }))

/** A procedure any signed-in participant may call. */
export const sessionProcedure = readBase.use(convertErrors).use(gateMiddleware(requireSession))

/** A procedure any signed-in participant may call, while their penalty state allows acting. */
export const writeProcedure = writeBase.use(convertErrors).use(gateMiddleware(requireActiveSession))

/** A procedure that needs the named staff permission. */
export function permissionProcedure(permission: Permission) {
	return readBase.use(convertErrors).use(gateMiddleware(() => requirePermission(permission)))
}

/** A procedure that needs the named staff permission, while their penalty state allows acting. */
export function writePermissionProcedure(permission: Permission) {
	return writeBase.use(convertErrors).use(gateMiddleware(() => requireWritePermission(permission)))
}

/** A procedure that needs the named role, while the caller's penalty state allows acting. */
export function writeRoleProcedure(role: Role) {
	return writeBase.use(convertErrors).use(gateMiddleware(() => requireWriteRole(role)))
}
