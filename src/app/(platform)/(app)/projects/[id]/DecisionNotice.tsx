"use client"

import { IconWarning } from "@/components/platform/icons"
import { textWithImages } from "@/components/platform/Markdown"
import { Button, Panel } from "@/components/platform/ui"
import type { ProjectPageData } from "@/lib/queries/project-page"
import { HELP_CHANNEL_URL } from "@/lib/routes"
import { useStoreUi } from "@/lib/store"
import { PhaseHours, SubmissionMeter } from "./ReviewState"

/**
 * What a decided phase needs, before anything else on the page.
 *
 * A return is the one review state a maker is expected to act on, but its note used to live only in the Review block below the project's own details – far enough down that "Design needs changes" on the projects page read as a change the project page never explained. This puts the same note and the resubmit action at the very top, so opening a project answers the question its card raised.
 *
 * A rejection is the other half of that: it has no resubmit action, because the phase cannot be handed in again until an admin reopens it, but it still needs its reason and its state at the top. Leaving it only in the Review block made a rejected project look like one nobody had looked at.
 */
export function DecisionNotice({
	designClosed,
	phases,
	projectId,
	warmup,
	weekFor,
	hasCover,
}: {
	phases: ProjectPageData["phases"]
	projectId: string
	/** The design deadline has closed this project's design, so a returned one is final. */
	designClosed: boolean
	/** A warm-up project's submit sheet lives on week 0, whichever its phase. */
	warmup: boolean
	weekFor(phase: "DESIGN" | "BUILD"): number
	/** No cover image, no hand-in: the same gate the submit sheet and the server hold. */
	hasCover: boolean
}) {
	const { setOpenCheckpoint } = useStoreUi()
	const returned = phases.filter(p => p.status === "update_requested")
	const rejected = phases.filter(p => p.status === "rejected")
	if (returned.length === 0 && rejected.length === 0) return null

	return (
		<div className="mt-5 grid gap-4">
			{returned.map(p => {
				const remaining = Math.max(0, p.submissionLimit - p.submissionsUsed)
				return (
					<Panel className="bg-gold-pale/70 px-5 py-5 sm:px-6" key={p.phase} radius={20} tone="gold">
						<div className="flex items-start gap-2.5">
							<IconWarning className="mt-0.5 shrink-0 text-[1.15rem] text-gold-ink" />
							<div className="min-w-0 flex-1">
								<p className="text-[1.05rem] leading-tight font-extrabold text-navy">
									{p.phase === "DESIGN" ? "Design" : "Build"} needs changes
								</p>
								<div className="mt-1.5">
									<PhaseHours phase={p} />
								</div>
								{p.comments ? (
									// Pre-lined, so a reviewer's own line breaks survive: their note is often a list, and reflowing it into one paragraph loses which request ended and the next began.
									<p className="mt-1.5 text-[0.92rem] leading-relaxed whitespace-pre-line [overflow-wrap:anywhere] text-navy">
										{textWithImages(p.comments, "note")}
									</p>
								) : (
									<p className="hand mt-1.5 text-[0.9rem] leading-relaxed text-navy-soft">
										no reason was recorded with this decision. If that looks wrong, open a ticket in{" "}
										<a
											className="underline decoration-dashed underline-offset-4"
											href={HELP_CHANNEL_URL}
											rel="noopener noreferrer"
											target="_blank"
										>
											#half-life-help
										</a>
										.
									</p>
								)}
								<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-white/60 px-3.5 py-2.5">
									<span className="label text-gold-ink">Submissions</span>
									<SubmissionMeter limit={p.submissionLimit} used={p.submissionsUsed} />
								</div>
								{designClosed && p.phase === "DESIGN" ? (
									<p className="mt-3 rounded-xl bg-white/60 px-3.5 py-3 text-[0.9rem] leading-relaxed text-navy">
										The design deadline has passed, so this design can&apos;t be submitted again.
									</p>
								) : remaining > 0 ? (
									<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
										<Button
											aria-describedby={hasCover ? undefined : `decision-cover-hint-${p.phase}`}
											disabled={!hasCover}
											onClick={() =>
												setOpenCheckpoint(warmup ? `wu-${projectId}-submit` : `w${weekFor(p.phase)}-submit`)
											}
											size="sm"
											variant="gold"
										>
											I&apos;ve made these changes, resubmit
										</Button>
										{!hasCover && (
											<span className="hand text-[0.84rem] text-gold-ink" id={`decision-cover-hint-${p.phase}`}>
												Add a cover image to your project before you can submit
											</span>
										)}
									</div>
								) : (
									<p className="mt-3 rounded-xl bg-white/60 px-3.5 py-3 text-[0.9rem] leading-relaxed text-navy">
										You&apos;ve used all {p.submissionLimit} submissions for this phase. It stays returned for now: if
										you think this decision is wrong, open a ticket in{" "}
										<a
											className="underline decoration-dashed underline-offset-4"
											href={HELP_CHANNEL_URL}
											rel="noopener noreferrer"
											target="_blank"
										>
											#half-life-help
										</a>
										.
									</p>
								)}
							</div>
						</div>
					</Panel>
				)
			})}

			{rejected.map(p => (
				<Panel className="bg-coral/10 px-5 py-5 sm:px-6" key={p.phase} radius={20} tone="coral">
					<div className="flex items-start gap-2.5">
						<IconWarning className="mt-0.5 shrink-0 text-[1.15rem] text-coral-deep" />
						<div className="min-w-0 flex-1">
							<p className="text-[1.05rem] leading-tight font-extrabold text-navy">
								{p.phase === "DESIGN" ? "Design" : "Build"} was rejected
							</p>
							<div className="mt-1.5">
								<PhaseHours phase={p} />
							</div>
							{p.comments ? (
								<p className="mt-1.5 text-[0.92rem] leading-relaxed whitespace-pre-line [overflow-wrap:anywhere] text-navy">
									{textWithImages(p.comments, "note")}
								</p>
							) : (
								<p className="hand mt-1.5 text-[0.9rem] leading-relaxed text-navy-soft">
									no reason was recorded with this decision.
								</p>
							)}
							<p className="mt-2 text-[0.88rem] leading-relaxed text-navy-soft">
								A rejected phase cannot be resubmitted. If you think this decision is wrong, open a ticket in{" "}
								<a
									className="underline decoration-dashed underline-offset-4"
									href={HELP_CHANNEL_URL}
									rel="noopener noreferrer"
									target="_blank"
								>
									#half-life-help
								</a>
								.
							</p>
						</div>
					</div>
				</Panel>
			))}
		</div>
	)
}
