"use client"

import { useCopyState } from "@/lib/use-copy"

/**
 * Copies a guide's code block. Guides are followed with the editor open beside them, so the sketch should go across in one click, not a careful drag-select that misses the last brace.
 */
export function CopyCode({ code }: { code: string }) {
	const { copy, copiedKey, failedKey } = useCopyState()

	return (
		<button
			aria-live="polite"
			className="label rounded-md px-2 py-0.5 text-[0.7rem] text-white/85 transition-colors hover:bg-white/15 hover:text-white"
			onClick={() => void copy(code)}
			type="button"
		>
			{copiedKey === null ? (failedKey === null ? "Copy" : "Select it instead") : "Copied!"}
		</button>
	)
}
