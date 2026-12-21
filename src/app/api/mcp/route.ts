import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client"
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server"
import { SmartCoercionHandlerPlugin } from "@orpc/json-schema"
import { McpRegistrar } from "@orpc/mcp"
import { ZodToJsonSchemaConverter } from "@orpc/zod"
import { auth, mcpIssuer, mcpResource } from "@/lib/auth"
import { isForeignWrite, requireSession } from "@/lib/guards"
import { mcpCaller, mcpResourceMetadataUrl } from "@/lib/mcp-auth"
import { canAccessAdmin, getUserGuardState } from "@/lib/permissions"
import { appRouter } from "@/lib/rpc/router"

/**
 * The staff MCP server: the admin and review procedures as agent tools, served from `/api/mcp`.
 *
 * Tool calls run through the same standard handler as `/api/rpc`, inside this request, so the gates in `lib/rpc/server` resolve the caller exactly as they do for the browser, and `after()` side effects behave as they did over RPC. A caller is either a signed-in browser session or an OAuth access token from the sign-in server (`lib/auth`, the `/oauth` pages); either one sets the caller for the request through `lib/mcp-auth`, and nothing else does.
 * The original request rides in the initial context so the cross-site write check sees what an MCP client actually sent, which is no `Sec-Fetch-Site` at all – while a forged browser POST still refuses.
 * The endpoint answers only when `HALFLIFE_MCP_ENABLED=1`, and only to a caller who can open the staff console, so shipping this file exposes nothing on its own and a participant session gains no tool list from it. A 401 carries the RFC 9728 pointer to the protected-resource metadata, which is how an MCP client finds the sign-in.
 *
 * Only the staff namespaces are registered: the participant procedures (feed, me, projects, shop, onboarding, handoff, lapse) act as the signed-in maker on their own account, which is a different persona from the staff caller this endpoint admits.
 * Grant-card CSV export is left out as well: its result is the whole import file as one string, which belongs in a download rather than an agent's context.
 */
const converters = [new ZodToJsonSchemaConverter()]

const registrar = new McpRegistrar(appRouter, {
	converters,
	filter: (_procedure, path) =>
		(path[0] === "admin" || path[0] === "review")
		&& !(path[0] === "admin" && path[1] === "grantCards" && path[2] === "createExport"),
	plugins: [new SmartCoercionHandlerPlugin({ converters })],
})

const handler = createMcpHandler(async () => {
	const server = new McpServer({ name: "halflife-admin", version: "0.1.0" })
	await registrar.register(server, { context: ctx => ({ request: ctx.http?.req }) })
	return server
})

export const dynamic = "force-dynamic"
export const maxDuration = 60

/** The RFC 9728 pointer an MCP client follows to find the sign-in server, sent with every 401 so a client can start the OAuth flow. */
function withChallenge(response: Response, error?: "invalid_token"): Response {
	if (response.status !== 401) return response
	const headers = new Headers(response.headers)
	const parameters = error
		? `resource_metadata="${mcpResourceMetadataUrl}", error="${error}"`
		: `resource_metadata="${mcpResourceMetadataUrl}"`
	headers.set("WWW-Authenticate", `Bearer ${parameters}`)
	return new Response(response.body, { headers, status: response.status })
}

/** Run one request as a verified staff caller, so tool calls inside it resolve that user (see lib/mcp-auth). */
function serveStaff(request: Request, userId: string): Promise<Response> {
	return mcpCaller.run(userId, () => handler.fetch(request))
}

/**
 * Checks an access token against this endpoint: signed by our keys, issued by this sign-in server, and for this resource. The keys are read in-process, so the check does not depend on the site being reachable from itself.
 *
 * Returns the user the token was issued to, or null for a token that is missing, expired, forged or issued for another resource.
 */
const verifyAccessToken = oauthProviderResourceClient(auth).getActions().verifyAccessTokenRequest

async function tokenSubject(request: Request): Promise<string | null> {
	try {
		const claims = await verifyAccessToken(request, { verifyOptions: { audience: mcpResource, issuer: mcpIssuer } })
		return typeof claims.sub === "string" ? claims.sub : null
	} catch {
		return null
	}
}

/** A request from an MCP client that signed in through the OAuth flow: its access token names the user. */
async function serveWithToken(request: Request): Promise<Response> {
	const userId = await tokenSubject(request)
	if (!userId) return withChallenge(Response.json({ error: "Sign in to continue" }, { status: 401 }), "invalid_token")
	const state = await getUserGuardState(userId)
	if (!state || state.penalty === "banned" || !canAccessAdmin(state.roles))
		return Response.json({ error: "Staff access required" }, { status: 403 })
	return serveStaff(request, userId)
}

/** A request from a browser that is signed in on the site, as the MCP endpoint has always accepted. */
async function serveWithCookie(request: Request): Promise<Response> {
	const gate = await requireSession().catch(() => null)
	if (!gate) return Response.json({ error: "Something went wrong" }, { status: 500 })
	if (gate.error) return withChallenge(gate.error)
	if (!canAccessAdmin(gate.roles)) return Response.json({ error: "Staff access required" }, { status: 403 })
	return serveStaff(request, gate.user.id)
}

function handle(request: Request): Promise<Response> {
	if (process.env.HALFLIFE_MCP_ENABLED !== "1") return Promise.resolve(new Response("Not found", { status: 404 }))
	if (isForeignWrite(request))
		return Promise.resolve(Response.json({ error: "Cross-site requests are not accepted" }, { status: 403 }))
	if (request.headers.has("authorization")) return serveWithToken(request)
	return serveWithCookie(request)
}

export const GET = handle
export const POST = handle
export const DELETE = handle
