import { RPCHandler } from "@orpc/server/fetch"
import { cappedRequest } from "@/lib/api"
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

/**
 * The most an RPC body may be. oRPC reads the body whole before any schema runs, so without a cap here one
 * chunked POST spends the process's memory before zod sees it. Sized above the largest legitimate schema – the
 * 10M-character Macondo CSV import, once JSON-escaped – with room to spare.
 */
const MAX_RPC_BODY_BYTES = 16 * 1024 * 1024

async function handle(request: Request): Promise<Response> {
	const capped = await cappedRequest(request, MAX_RPC_BODY_BYTES)
	if (!capped)
		return Response.json({ error: { code: "INVALID_BODY", message: "Request body is too large" } }, { status: 413 })

	const { matched, response } = await handler.handle(capped, {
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
