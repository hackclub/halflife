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
			<ul className="mt-3 grid gap-2">
				{rows.map(row => (
					<li className="flex items-start gap-2.5" key={row.label}>
						<span
							aria-hidden="true"
							className={cx(
								"mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
								row.done ? "bg-mint text-teal-ink" : "bg-coral/15 text-coral-deep",
							)}
						>
							{row.done ? (
								<IconCheck className="text-[0.7rem]" strokeWidth={3.4} />
							) : (
								<IconWarning className="text-[0.75rem]" />
							)}
						</span>
						<p className="min-w-0 flex-1 text-[0.9rem] leading-snug text-navy">
							<strong className="font-bold">{row.label}</strong> <span className="text-navy-soft">– {row.detail}</span>
							{row.href && (
								<>
									{" "}
									<a
										className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
										href={row.href}
									>
										Fix
									</a>
								</>
							)}
						</p>
					</li>
				))}
			</ul>
		</Panel>
	)
}
