"use client"
import { createORPCClient, ORPCError } from "@orpc/client"
import { RPCLink } from "@orpc/client/fetch"
import type { RouterClient } from "@orpc/server"
import type { SendResult } from "@/lib/use-action"
import type { AppRouter } from "./router"

/**
 * The typed RPC client for the browser.
 *
 * The link targets the same origin, so the session cookie rides along exactly as it does for the REST fetches this replaces. Only the router's type crosses into the client bundle – `AppRouter` is imported as a type, so no server module behind a procedure ever ships to the browser.
 *
 * Errors arrive as `ORPCError` carrying the same code and message the REST `fail()` envelope carried (see `lib/rpc/server` for the conversion), so `rpcErrorMessage` is the drop-in replacement for `errorMessage(payload, fallback)` at migrated call sites, and `rpcResult` adapts a call into the `SendResult` shape `useAction` already consumes – a migrated form keeps its `created.ok` / `created.data` flow and changes only where the request is made.
 */
export const rpc: RouterClient<AppRouter> = createORPCClient(
	new RPCLink({
		fetch: (request, init) => fetch(request, { ...init, credentials: "same-origin" }),
		url: "/api/rpc",
	}),
)

/**
 * The same client, with fetch `keepalive` forced on.
 *
 * Only for calls that must survive the page going away – the review screen releases its claim and flushes autosaved hours from unmount cleanup and `pagehide`, where a normal request is cancelled with the document. Bodies stay far under the 64 KB keepalive limit because these procedures take ids and single entries.
 */
export const rpcKeepalive: RouterClient<AppRouter> = createORPCClient(
	new RPCLink({
		fetch: (request, init) => fetch(request, { ...init, credentials: "same-origin", keepalive: true }),
		url: "/api/rpc",
	}),
)

/** The message to show a person for a failed RPC call: the server's own refusal text when it sent one, the fallback otherwise. */
export function rpcErrorMessage(err: unknown, fallback: string): string {
	if (err instanceof ORPCError) return err.message || fallback
	if (err instanceof Error && err.message) return err.message
	return fallback
}

/** The code to branch on for a failed RPC call, when the server sent one. */
export function rpcErrorCode(err: unknown): string | undefined {
	if (!(err instanceof ORPCError)) return undefined
	const code = String(err.code)
	return code
}

/** The structured details a refusal carried, when it carried any – the `data` an `HttpError`'s details became on the server. */
export function rpcErrorData(err: unknown): unknown {
	return err instanceof ORPCError ? err.data : undefined
}

/** Run an RPC call and reduce it to the `SendResult` every form already handles. */
export async function rpcResult<T>(
	call: () => Promise<T>,
	fallback = "That did not save. Try again.",
): Promise<SendResult<T>> {
	try {
		return { data: await call(), ok: true }
	} catch (err) {
		return { message: rpcErrorMessage(err, fallback), ok: false }
	}
}
