"use client"
import { useState } from "react"
import { Button, Callout, Field, Select, TextInput } from "@/app/components/ui"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

const ACTIONS = ["FULFILL", "REJECT", "HOLD"] as const
type DecisionAction = (typeof ACTIONS)[number]

export function OrderDecision({ orderId }: Readonly<{ orderId: string }>) {
	// Nothing is picked until staff choose, so Apply cannot fulfil an order by default.
	const [action, setAction] = useState<DecisionAction | "">("")
	const [tracking, setTracking] = useState("")
	const [carrier, setCarrier] = useState("")
	const [reason, setReason] = useState("")
	const { busy, error, run } = useAction()

	function submit(e: React.SubmitEvent) {
		e.preventDefault()
		if (action === "") return
		const body =
			action === "FULFILL"
				? { action, trackingCarrier: carrier || undefined, trackingNumber: tracking || undefined }
				: { action, reason }
		void run("submit", () => rpcResult(() => rpc.admin.shop.decideOrder({ ...body, id: orderId })))
	}

	return (
		<form className="hl-stack hl-stack--tight" onSubmit={submit}>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			<Select
				onChange={e => {
					const next = ACTIONS.find(candidate => candidate === e.target.value)
					setAction(next ?? "")
				}}
				value={action}
			>
				<option value="">Choose a decision</option>
				<option value="FULFILL">Fulfil</option>
				<option value="REJECT">Reject and refund</option>
				<option value="HOLD">Put on hold</option>
			</Select>
			{action === "FULFILL" ? (
				<>
					<Field label="Carrier">
						<TextInput onChange={e => setCarrier(e.target.value)} value={carrier} />
					</Field>
					<Field label="Tracking number">
						<TextInput onChange={e => setTracking(e.target.value)} value={tracking} />
					</Field>
				</>
			) : null}
			{action !== "" && action !== "FULFILL" ? (
				<Field hint="Shown to the participant." label="Reason">
					<TextInput onChange={e => setReason(e.target.value)} required value={reason} />
				</Field>
			) : null}
			<p className="hl-hint">Nothing changes until you press Apply.</p>
			<div>
				<Button disabled={busy !== null || action === ""} type="submit">
					{busy ? "Working…" : "Apply"}
				</Button>
			</div>
		</form>
	)
}
