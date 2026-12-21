"use client"

import { useState } from "react"
import { Button, Callout } from "@/app/components/ui"
import { signInWith } from "@/lib/auth-client"

export function SignInButton() {
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function start() {
		setBusy(true)
		setError(null)
		const result = await signInWith("hca", "/dashboard")
		// On success the browser is already on its way to Hack Club, so only a refusal needs handling here.
		if (!result.error) return
		setError(result.error.message ?? "Hack Club sign-in could not start. Try again.")
		setBusy(false)
	}

	return (
		<div className="hl-stack hl-stack--tight">
			<Button disabled={busy} onClick={() => void start()} type="button" variant="primary">
				{busy ? "Starting…" : "Sign in with Hack Club"}
			</Button>
			{error ? <Callout tone="danger">{error}</Callout> : null}
		</div>
	)
}
