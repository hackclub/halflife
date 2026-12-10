import type { ReactNode } from "react"
import { EXPANDED_ROWS, JUSTIFICATION_KEY, type Layout } from "@/components/review/unified-layout"
import type { UnifiedField } from "@/lib/review-platform/types"

/** A column's label as the screen shows it: the base's name, without the `Optional - ` prefix that only matters to the pipeline. */
const labelOf = (field: UnifiedField): string => field.label.replace(/^Optional - /, "")

/**
 * One field of the unified record: its label, a reset back to the generated value once edited, and the input or textarea holding the admin's value.
 *
 * The form owns the values; this piece only renders one field's slice and reports edits back. A design's code URL writes the playable URL too (`oneUrl`), which the parent's change handler owns.
 */
export function UnifiedFieldInput({
	def,
	edited,
	expanded,
	layout,
	onChange,
	onReset,
	onToggleExpanded,
	oneUrl,
	value,
}: {
	def: UnifiedField
	edited: boolean
	expanded: boolean
	layout: Layout
	onChange(value: string): void
	onReset(): void
	onToggleExpanded(): void
	oneUrl: boolean
	value: string
}): ReactNode {
	const { key, rows, span } = layout
	const id = `unified-${key}`
	return (
		<div className={["field", span ? `unified__span-${span}` : ""].filter(Boolean).join(" ")}>
			<div className="unified__label">
				<label className="field__label" htmlFor={id}>
					{oneUrl && key === "codeUrl" ? "Code & Playable URL" : labelOf(def)}
				</label>
				<span>
					{edited ? (
						<button className="unified__reset" onClick={onReset} type="button">
							reset
						</button>
					) : null}
					{key === JUSTIFICATION_KEY ? (
						<>
							{edited ? " · " : null}
							<button aria-expanded={expanded} className="unified__reset" onClick={onToggleExpanded} type="button">
								{expanded ? "collapse" : "expand"}
							</button>
						</>
					) : null}
				</span>
			</div>
			{rows ? (
				<textarea
					className="field__textarea"
					id={id}
					onChange={e => onChange(e.target.value)}
					rows={key === JUSTIFICATION_KEY && expanded ? EXPANDED_ROWS : rows}
					value={value}
				/>
			) : (
				<input
					className="field__input"
					id={id}
					inputMode={key === "overrideHoursSpent" ? "decimal" : undefined}
					onChange={e => onChange(e.target.value)}
					value={value}
				/>
			)}
		</div>
	)
}

/** A field the approving reviewer filled at T1. Without `onChange` it is read-only; with one it edits its paragraph of the justification in place. */
export function reviewerNote(
	key: string,
	label: string,
	text: string,
	span: number,
	{ onChange, rows }: { onChange?(value: string): void; rows?: number } = {},
): ReactNode {
	const id = `unified-t1-${key}`
	const props = {
		id,
		placeholder: "—",
		readOnly: !onChange,
		value: text,
		...(onChange ? { onChange: (e: { target: { value: string } }) => onChange(e.target.value) } : {}),
	}
	return (
		<div className={`field unified__span-${span}`} key={id}>
			<div className="unified__label">
				<label className="field__label" htmlFor={id}>
					{label}
				</label>
			</div>
			{rows ? (
				<textarea className="field__textarea" rows={rows} {...props} />
			) : (
				<input className="field__input" {...props} />
			)}
		</div>
	)
}
