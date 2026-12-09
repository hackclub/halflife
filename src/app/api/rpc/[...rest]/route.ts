import { RPCHandler } from "@orpc/server/fetch"
import { API_ERROR_STATUS } from "@/lib/errors"
import { appRouter } from "@/lib/rpc/router"

/**
 * Serves every oRPC procedure under `/api/rpc`.
 *
 * The handler's `errorStatuses` is the same code-to-status table `fail()` reads, so a refusal sent by a procedure carries the status its REST predecessor sent. The request rides in the initial context for the cross-site write check in `lib/rpc/server`; no other context is built from request data.
 *
 * `maxDuration` is generous because the slowest procedures (grant-card batch processing) arrive here from routes that declared the same budget themselves.
 */
const handler = new RPCHandler(appRouter, { errorStatuses: { ...API_ERROR_STATUS } })

export const dynamic = "force-dynamic"
export const maxDuration = 60

async function handle(request: Request): Promise<Response> {
	const { matched, response } = await handler.handle(request, {
		context: { request },
		prefix: "/api/rpc",
	})
	return matched ? response : new Response("Not found", { status: 404 })
}

export const GET = handle
export const POST = handle
export const PUT = handle
export const PATCH = handle
export const DELETE = handle
