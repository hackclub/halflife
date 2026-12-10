"use client"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button, Callout, Field, Modal, TextArea } from "@/app/components/ui"
import { useConfirm } from "@/app/components/ui/useConfirm"
import { rpcResult } from "@/lib/rpc/client"
import { sendJson, useAction } from "@/lib/use-action"

/**
 * One button that sends one action and refreshes the server components on the page. Client components here own interaction only – the data on screen came from the server, so a refresh is the whole update path.
 *
 * The action is either a REST `url` (the older callers) or a typed RPC `action` receiving the same body – exactly one of the two. The reason prompt merges `{ reason }` into the body either way, so a caller names what it acts on and still asks why.
 */
export function ActionButton<TBody = unknown, TResult = unknown>({
	url,
	action,
	method = "POST",
	body,
	label,
	pendingLabel,
	variant = "default",
	tone,
	confirm,
	disabled,
	onDone,
	reasonPrompt,
	refreshOnError,
}: Readonly<{
	url?: string
	action?(body: TBody): Promise<TResult>
	method?: "POST" | "PATCH" | "DELETE"
	body?: TBody
	label: string
	pendingLabel?: string
	variant?: "default" | "primary" | "danger"
	/** How the confirm box reads. Defaults to red for a danger button, so a quieter button can still ask in red. */
	tone?: "default" | "danger"
	confirm?: string
	disabled?: boolean
	onDone?(): void
	/** Ask for a reason before sending; the text is sent as `{ reason }`. */
	reasonPrompt?: string
	/** Re-read the page even when the request fails, for an action that can partly apply before it refuses. */
	refreshOnError?: boolean
}>) {
	const router = useRouter()
	const { busy, error, run } = useAction()
	const { confirm: askConfirm, dialog: confirmDialog } = useConfirm()
	const [asking, setAsking] = useState(false)
	const [reason, setReason] = useState("")

	function send(payload: unknown) {
		void sendAndRefresh(payload)
	}

	async function sendAndRefresh(payload: unknown) {
		await run(
			"submit",
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the payload is the caller's own body prop (plus a merged reason); the compiler cannot see through the merge
			() => (action ? rpcResult(() => action(payload as TBody)) : sendJson(url ?? "", { body: payload, method })),
			() => onDone?.(),
		)
		if (refreshOnError) router.refresh()
	}

	async function submit() {
		if (!confirm) {
			afterConfirm()
			return
		}
		const result = await askConfirm({
			confirmLabel: label,
			message: confirm,
			title: label,
			tone: tone ?? (variant === "danger" ? "danger" : "default"),
		})
		if (result !== null) afterConfirm()
	}

	function afterConfirm() {
		if (reasonPrompt) {
			setReason("")
			setAsking(true)
			return
		}
		send(body)
	}

	function sendReason() {
		const trimmed = reason.trim()
		// A cancelled or empty modal is a cancelled action, not a request the server should reject for an empty reason.
		if (!trimmed) return
		setAsking(false)
		// The reason joins the body rather than replacing it, so a caller can name what it acts on and still ask why.
		const fields = typeof body === "object" && body !== null ? body : {}
		send({ ...fields, reason: trimmed })
	}

	return (
		<span className="hl-stack hl-stack--tight">
			<Button disabled={busy !== null || disabled} onClick={() => void submit()} variant={variant}>
				{busy ? (pendingLabel ?? "Working…") : label}
			</Button>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{confirmDialog}
			{asking && reasonPrompt ? (
				<Modal onClose={() => setAsking(false)} open title={reasonPrompt}>
					<Field label="Reason">
						<TextArea onChange={e => setReason(e.target.value)} rows={4} value={reason} />
					</Field>
					<div className="hl-row [justify-content:flex-end]">
						<Button onClick={() => setAsking(false)} type="button">
							Cancel
						</Button>
						<Button disabled={busy !== null || !reason.trim()} onClick={sendReason} type="button" variant="primary">
							Send
						</Button>
					</div>
				</Modal>
			) : null}
		</span>
	)
}
