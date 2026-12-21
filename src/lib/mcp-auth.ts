import "server-only"
import { AsyncLocalStorage } from "node:async_hooks"
import { toNextJsHandler } from "better-auth/next-js"
import { auth, mcpResource } from "@/lib/auth"

/**
 * The user a verified MCP request belongs to, for the length of that one request.
 *
 * `app/api/mcp` sets it once a cookie session or an access token has checked out, and `resolve` in lib/guards reads it, so the tool calls that run inside the request see the same caller a signed-in browser would. It is only ever set from a verified identity, never from a header, so a request cannot name its own user.
 */
export const mcpCaller = new AsyncLocalStorage<string>()

/**
 * Where an MCP client finds the protected-resource metadata for this endpoint (RFC 9728): the resource's path inserted after the well-known path, on the resource's own origin.
 */
export const mcpResourceMetadataUrl = `${new URL(mcpResource).origin}/.well-known/oauth-protected-resource/api/mcp`

const authRouteHandler = toNextJsHandler(auth)

/** The RFC 9728 metadata request, answered by the auth handler (see app/.well-known). */
export const serveProtectedResourceMetadata = (request: Request): Promise<Response> => authRouteHandler.GET(request)
