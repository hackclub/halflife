import type { ReactNode } from "react"
import type { DisputeSkin, ThreadPart } from "@/components/disputes/DisputeThread"
import { textWithImages } from "@/components/platform/Markdown"
import { fmtDateTime } from "@/lib/projects"

/**
 * One entry in the thread timeline: who it is from, when, what it says, and its internal comments below.
 *
 * The actor label and the comments arrive ready-made from the thread, which owns their state; this piece only lays the entry out and, on the console surface, stamps the data attributes its stylesheet and tests read.
 */
export function DisputeTimelineItem({
	actorLabel,
	comments,
	part,
	skin,
	surface,
}: {
	actorLabel: ReactNode
	comments: ReactNode
	part: ThreadPart
	skin: DisputeSkin
	surface: "platform" | "console"
}): ReactNode {
	const kind =
		part.kind === "outcome"
			? "outcome"
			: part.kind === "review"
				? `decision-${part.result.toLowerCase()}`
				: part.kind === "resubmitted"
					? "resubmitted"
					: part.fromReviewer
						? "reviewer"
						: "maker"
	return (
		<li
			className={skin.item}
			data-dispute-message={surface === "console" ? kind : undefined}
			data-disputed={surface === "console" && part.kind === "review" && part.disputed ? true : undefined}
			data-invalidated={surface === "console" && part.kind === "review" && part.invalidated ? true : undefined}
		>
			<span className={`${skin.meta} flex items-center justify-between gap-4`}>
				<span className="flex flex-wrap items-center">
					{actorLabel}
					{part.kind === "review" && (part.disputed || part.invalidated)
						? ` (${[part.disputed ? "the disputed review" : null, part.invalidated ? "invalidated" : null].filter(Boolean).join(", ")})`
						: null}
				</span>
				<span className="shrink-0 whitespace-nowrap">{fmtDateTime(part.at)}</span>
			</span>
			{part.kind === "resubmitted" || part.kind === "outcome" ? null : part.kind === "review" && !part.body.trim() ? (
				<p className={skin.meta}>No written feedback was recorded for this review.</p>
			) : part.kind === "review" ? (
				<p className={skin.body}>{textWithImages(part.body, part.id)}</p>
			) : (
				<p className={skin.body}>{part.body}</p>
			)}
			{comments}
		</li>
	)
}
