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
	return (
		<tr className={cx("border-b border-dashed border-line/60 align-top", editing && "bg-violet-pale/50")}>
			<td className="py-2.5 pr-3">
				<span className="block font-semibold [overflow-wrap:anywhere] text-navy">{line.name}</span>
				{line.purpose && <span className="block text-[0.8rem] leading-snug text-navy-soft">{line.purpose}</span>}
			</td>
			<td className="px-3 py-2.5 tabular-nums">{line.quantity}</td>
			<td className="px-3 py-2.5 tabular-nums">{formatUsd(line.unitCostUsd)}</td>
			<td className="px-3 py-2.5 font-semibold text-navy tabular-nums">
				{formatUsd(line.quantity * line.unitCostUsd)}
			</td>
			<td className="hand px-3 py-2.5 text-navy-soft">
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
				<td className="py-1.5 pl-2 whitespace-nowrap">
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
