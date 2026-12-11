"use client"

import { useCopyState } from "@/lib/use-copy"

interface Props {
	email: string
}

/**
 * The address in the users table, copied by clicking it. A staff member searching for an account usually wants the address somewhere else next, and dragging across a monospace cell for it is work the click should do.
 */
export function CopyEmail({ email }: Props) {
	const { copy, copiedKey, failedKey } = useCopyState()

	return (
		<button
			aria-label={`Copy ${email}`}
			className="hl-copy hl-mono"
			onClick={() => void copy(email)}
			title="Copy this address"
			type="button"
		>
			{email}
			{copiedKey === null ? null : (
				<span className="hl-copy-note" role="status">
					copied
				</span>
			)}
			{failedKey === null ? null : <span className="hl-copy-note">select it instead</span>}
		</button>
	)
}
