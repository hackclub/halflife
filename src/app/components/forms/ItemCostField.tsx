"use client"
import { useState } from "react"
import { Button, Callout, TextInput } from "@/app/components/ui"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

/** Set what one unit of an item costs Hack Club, from the catalogue row. */
export function ItemCostField({ itemId, costUsd }: Readonly<{ itemId: string; costUsd: number | null }>) {
	const [value, setValue] = useState(costUsd === null ? "" : String(costUsd))
	const { busy, error, run } = useAction()
	const dirty = value !== (costUsd === null ? "" : String(costUsd))

	function submit(e: React.SubmitEvent) {
		e.preventDefault()
		void run("submit", () =>
			rpcResult(() => rpc.admin.shop.updateItem({ costUsd: value === "" ? null : Number(value), id: itemId })),
		)
	}

	return (
		<form className="hl-row" onSubmit={submit} style={{ flexWrap: "nowrap", gap: "0.4rem" }}>
			<TextInput
				aria-label="Cost in USD"
				min="0"
				onChange={e => setValue(e.target.value)}
				placeholder="not set"
				step="0.01"
				style={{ width: "7rem" }}
				type="number"
				value={value}
			/>
			{dirty ? (
				<Button disabled={busy !== null} type="submit">
					{busy ? "Saving…" : "Save"}
				</Button>
			) : null}
			{error ? <Callout tone="danger">{error}</Callout> : null}
		</form>
	)
}
