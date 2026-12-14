import "server-only"
import type { NextRequest, NextResponse } from "next/server"
import { type ApiErrorBody, fail } from "@/lib/api"
import { secretsMatch } from "@/lib/secrets"

/**
 * Returns null when the caller is authorised, or the response to send back.
 *
 * An unset env var yields 503, never an open route: a machine endpoint that silently stops checking its key is worse than one that stops working.
 */
export function requireBearerAuth(request: NextRequest, envVars: string[]): NextResponse<ApiErrorBody> | null {
	const expected = envVars.map(v => process.env[v]).filter((v): v is string => Boolean(v))
	if (expected.length === 0) return fail("NOT_CONFIGURED", `Set one of ${envVars.join(", ")} to enable this endpoint`)

	const header = request.headers.get("authorization") ?? ""
	const match = /^Bearer\s+(.+)$/i.exec(header)
	if (!match?.[1]) return fail("UNAUTHENTICATED", "Missing bearer token")

	const presented = match[1].trim()
	if (!expected.some(token => secretsMatch(token, presented))) return fail("UNAUTHENTICATED", "Invalid bearer token")
	return null
}

export function requireIntegrationAuth(request: NextRequest): NextResponse<ApiErrorBody> | null {
	return requireBearerAuth(request, ["INTEGRATION_API_KEY"])
}

/** The read-only export accepts a narrower per-partner key as well. */
export type ExportScope = "internal" | "partner"

/**
 * Authorise the participant export and say which key matched, because the fields a partner may see are narrower than the internal key's: only `INTEGRATION_API_KEY` holders get the contact identifiers.
 */
export function requireExportAuth(
	request: NextRequest,
): { denied: NextResponse<ApiErrorBody> } | { scope: ExportScope } {
	const internal = process.env.INTEGRATION_API_KEY
	const partner = process.env.EXPORT_API_KEY
	if (!internal && !partner)
		return { denied: fail("NOT_CONFIGURED", "Set EXPORT_API_KEY or INTEGRATION_API_KEY to enable this endpoint") }

	const header = request.headers.get("authorization") ?? ""
	const match = /^Bearer\s+(.+)$/i.exec(header)
	if (!match?.[1]) return { denied: fail("UNAUTHENTICATED", "Missing bearer token") }

	const presented = match[1].trim()
	if (internal && secretsMatch(internal, presented)) return { scope: "internal" }
	if (partner && secretsMatch(partner, presented)) return { scope: "partner" }
	return { denied: fail("UNAUTHENTICATED", "Invalid bearer token") }
}
