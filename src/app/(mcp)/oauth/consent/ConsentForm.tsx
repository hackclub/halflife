"use client"

import { useState } from "react"
import { Button, Callout } from "@/app/components/ui"
import { authClient } from "@/lib/auth-client"

/**
 * The consent step: which app is asking, where its answer goes, and what it may do. Only staff can allow it; anyone else can only refuse.
 *
 * The app's name is what the app says about itself, so it is shown as the app's claim rather than as a verified fact.
 */
export function ConsentForm({
	clientName,
	email,
	redirectTarget,
	scopes,
	staff,
}: Readonly<{
	clientName: string
	email: string
	redirectTarget: string
	scopes: string[]
	staff: boolean
}>) {
	const [busy, setBusy] = useState<"allow" | "deny" | null>(null)
	const [error, setError] = useState<string | null>(null)

	async function decide(accept: boolean) {
		setBusy(accept ? "allow" : "deny")
		setError(null)
		const { error: failure } = await authClient.oauth2.consent({ accept })
		// On success the auth client sends the browser on to the app, so only a failure needs handling here.
		if (!failure) return
		setError(failure.message ?? "Could not record your answer. Try again.")
		setBusy(null)
	}

	return (
		<main className="hl-stack mx-auto max-w-md p-8">
			<h1 className="text-2xl font-bold">Allow {clientName} to use Half Life staff tools?</h1>
			<p>
				The app calls itself <strong>{clientName}</strong> and will return you to <strong>{redirectTarget}</strong>.
			</p>
			{scopes.length > 0 ? (
				<div>
					<p>It asks for:</p>
					<ul>
						{scopes.map(scope => (
							<li key={scope}>
								<code>{scope}</code>
							</li>
						))}
					</ul>
				</div>
			) : null}
			{staff ? (
				<p>Anything it does runs as you, and is recorded under your account.</p>
			) : (
				<Callout tone="danger">
					Only Half Life staff can connect an app. You are signed in as {email}. Refuse this request, or sign in with a
					staff account.
				</Callout>
			)}
			<div className="hl-row">
				{staff ? (
					<Button disabled={busy !== null} onClick={() => void decide(true)} type="button" variant="primary">
						{busy === "allow" ? "Allowing…" : "Allow"}
					</Button>
				) : null}
				<Button disabled={busy !== null} onClick={() => void decide(false)} type="button">
					{busy === "deny" ? "Refusing…" : "Refuse"}
				</Button>
			</div>
			{error ? <Callout tone="danger">{error}</Callout> : null}
		</main>
	)
}
