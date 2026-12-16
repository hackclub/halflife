"use client"

import { IconPencil, IconX } from "@/components/platform/icons"
import type { BomLine } from "@/lib/bom-schema"
import { cx } from "@/lib/cx"
import { formatUsd } from "@/lib/money"
import { isSafeUrl } from "@/lib/safe-url"

/** One parts line, read-only until the maker presses edit or remove. */
export function BomLineRow({
	editing,
	line,
	locked,
	onEdit,
	onRemove,
	saving,
}: {
	editing: boolean
	line: BomLine
	locked: string | null
	onEdit(line: BomLine): void
	onRemove(line: BomLine): void
	saving: boolean
}) {
	// Below sm the row stacks: cells become full-width lines under the part name, each labelled, instead of a 480px table scrolling sideways under a thumb. The header row hides at the same breakpoint (see BomEditor), so the labels carry the meaning there.
	return (
		<tr
			className={cx(
				"block border-b border-dashed border-line/60 align-top sm:table-row",
				editing && "bg-violet-pale/50",
			)}
		>
			<td className="block px-1 pt-2.5 sm:table-cell sm:px-3 sm:py-2.5 sm:pr-3">
				<span className="block font-semibold [overflow-wrap:anywhere] text-navy">{line.name}</span>
				{line.purpose && <span className="block text-[0.8rem] leading-snug text-navy-soft">{line.purpose}</span>}
			</td>
			<td className="block px-1 py-1 tabular-nums sm:table-cell sm:px-3 sm:py-2.5">
				<span className="hand text-[0.78rem] text-navy-soft sm:hidden">Qty </span>
				{line.quantity}
			</td>
			<td className="block px-1 py-1 tabular-nums sm:table-cell sm:px-3 sm:py-2.5">
				<span className="hand text-[0.78rem] text-navy-soft sm:hidden">Unit </span>
				{formatUsd(line.unitCostUsd)}
			</td>
			<td className="block px-1 py-1 font-semibold text-navy tabular-nums sm:table-cell sm:px-3 sm:py-2.5">
				<span className="hand text-[0.78rem] font-normal text-navy-soft sm:hidden">Total </span>
				{formatUsd(line.quantity * line.unitCostUsd)}
			</td>
			<td className="hand block px-1 py-1 pb-2.5 text-navy-soft sm:table-cell sm:px-3 sm:py-2.5">
				<span className="hand text-[0.78rem] sm:hidden">Vendor </span>
				{/* A link a browser may be sent to only when it really is one: the field is free text, so anything else (a script scheme, a bare domain) renders as plain vendor text. */}
				{isSafeUrl(line.link) ? (
					<a
						className="underline decoration-line-strong underline-offset-4 hover:text-navy hover:decoration-violet"
						href={line.link}
						rel="noopener noreferrer"
						target="_blank"
					>
						{line.vendor || "link"}
					</a>
				) : (
					line.vendor || "-"
				)}
			</td>
			{!locked && (
				<td className="block px-1 pb-2.5 whitespace-nowrap sm:table-cell sm:py-1.5 sm:pl-2">
					<button
						aria-label={`Edit ${line.name}`}
						className="inline-grid size-8 place-items-center rounded-full text-navy-soft transition-colors hover:bg-black/5 hover:text-navy"
						disabled={saving}
						onClick={() => onEdit(line)}
						type="button"
					>
						<IconPencil className="text-sm" />
					</button>
					<button
						aria-label={`Remove ${line.name}`}
						className="inline-grid size-8 place-items-center rounded-full text-navy-soft transition-colors hover:bg-coral/10 hover:text-coral-deep"
						disabled={saving}
						onClick={() => onRemove(line)}
						type="button"
					>
						<IconX className="text-sm" />
					</button>
				</td>
			)}
		</tr>
	)
}
