import { cx } from "@/lib/cx"
import type { ChecklistStepData } from "@/lib/review-checklist"

/**
 * What reviewers check on this hand-in, shown before it is handed in.
 *
 * The same steps the review console ticks off (`lib/review-checklist`), read-only here: the automated repo checks above say whether the files exist, and this says what a reviewer actually looks for in them – the qualitative half that used to surface only as a return reason. Visibility first, with no new gate: nothing here blocks the hand-in.
 */
export function MakerChecklist({ steps }: { steps: readonly ChecklistStepData[] }) {
	if (steps.length === 0) return null
	return (
		<section
			aria-labelledby="maker-checklist-title"
			className="sketch mb-5 rounded-2xl bg-white px-4 py-4 sm:px-5"
			style={{ "--sk-radius": "16px" }}
		>
			<h3 className="label text-violet-deep" id="maker-checklist-title">
				What reviewers check
			</h3>
			<ul className="mt-3 grid gap-3.5">
				{steps.map(step => (
					<li key={step.key}>
						<p className="text-[0.9rem] font-bold text-navy">
							{step.label}
							{step.required !== null && (
								<span
									className={cx(
										"hand ml-2 text-[0.78rem] font-semibold",
										step.required ? "text-coral-deep" : "text-orange-ink",
									)}
								>
									{step.required ? "Required this week" : "Recommended this week"}
								</span>
							)}
						</p>
						{step.sections.map((section, index) =>
							section.kind === "para" ? (
								<p className="mt-1 max-w-[68ch] text-[0.84rem] leading-snug text-navy-soft" key={index}>
									{section.text}
								</p>
							) : (
								<ul className="mt-1 grid list-disc gap-0.5 pl-5 text-[0.84rem] leading-snug text-navy-soft" key={index}>
									{section.items.map(item => (
										<li key={item}>{item}</li>
									))}
								</ul>
							),
						)}
					</li>
				))}
			</ul>
		</section>
	)
}
