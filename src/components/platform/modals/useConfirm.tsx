"use client"

import type { ReactNode } from "react"
import { Button, borderedInputClass } from "@/components/platform/ui"
import { type ConfirmOptions, useConfirmState } from "@/lib/use-confirm-state"
import { Modal, ModalTitle } from "./Modal"

export type { ConfirmOptions } from "@/lib/use-confirm-state"

/**
 * The participant side's replacement for `window.confirm` and `window.prompt`, drawn in the platform's own modal. Render the returned `dialog`, then `await confirm(...)`.
 *
 * The promise resolves to `null` when the reader cancels, and to the typed text (or an empty string when there is no input) when they go ahead, matching the console's version.
 */
export function useConfirm(): { dialog: ReactNode; confirm(options: ConfirmOptions): Promise<string | null> } {
	const { close, confirm, pending, setText, text } = useConfirmState()

	const dialog = pending ? (
		<Modal footer={null} onClose={() => close(null)} open size="md">
			<ModalTitle>{pending.options.title}</ModalTitle>
			<p style={{ margin: 0 }}>{pending.options.message}</p>
			{pending.options.input ? (
				<label className="mt-4" style={{ display: "block" }}>
					<span className="mb-[0.35rem]" style={{ display: "block", fontWeight: 600 }}>
						{pending.options.input.label}
					</span>
					<textarea
						className={borderedInputClass}
						onChange={event => setText(event.target.value)}
						placeholder={pending.options.input.placeholder}
						rows={3}
						value={text}
					/>
				</label>
			) : null}
			<div className="[justify-content:flex-end] mt-5" style={{ display: "flex", gap: "0.75rem" }}>
				<Button onClick={() => close(null)} type="button" variant="outline">
					Cancel
				</Button>
				<Button
					disabled={pending.options.input !== undefined && text.trim() === ""}
					onClick={() => close(pending.options.input ? text.trim() : "")}
					type="button"
					variant={pending.options.tone === "danger" ? "coral" : "solid"}
				>
					{pending.options.confirmLabel ?? "Continue"}
				</Button>
			</div>
		</Modal>
	) : null

	return { confirm, dialog }
}
