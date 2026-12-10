import type { ReactNode } from "react"
import { Badge, type BadgeTone } from "@/app/components/ui"
import { DisputePersonLabel } from "@/components/disputes/DisputePersonLabel"
import type { ThreadPart } from "@/components/disputes/DisputeThread"
import type { ReviewResult } from "@/lib/enums"
import type { PhaseDispute } from "@/lib/queries/project-page"

const REVIEW_RESULT_TEXT: { [_ in ReviewResult]: string } = {
	APPROVED: "approved",
	REJECTED: "rejected",
	RETURNED: "returned for changes",
}

const REVIEW_RESULT_TONE: { [_ in ReviewResult]: BadgeTone } = {
	APPROVED: "success",
	REJECTED: "danger",
	RETURNED: "warning",
}

/**
 * Who an entry in the thread is from, and what they did: the reviewer who decided, the maker handing in, or who closed the dispute.
 *
 * A reviewer reading the thread sees who wrote each reviewer message; the maker never does, so the name is only ever read here. On a reviewer surface the name links to that person's profile (with a tiny admin-panel link beside it for admins), and faces show beside names – the maker's own face on their page, reviewers' only ever on reviewer surfaces.
 */
export function DisputeActorLabel({
	dispute,
	isAdmin = false,
	part,
	resolverLabel,
	surface,
	viewer,
}: {
	dispute: PhaseDispute
	/** Admins get a tiny admin-panel link beside each reviewer name, next to the public profile link. */
	isAdmin?: boolean
	part: ThreadPart
	/** Who closed the dispute, already named (and linked) where the viewer may see it. Only read for the outcome entry. */
	resolverLabel: ReactNode
	surface: "platform" | "console"
	viewer: "maker" | "reviewer"
}): ReactNode {
	const personLabel = (id: string | null | undefined, name: string, image?: string | null): ReactNode => (
		<DisputePersonLabel
			adminLinkClassName="hl-admin-link hl-quiet-link"
			id={id}
			image={image}
			isAdmin={isAdmin}
			linkName={viewer === "reviewer"}
			name={name}
			nameClassName="hl-quiet-link"
			showAvatar={viewer === "reviewer" || id === dispute.makerId}
		/>
	)
	if (part.kind === "outcome")
		return (
			<>
				{resolverLabel}
				<span style={{ marginInlineStart: "0.35rem" }}>
					{dispute.outcome === "upheld"
						? "sent this back for a fresh review"
						: dispute.outcome === "returned"
							? "returned this phase for changes, so the rejection no longer stands"
							: dispute.outcome === "superseded"
								? "closed this as superseded, as the phase has since moved on"
								: "looked again and the decision stands"}
				</span>
			</>
		)
	if (part.kind === "resubmitted") {
		const name = viewer === "reviewer" ? (dispute.makerName ?? "The maker") : "You"
		return (
			<>
				{personLabel(dispute.makerId, name, dispute.makerImage)}
				<span style={{ marginInlineStart: "0.35rem" }}>{part.label}</span>
			</>
		)
	}
	if (part.kind === "review") {
		const name = viewer === "reviewer" ? (part.reviewerName ?? "A reviewer") : "A reviewer"
		// An approval names its stage in the pill text, on the console surface where the pill shows: the entry background is already taken by the striped overturned styling, so colour alone cannot carry T1 against T2.
		const resultText =
			part.result === "APPROVED" && part.approvalStage
				? `approved · ${part.approvalStage}`
				: REVIEW_RESULT_TEXT[part.result]
		return (
			<>
				{personLabel(part.reviewerId, name, part.reviewerImage)}{" "}
				{surface === "console" ? (
					<Badge tone={REVIEW_RESULT_TONE[part.result]}>{resultText}</Badge>
				) : (
					REVIEW_RESULT_TEXT[part.result]
				)}
			</>
		)
	}
	if (part.fromReviewer) {
		if (viewer !== "reviewer") return "A reviewer"
		return personLabel(part.reviewerId, part.reviewerName ?? "A reviewer", part.reviewerImage)
	}
	const makerName = viewer === "reviewer" ? (dispute.makerName ?? "The maker") : "You"
	return personLabel(dispute.makerId, makerName, dispute.makerImage)
}
