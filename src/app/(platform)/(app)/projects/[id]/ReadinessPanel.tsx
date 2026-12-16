"use client"

import { IconCheck, IconWarning } from "@/components/platform/icons"
import { Panel } from "@/components/platform/ui"
import { cx } from "@/lib/cx"

/** One hand-in gate, as the project page can state it before the submit sheet runs its own checks. */
export interface ReadinessRow {
	detail: string
	done: boolean
	/** Where the fix lives on this page, when it is on this page. */
	href?: string
	label: string
}

/**
 * Where this phase stands against the submit sheet's gates, on the project page itself.
 *
 * The sheet has always been the first place a maker learned what a hand-in needs – a cover, a longer description, the tier's hours – discovered one refusal at a time inside the modal. This mirrors those gates from what the page already knows (the sheet still checks for real, repo and reel included), so the fixes happen where the things themselves are edited.
 */
export function ReadinessPanel({ rows }: { rows: readonly ReadinessRow[] }) {
	if (rows.length === 0) return null
	return (
		<Panel className="mt-5 bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
			<h3 className="text-[0.95rem] font-extrabold text-navy">Ready to hand in?</h3>
			<p className="hand mt-1 max-w-[62ch] text-[0.84rem] leading-snug text-navy-soft">
				Where this phase stands against the gates in the submit sheet. The sheet checks again when you hand in, repo and
				reel included.
			</p>
			{/* A table, so each gate and where it stands line up in columns a maker can scan down, instead of one wrapped sentence per row. */}
			<div className="mt-3 overflow-x-auto">
				<table className="w-full border-collapse text-left">
					<thead>
						<tr>
							<th className="pb-1.5" scope="col">
								<span className="sr-only">Status</span>
							</th>
							<th className="pb-1.5 pr-3 text-[0.78rem] font-bold text-navy-soft" scope="col">
								Check
							</th>
							<th className="pb-1.5 text-[0.78rem] font-bold text-navy-soft" scope="col">
								Where it stands
							</th>
							<th className="pb-1.5 pl-3" scope="col">
								<span className="sr-only">Fix</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map(row => (
							<tr className="border-t border-dashed border-line" key={row.label}>
								<td className="py-2 pr-2.5 align-top">
									<span
										aria-label={row.done ? "Done" : "Needs attention"}
										className={cx(
											"grid size-5 place-items-center rounded-full",
											row.done ? "bg-mint text-teal-ink" : "bg-coral/15 text-coral-deep",
										)}
										role="img"
									>
										{row.done ? (
											<IconCheck className="text-[0.7rem]" strokeWidth={3.4} />
										) : (
											<IconWarning className="text-[0.75rem]" />
										)}
									</span>
								</td>
								<th className="py-2 pr-3 align-top text-[0.9rem] font-bold text-navy" scope="row">
									{row.label}
								</th>
								<td className="py-2 align-top text-[0.88rem] leading-snug text-navy-soft">{row.detail}</td>
								<td className="py-2 pl-3 align-top">
									{row.href && (
										<a
											className="font-semibold whitespace-nowrap text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
											href={row.href}
										>
											Fix
										</a>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</Panel>
	)
}
