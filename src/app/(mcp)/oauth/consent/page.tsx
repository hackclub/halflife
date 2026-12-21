import { verifyOAuthQueryParams } from "@better-auth/oauth-provider"
import { headers } from "next/headers"
import { Callout } from "@/app/components/ui"
import { auth } from "@/lib/auth"
import { canAccessAdmin, getUserGuardState } from "@/lib/permissions"
import { ConsentForm } from "./ConsentForm"

export const dynamic = "force-dynamic"

interface Search {
	[key: string]: string | string[] | undefined
}

/**
 * The signed authorize query, rebuilt from the page's parameters. Only the signed parameters are kept, so anything else on the URL cannot break the signature.
 */
function signedQuery(search: Search): string {
	const all = new URLSearchParams()
	for (const [key, value] of Object.entries(search))
		for (const item of [value].flat()) if (item !== undefined) all.append(key, item)
	const signed = new Set(["sig", "ba_param", ...all.getAll("ba_param")])
	return new URLSearchParams([...all].filter(([key]) => signed.has(key))).toString()
}

/** The host a sign-in is returned to, or the whole value for a non-web scheme such as a native app's callback. */
function redirectTarget(redirect: string): string {
	try {
		const url = new URL(redirect)
		return url.protocol === "https:" || url.protocol === "http:" ? url.host : redirect
	} catch {
		return redirect
	}
}

function Notice({ children }: Readonly<{ children: React.ReactNode }>) {
	return (
		<main className="hl-stack mx-auto max-w-md p-8">
			<Callout tone="danger">{children}</Callout>
		</main>
	)
}

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
	const query = signedQuery(await searchParams)
	const { secret } = await auth.$context
	// Rejects a query that was changed or has expired, so the consent shown is the one the client asked for.
	if (!(await verifyOAuthQueryParams(query, secret)))
		return <Notice>This request has expired or was changed. Start the connection again from your app.</Notice>

	const params = new URLSearchParams(query)
	const requestHeaders = await headers()
	const session = await auth.api.getSession({ headers: requestHeaders })
	if (!session) return <Notice>Sign in again from your app to continue.</Notice>

	const state = await getUserGuardState(session.user.id)
	const staff = state !== null && state.penalty !== "banned" && canAccessAdmin(state.roles)

	let clientName: string
	try {
		const client = await auth.api.getOAuthClientPublic({
			headers: requestHeaders,
			query: { client_id: params.get("client_id") ?? "" },
		})
		clientName = client.client_name ?? client.client_id
	} catch {
		return <Notice>This app is not registered with Half Life.</Notice>
	}

	return (
		<ConsentForm
			clientName={clientName}
			email={session.user.email}
			redirectTarget={redirectTarget(params.get("redirect_uri") ?? "")}
			scopes={(params.get("scope") ?? "").split(" ").filter(Boolean)}
			staff={staff}
		/>
	)
}
