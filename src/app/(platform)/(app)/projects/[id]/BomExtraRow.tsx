"use client"

import { useId, useState } from "react"
import { cx } from "@/lib/cx"
import { formatUsd, round2 } from "@/lib/money"

/**
 * The order-wide line. The amount is edited in the row itself and saved when the field is left or Enter is pressed – there is nothing else about it to edit, so it never needs the form.
 */
export function BomExtraRow({
	label,
	hint,
	value,
	locked,
	disabled,
	onSave,
}: {
	label: string
	hint: string
	value: number
	locked: string | null
	disabled: boolean
	onSave(value: number): Promise<boolean>
}) {
	const id = useId()
	const [draft, setDraft] = useState(value ? value.toFixed(2) : "")
	const [invalid, setInvalid] = useState(false)

	async function commit() {
		const cleaned = draft.replaceAll("$", "").replaceAll(",", "").trim()
		const n = cleaned === "" ? 0 : Number(cleaned)
		if (!Number.isFinite(n) || n < 0) {
			setInvalid(true)
			return
		}
		setInvalid(false)
		const cents = round2(n)
		if (await onSave(cents)) setDraft(cents ? cents.toFixed(2) : "")
	}

	return (
		<tr className="border-b border-dashed border-line/60 align-middle last:border-0">
			<td className="py-2.5 pr-3">
				<label className="block font-semibold text-navy" htmlFor={id}>
					{label}
				</label>
				<span className="block text-[0.8rem] leading-snug text-navy-soft">{hint}</span>
			</td>
			<td className="px-3 py-2.5 text-navy-soft">-</td>
			<td className="px-3 py-2.5 text-navy-soft">-</td>
			<td className="px-3 py-1.5 font-semibold text-navy tabular-nums" colSpan={locked ? 2 : 3}>
				{locked ? (
					formatUsd(value)
				) : (
					<span className="inline-flex items-center gap-1">
						<span aria-hidden="true">$</span>
						<input
							aria-describedby={invalid ? `${id}-error` : undefined}
							aria-invalid={invalid || undefined}
							// Its own look rather than inputClass: a white field on the white panel reads as a printed number, not one you can change.
							className={cx(
								"block w-24 rounded-lg border-2 border-field bg-black/[.03] px-2.5 py-1.5 text-[0.86rem] text-navy tabular-nums outline-none placeholder:text-navy-faint",
								"transition-colors hover:border-navy-soft focus:border-violet focus:bg-white",
								invalid && "border-coral-deep! text-coral-deep",
							)}
							disabled={disabled}
							id={id}
							inputMode="decimal"
							onBlur={() => void commit()}
							onChange={e => {
								setDraft(e.target.value.replaceAll("$", ""))
								if (invalid) setInvalid(false)
							}}
							onKeyDown={e => {
								if (e.key === "Enter") {
									e.preventDefault()
									e.currentTarget.blur()
								}
							}}
							placeholder="0.00"
							value={draft}
						/>
						{invalid && (
							<p className="hand mt-1 text-[0.76rem] text-coral-deep" id={`${id}-error`} role="alert">
								Enter 0 or more, e.g. 12.50.
							</p>
						)}
					</span>
				)}
			</td>
		</tr>
	)
}
