"use client"

import { useState } from "react"
import { Button, Callout, Field, TextArea } from "@/app/components/ui"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

/**
 * The reason a held order shows the participant, editable while it stays on hold. The text is what they read, so keep it to what's happening and why, without internal detail.
 */
export function HoldReasonForm({ orderId, holdReason }: Readonly<{ orderId: string; holdReason: string | null }>) {
	const [reason, setReason] = useState(holdReason ?? "")
	const { busy, error, run } = useAction()
	const unchanged = reason.trim() === (holdReason ?? "").trim()

	function save() {
		void run("save", () =>
			rpcResult(() => rpc.admin.shop.decideOrder({ action: "UPDATE_HOLD", id: orderId, reason: reason.trim() })),
		)
	}

	return (
		<div className="hl-stack hl-stack--tight">
			{error ? <Callout tone="danger">{error}</Callout> : null}
			<Field hint="Shown to the participant." label="Hold reason">
				<TextArea onChange={event => setReason(event.target.value)} rows={3} value={reason} />
			</Field>
			<div>
				<Button disabled={busy !== null || reason.trim() === "" || unchanged} onClick={save} type="button">
					{busy ? "Saving…" : "Save hold reason"}
				</Button>
			</div>
		</div>
	)
}
