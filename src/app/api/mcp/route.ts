import { createMcpHandler, McpServer } from "@modelcontextprotocol/server"
import { SmartCoercionHandlerPlugin } from "@orpc/json-schema"
import { McpRegistrar } from "@orpc/mcp"
import { ZodToJsonSchemaConverter } from "@orpc/zod"
import { isForeignWrite, requireSession } from "@/lib/guards"
import { canAccessAdmin } from "@/lib/permissions"
import { appRouter } from "@/lib/rpc/router"

/**
 * The staff MCP server: the admin and review procedures as agent tools, served from `/api/mcp`.
 *
 * Tool calls run through the same standard handler as `/api/rpc`, inside this request, so the gates in `lib/rpc/server` resolve the session from its headers exactly as they do for the browser, and `after()` side effects behave as they did over RPC.
 * The original request rides in the initial context so the cross-site write check sees what an MCP client actually sent, which is no `Sec-Fetch-Site` at all – while a forged browser POST still refuses.
 * The endpoint answers only when `HALFLIFE_MCP_ENABLED=1`, and only to a caller who can open the staff console, so shipping this file exposes nothing on its own and a participant session gains no tool list from it.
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

async function handle(request: Request): Promise<Response> {
	if (process.env.HALFLIFE_MCP_ENABLED !== "1") return new Response("Not found", { status: 404 })
	if (isForeignWrite(request)) return Response.json({ error: "Cross-site requests are not accepted" }, { status: 403 })

	const gate = await requireSession().catch(() => null)
	if (!gate) return Response.json({ error: "Something went wrong" }, { status: 500 })
	if (gate.error) return gate.error
	if (!canAccessAdmin(gate.roles)) return Response.json({ error: "Staff access required" }, { status: 403 })

	return handler.fetch(request)
}

export const GET = handle
export const POST = handle
export const DELETE = handle
