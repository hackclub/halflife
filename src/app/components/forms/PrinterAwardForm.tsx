"use client"
import { useState } from "react"
import { Callout, Select, TextInput } from "@/app/components/ui"
import type { PrinterAwardStatus } from "@/lib/enums"
import { PRINTER_AWARD_LABELS, PRINTER_AWARD_NEXT } from "@/lib/printer-award"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

/**
 * One printer award's next step: lock the address, pack, ship, deliver, or revoke. The moves offered are the same ones the server enforces, so the form cannot propose a transition the API will refuse.
 */
export function PrinterAwardForm({ awardId, status }: Readonly<{ awardId: string; status: PrinterAwardStatus }>) {
	const [next, setNext] = useState<PrinterAwardStatus | "">("")
	const [trackingNumber, setTrackingNumber] = useState("")
	const [trackingCarrier, setTrackingCarrier] = useState("")
	const [note, setNote] = useState("")
	const { busy, error, run } = useAction()

	const options = PRINTER_AWARD_NEXT[status]
	if (options.length === 0) return <span className="hl-hint">final</span>

	function save() {
		if (!next) return
		const nextStatus = next
		void run(
			"save",
			() =>
				rpcResult(() =>
					rpc.admin.updatePrinterAward({
						id: awardId,
						note,
						status: nextStatus,
						...(nextStatus === "SHIPPED" || nextStatus === "DELIVERED" ? { trackingCarrier, trackingNumber } : {}),
					}),
				),
			() => {
				setNext("")
				setTrackingNumber("")
				setTrackingCarrier("")
				setNote("")
			},
		)
	}

	return (
		<form
			className="hl-stack hl-stack--tight min-w-48"
			onSubmit={e => {
				e.preventDefault()
				save()
			}}
			style={{ gap: "0.4rem" }}
		>
			<Select
				aria-label="Next printer award status"
				disabled={busy !== null}
				onChange={e => {
					const picked = options.find(option => option === e.target.value)
					setNext(picked ?? "")
				}}
				value={next}
			>
				<option value="">Move to…</option>
				{options.map(value => (
					<option key={value} value={value}>
						{PRINTER_AWARD_LABELS[value]}
					</option>
				))}
			</Select>
			{next === "SHIPPED" || next === "DELIVERED" ? (
				<>
					<TextInput
						disabled={busy !== null}
						onChange={e => setTrackingNumber(e.target.value)}
						placeholder="Tracking number"
						value={trackingNumber}
					/>
					<TextInput
						disabled={busy !== null}
						onChange={e => setTrackingCarrier(e.target.value)}
						placeholder="Carrier"
						value={trackingCarrier}
					/>
				</>
			) : null}
			{next ? (
				<TextInput
					disabled={busy !== null}
					onChange={e => setNote(e.target.value)}
					placeholder={next === "REVOKED" ? "Reason (required)" : "Note (optional)"}
					value={note}
				/>
			) : null}
			<button
				className="hl-btn"
				disabled={busy !== null || !next || (next === "REVOKED" && !note.trim())}
				type="submit"
			>
				Save
			</button>
			{error ? <Callout tone="danger">{error}</Callout> : null}
		</form>
	)
}
