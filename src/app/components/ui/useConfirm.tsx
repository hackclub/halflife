"use client"

import type { ReactNode } from "react"
import { Button, Field, Modal, TextArea } from "@/app/components/ui"
import { type ConfirmOptions, useConfirmState } from "@/lib/use-confirm-state"

export type { ConfirmOptions } from "@/lib/use-confirm-state"

/**
 * The console's replacement for `window.confirm` and `window.prompt`. Render the returned `dialog` somewhere in the component, then `await confirm(...)`.
 *
 * The promise resolves to `null` when the reader cancels, and to the typed text (or an empty string when there is no input) when they go ahead. That keeps the caller's flow the same as the browser's: a guard at the top, and the action below it.
 */
export function useConfirm(): { dialog: ReactNode; confirm(options: ConfirmOptions): Promise<string | null> } {
	const { close, confirm, pending, setText, text } = useConfirmState()

	const dialog = pending ? (
		<Modal onClose={() => close(null)} open title={pending.options.title}>
			<p style={{ margin: 0 }}>{pending.options.message}</p>
			{pending.options.input ? (
				<Field label={pending.options.input.label}>
					<TextArea
						onChange={event => setText(event.target.value)}
						placeholder={pending.options.input.placeholder}
						rows={3}
						value={text}
					/>
				</Field>
			) : null}
			<div className="hl-row [justify-content:flex-end]">
				<Button onClick={() => close(null)} type="button">
					Cancel
				</Button>
				<Button
					disabled={pending.options.input !== undefined && text.trim() === ""}
					onClick={() => close(pending.options.input ? text.trim() : "")}
					type="button"
					variant={pending.options.tone === "danger" ? "danger" : "primary"}
				>
					{pending.options.confirmLabel ?? "Continue"}
				</Button>
			</div>
		</Modal>
	) : null

	return { confirm, dialog }
}
