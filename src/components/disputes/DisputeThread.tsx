"use client"
import Link from "next/link"
import { type ReactNode, useState } from "react"
import { Badge, type BadgeTone } from "@/app/components/ui"
import { useConfirm as useConsoleConfirm } from "@/app/components/ui/useConfirm"
import { Avatar } from "@/components/platform/Avatar"
import { textWithImages } from "@/components/platform/Markdown"
import { useConfirm as usePlatformConfirm } from "@/components/platform/modals/useConfirm"
import type { PhaseStatus, ReviewResult } from "@/lib/enums"
import { fmtDateTime } from "@/lib/projects"
import type { DisputeMessage, PhaseDispute } from "@/lib/queries/project-page"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { type SendResult, useAction } from "@/lib/use-action"

/**
 * A dispute and its thread: the maker's opening note, every reply, and – when the caller passes `reviews` – every review decision on the phase, interleaved in one chronological list in one style, each stamped with its date and time.
 *
 * The same component on the project page (the maker's view) and the review console (a reviewer's), because the thread is one conversation read from two sides – only the label on each message and the controls change. A reviewer gets the endings the phase still allows: closing with the decision left standing or sending the hand-in back for a fresh review while it still carries that decision, returning a rejection for changes when the work is fixable, and closing as superseded once it has moved on past it; a maker gets the reply box. Replies land even after the dispute is closed, but the endings only while it is open.
 *
 * It is shared rather than owned by one world, so each caller names the kit it is drawn in. The text, order and controls stay identical; only the surface's own classes change, which keeps the thread native to the project page's sketched panels and to the console's straight-edged ones instead of dropping platform cards and violet buttons into the console.
 */

const SKINS = {
	console: {
		actions: "hl-row",
		body: "whitespace-pre-wrap",
		error: "hl-callout hl-callout--danger",
		form: "hl-stack hl-stack--tight",
		input: "hl-textarea",
		item: "hl-dispute-item",
		label: "hl-label-text",
		list: "hl-dispute-list",
		meta: "hl-hint",
		outcome: "hl-hint",
		primary: "hl-btn hl-btn--primary",
		root: "hl-panel hl-stack hl-stack--tight",
		secondary: "hl-btn",
	},
	platform: {
		actions: "flex flex-wrap items-center gap-2",
		body: "whitespace-pre-wrap rounded-xl bg-white px-3.5 py-2.5 text-[0.9rem] leading-snug text-navy",
		error: "text-[0.82rem] font-semibold text-coral-deep",
		form: "grid gap-2",
		input:
			"block w-full rounded-xl border-2 border-field bg-white px-3.5 py-2.5 text-[0.9rem] text-navy outline-none placeholder:text-navy-faint transition-colors hover:border-navy-soft focus:border-violet",
		item: "grid gap-1",
		label: "label text-violet-deep",
		list: "grid gap-2.5",
		meta: "hand text-[0.78rem] text-navy-soft",
		outcome: "hand text-[0.84rem] text-navy-soft",
		primary:
			"label inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-xl border-2 border-violet-dark bg-violet-deep px-3.5 text-[0.76rem] whitespace-nowrap text-white transition-colors duration-150 hover:bg-violet-dark disabled:cursor-not-allowed disabled:opacity-70",
		root: "grid gap-3 rounded-xl border-2 border-line bg-cream/60 p-3.5",
		secondary:
			"label inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-xl border-2 border-violet bg-transparent px-3.5 text-[0.76rem] whitespace-nowrap text-navy transition-colors duration-150 hover:bg-violet-pale disabled:cursor-not-allowed disabled:opacity-70",
	},
} as const

/** One staff-only comment pinned to a timeline entry, as a reviewer surface renders it under that entry. */
export interface DisputeInternalComment {
	authorId: string
	authorImage?: string | null
	authorName: string
	body: string
	/** Epoch ms. */
	createdAt: number
	id: string
}

/** One review decision folded into the thread timeline at its own time, in the same card style as the messages around it. */
export interface DisputeReviewEntry {
	/** Epoch ms. */
	at: number
	body: string
	/** The decision this dispute questions, marked as such in the list. */
	disputed?: boolean
	id: string
	invalidated?: boolean
	result: ReviewResult
	/** The reviewing author's user id, so a reviewer surface can link the name to their profile. */
	reviewerId?: string | null
	reviewerImage?: string | null
	reviewerName?: string | null
}

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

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

interface ThreadMessagePart extends DisputeMessage {
	kind: "message"
}

interface ThreadReviewPart extends DisputeReviewEntry {
	kind: "review"
}

/** A hand-in folded into the thread timeline at its own time, so the gap where the maker resubmitted reads as an event, not a silence between reviews. */
export interface DisputeResubmissionEntry {
	/** Epoch ms. */
	at: number
	id: string
	/** "The maker resubmitted" for a later hand-in, "The maker handed in" for an earlier one. */
	label: string
}

interface ThreadResubmissionPart extends DisputeResubmissionEntry {
	kind: "resubmitted"
}

type ThreadPart = ThreadMessagePart | ThreadReviewPart | ThreadResubmissionPart

export function DisputeThread({
	dispute,
	projectId,
	viewer,
	surface = "platform",
	reviewerActions = false,
	canSendBack = false,
	phaseStatus,
	reviews,
	resubmissions,
	isAdmin = false,
	internalComments,
	viewerId,
}: Readonly<{
	dispute: PhaseDispute
	/** The project the dispute belongs to, for the maker's own reply. Required on the maker surface. */
	projectId?: string
	viewer: "maker" | "reviewer"
	/** Which world's kit draws the thread. The copy and controls are the same in both. */
	surface?: "platform" | "console"
	/**
	 * This surface acts as the reviewer: replies, closing with the decision left standing, and (with
	 * `canSendBack`) sending the hand-in back for a fresh review all go through the review RPC procedures,
	 * keyed by the dispute's own id.
	 */
	reviewerActions?: boolean
	/** Reviewers holding `OVERRIDE_DECISIONS` can send the hand-in back. Only meaningful with `reviewerActions`. */
	canSendBack?: boolean
	/**
	 * Where the phase stands now, which an open dispute can outlive. Anything other than `update_requested`/`rejected` means it has moved on past the disputed decision, so neither leaving it standing nor sending it back still applies and a reviewer is offered closing as superseded instead; the server rechecks either way.
	 */
	phaseStatus?: PhaseStatus
	/**
	 * The phase's review decisions, interleaved into the thread at their own times rather than shown beside it. A reviewer's name links to their profile on reviewer surfaces; the maker never sees a name to link.
	 */
	reviews?: DisputeReviewEntry[]
	/** The phase's other hand-ins, marked in the timeline at the moment the maker handed each in. */
	resubmissions?: DisputeResubmissionEntry[]
	/** Admins get a tiny admin-panel link beside each reviewer name, next to the public profile link. */
	isAdmin?: boolean
	/**
	 * Staff-only comments by entry (`KIND:id` keys), with the viewer's own id so their comments can offer removal. Passed only on reviewer surfaces: the maker never receives it, so nothing internal can render on the maker's page.
	 */
	internalComments?: { [_: string]: DisputeInternalComment[] }
	viewerId?: string | null
}>) {
	const skin = SKINS[surface]
	const { busy, error, refuse, run } = useAction()
	const [body, setBody] = useState("")
	// Expanded comment sections: every entry that already has comments starts open, and posting keeps its section open (only the form closes).
	const [commentOpen, setCommentOpen] = useState<ReadonlySet<string>>(
		() =>
			new Set(
				Object.entries(internalComments ?? {})
					.filter(([, list]) => list.length > 0)
					.map(([key]) => key),
			),
	)
	const [commentFormOpen, setCommentFormOpen] = useState<string | null>(null)
	const [commentDraft, setCommentDraft] = useState("")
	// Opening a section collapses any other open section that has no comments yet, so empty comment threads don't pile up open forms.
	const toggleComment = (key: string): void =>
		setCommentOpen(prev => {
			const next = new Set(prev)
			if (next.has(key)) next.delete(key)
			else {
				for (const openKey of next) if ((internalComments?.[openKey]?.length ?? 0) === 0) next.delete(openKey)
				next.add(key)
			}
			return next
		})
	const open = dispute.resolvedAt === null

	// A reviewer reading the thread sees who wrote each reviewer message; the maker never does, so the name is only ever read here. On a reviewer surface the name links to that person's profile (with a tiny admin-panel link beside it for admins), and faces show beside names – the maker's own face on their page, reviewers' only ever on reviewer surfaces.
	const personLabel = (id: string | null | undefined, name: string, image?: string | null): ReactNode => {
		const avatar =
			id && (viewer === "reviewer" || id === dispute.makerId) ? (
				<Avatar className="mr-1.5 h-5 w-5 text-[0.65rem]" image={image ?? null} name={name} shape="square" />
			) : null
		if (viewer !== "reviewer" || !id)
			return (
				<>
					{avatar}
					{name}
				</>
			)
		return (
			<>
				{avatar}
				<Link className="hl-quiet-link" href={`/u/${id}`}>
					{name}
				</Link>
				{isAdmin ? (
					<Link className="hl-admin-link hl-quiet-link" href={`/admin/users/${id}`}>
						admin
					</Link>
				) : null}
			</>
		)
	}

	const actorLabel = (part: ThreadPart): ReactNode => {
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
			return (
				<>
					{personLabel(part.reviewerId, name, part.reviewerImage)}{" "}
					{surface === "console" ? (
						<Badge tone={REVIEW_RESULT_TONE[part.result]}>{REVIEW_RESULT_TEXT[part.result]}</Badge>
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

	// Who closed the dispute, named (and linked) on reviewer surfaces: everyone else just reads that a reviewer did.
	const resolverLabel: ReactNode =
		viewer === "reviewer" && dispute.resolvedByName
			? personLabel(dispute.resolvedById, dispute.resolvedByName, dispute.resolvedByImage)
			: "a reviewer"

	type CommentTarget = {
		id: string
		kind: "DECISION" | "RESUBMISSION" | "DISPUTE_MESSAGE" | "DISPUTE_NOTE" | "DISPUTE_OUTCOME"
	}

	// The bubble at the left of an entry's meta row: a speech bubble with the comment count, expanding the comments below when clicked.
	function commentButton(target: CommentTarget): ReactNode {
		if (internalComments === undefined) return null
		const key = `${target.kind}:${target.id}`
		const expanded = commentOpen.has(key)
		const count = internalComments[key]?.length ?? 0
		return (
			<button
				aria-expanded={expanded}
				aria-label={`Internal comments (${count})`}
				className="hl-comment-bubble"
				onClick={() => {
					toggleComment(key)
					// Opening a section with no comments yet goes straight to the form; with comments, the form waits behind its Add link below them.
					if (!expanded && count === 0) setCommentFormOpen(key)
				}}
				title="Internal comments"
				type="button"
			>
				<svg
					aria-hidden="true"
					fill="none"
					height="12"
					stroke="currentColor"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="2"
					viewBox="0 0 24 24"
					width="12"
				>
					<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
				</svg>
				<span>{count}</span>
			</button>
		)
	}

	// Staff-only comments under one entry, expanded by its bubble, and the little form for adding one. Only rendered when the caller passed comments at all (reviewer surfaces), so the maker's page can never show them.
	function renderComments(target: CommentTarget): ReactNode {
		if (internalComments === undefined) return null
		const key = `${target.kind}:${target.id}`
		if (!commentOpen.has(key)) return null
		const comments = internalComments[key] ?? []
		return (
			<div className="hl-dispute-comments">
				{comments.map(comment => (
					<div key={comment.id}>
						<span className={`${skin.meta} flex flex-wrap items-center gap-2`} style={{ gap: "0.25rem" }}>
							{personLabel(comment.authorId, comment.authorName, comment.authorImage)} ·{" "}
							{fmtDateTime(comment.createdAt)}
							{comment.authorId === viewerId || isAdmin ? (
								<>
									{" · "}
									<button
										className="hl-quiet-link"
										disabled={busy !== null}
										onClick={() =>
											void run(`delcomment-${comment.id}`, () =>
												rpcResult(() => rpc.review.removeTimelineComment({ id: comment.id })),
											)
										}
										type="button"
									>
										remove
									</button>
								</>
							) : null}
						</span>
						<p className={skin.body}>{comment.body}</p>
					</div>
				))}
				{commentFormOpen === key ? (
					<div className={skin.form} style={{ gap: "0.35rem", marginTop: "-0.4rem" }}>
						<textarea
							aria-label="Internal comment"
							className={skin.input}
							maxLength={2000}
							onChange={e => setCommentDraft(e.target.value)}
							placeholder="Internal comment — reviewers only"
							rows={2}
							style={{ maxWidth: "28rem" }}
							value={commentDraft}
						/>
						<div className={skin.actions} style={{ gap: "0.35rem" }}>
							<button
								className={skin.primary}
								disabled={busy !== null || !commentDraft.trim()}
								onClick={() =>
									void run(
										`comment-${key}`,
										() =>
											rpcResult(() =>
												rpc.review.addTimelineComment({
													body: commentDraft.trim(),
													targetId: target.id,
													targetKind: target.kind,
												}),
											),
										() => {
											setCommentDraft("")
											setCommentFormOpen(null)
										},
									)
								}
								type="button"
							>
								{busy === `comment-${key}` ? "Posting…" : "Post comment"}
							</button>
							<button
								className={skin.secondary}
								disabled={busy !== null}
								onClick={() => {
									setCommentFormOpen(null)
									if (!comments.length) toggleComment(key)
								}}
								type="button"
							>
								Cancel
							</button>
						</div>
					</div>
				) : (
					<button
						className={`${skin.meta} underline`}
						onClick={() => {
							setCommentFormOpen(key)
							setCommentDraft("")
						}}
						style={{ alignSelf: "flex-start" }}
						type="button"
					>
						Add internal comment
					</button>
				)}
			</div>
		)
	}

	const canReply = reviewerActions || projectId !== undefined
	const movedOn = phaseStatus !== undefined && phaseStatus !== "update_requested" && phaseStatus !== "rejected"
	const supersededQuestion =
		phaseStatus === "approved"
			? "Close this dispute as superseded? The phase has since been approved, so there is no decision left to send back."
			: phaseStatus === "in_review"
				? "Close this dispute as superseded? The phase is in review again, so the fresh review will decide it."
				: "Close this dispute as superseded? The phase has moved on since the disputed decision, so there is nothing to send back."

	function reply() {
		if (!canReply) return
		if (!body.trim()) return refuse("Write a reply first.")
		void flushReply()
	}

	// Post whatever is drafted, if anything, and say whether it landed. The ending buttons flush through here first, so a reply typed beside them is posted rather than silently discarded with the closing form; a refused post keeps the draft in the box (the clear runs only on success) and stops the ending.
	async function flushReply(): Promise<boolean> {
		const trimmed = body.trim()
		if (!trimmed) return true
		let posted = false
		await run(
			"reply",
			() =>
				reviewerActions
					? rpcResult(() => rpc.review.replyToDispute({ body: trimmed, id: dispute.id }))
					: rpcResult(() => rpc.projects.replyToDispute({ body: trimmed, disputeId: dispute.id, id: projectId ?? "" })),
			() => {
				posted = true
				setBody("")
			},
		)
		return posted
	}

	// The thread is shared by both worlds, so both confirers are held: hooks cannot be called conditionally, and only the caller's surface's dialog is shown. The console's own is used there so a confirmation looks like every other admin dialog rather than a platform card.
	const consoleConfirm = useConsoleConfirm()
	const platformConfirm = usePlatformConfirm()
	const { confirm, dialog } = surface === "console" ? consoleConfirm : platformConfirm

	async function act(key: string, call: () => Promise<SendResult<unknown>>, question: string) {
		if ((await confirm({ message: question, title: "Are you sure?", tone: "danger" })) === null) return
		if (!(await flushReply())) return
		void run(key, call)
	}

	// Returning a rejection needs the reason in the same breath: it becomes the phase's review comment and the maker's notice, so the confirm asks for it and stays disabled until there is one.
	async function returnForChanges() {
		const reason = await confirm({
			confirmLabel: "Return for changes",
			input: { label: "What should the maker change?", placeholder: "Say what to fix, in a sentence or two" },
			message:
				"Return this phase for changes? The rejection is replaced by a return: the maker is told why and gets a week to fix the work and hand it in again.",
			title: "Return for changes?",
			tone: "danger",
		})
		if (reason === null) return
		if (!(await flushReply())) return
		void run("return", () => rpcResult(() => rpc.review.returnDisputeForChanges({ id: dispute.id, reason })))
	}

	// One chronological list: the maker's opening note, every reply, and every review decision the caller folded in, sorted by when each happened.
	const parts: ThreadPart[] = [
		{ at: dispute.at, body: dispute.note, fromReviewer: false, id: "note", kind: "message" as const },
		...dispute.messages.map(message => ({ ...message, kind: "message" as const })),
		...(reviews ?? []).map(review => ({ ...review, kind: "review" as const })),
		...(resubmissions ?? []).map(entry => ({ ...entry, kind: "resubmitted" as const })),
	].toSorted((a, b) => a.at - b.at)
	// The same week-plus silence rule, applied between the last entry and the closing line below it.
	const outcomeAt = dispute.resolvedAt ?? dispute.at
	const lastPartAt = parts.at(-1)?.at
	const outcomeGapDays =
		lastPartAt !== undefined && outcomeAt - lastPartAt >= WEEK_MS ? Math.floor((outcomeAt - lastPartAt) / DAY_MS) : null

	return (
		<div className={skin.root}>
			{dialog}
			<ol className={skin.list}>
				{parts.flatMap((part, index) => {
					const kind =
						part.kind === "review"
							? `decision-${part.result.toLowerCase()}`
							: part.kind === "resubmitted"
								? "resubmitted"
								: part.fromReviewer
									? "reviewer"
									: "maker"
					const target =
						part.kind === "review"
							? { id: part.id, kind: "DECISION" as const }
							: part.kind === "resubmitted"
								? { id: part.id, kind: "RESUBMISSION" as const }
								: part.id === "note"
									? { id: dispute.id, kind: "DISPUTE_NOTE" as const }
									: { id: part.id, kind: "DISPUTE_MESSAGE" as const }
					const item = (
						<li
							className={skin.item}
							data-dispute-message={surface === "console" ? kind : undefined}
							data-disputed={surface === "console" && part.kind === "review" && part.disputed ? true : undefined}
							data-invalidated={surface === "console" && part.kind === "review" && part.invalidated ? true : undefined}
							key={part.id}
						>
							<span className={`${skin.meta} flex items-center justify-between gap-4`}>
								<span className="flex flex-wrap items-center">
									{actorLabel(part)}
									{part.kind === "review" && part.disputed ? " (the disputed review)" : null}
									{part.kind === "review" && part.invalidated ? " (invalidated)" : null}
								</span>
								<span className="shrink-0 whitespace-nowrap">{fmtDateTime(part.at)}</span>
							</span>
							{part.kind === "resubmitted" ? null : part.kind === "review" && !part.body.trim() ? (
								<p className={skin.meta}>No written feedback was recorded for this review.</p>
							) : part.kind === "review" ? (
								<p className={skin.body}>{textWithImages(part.body, part.id)}</p>
							) : (
								<p className={skin.body}>{part.body}</p>
							)}
							<div className="flex justify-end">{commentButton(target)}</div>
							{renderComments(target)}
						</li>
					)
					// A silence of over a week gets a rule through the list saying how long it was, so the resubmission after it reads as after a gap, not as the next breath.
					const prev = parts[index - 1]
					if (!prev || part.at - prev.at < WEEK_MS) return [item]
					const days = Math.floor((part.at - prev.at) / DAY_MS)
					return [
						<li aria-hidden="true" className="flex items-center gap-3" key={`gap-${part.id}`}>
							<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
							<span className={skin.meta}>{days} days later</span>
							<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
						</li>,
						item,
					]
				})}
			</ol>

			{/* The closing line is styled as a resubmission marker is – quiet tint, words left, time floated right – so the end of the dispute reads as one more event in the same list. */}
			{open ? null : (
				<>
					{outcomeGapDays !== null ? (
						<div aria-hidden="true" className="flex items-center gap-3">
							<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
							<span className={skin.meta}>{outcomeGapDays} days later</span>
							<span className="h-px flex-1" style={{ background: "var(--color-line)" }} />
						</div>
					) : null}
					<div className={skin.item} data-dispute-message={surface === "console" ? "outcome" : undefined}>
						<span className={`${skin.meta} flex items-center justify-between gap-4`}>
							<span className="flex flex-wrap items-center">
								{dispute.outcome === "upheld" ? (
									<>
										{resolverLabel}
										<span style={{ marginInlineStart: "0.35rem" }}>sent this back for a fresh review</span>
									</>
								) : dispute.outcome === "returned" ? (
									<>
										{resolverLabel}
										<span style={{ marginInlineStart: "0.35rem" }}>
											returned this phase for changes, so the rejection no longer stands
										</span>
									</>
								) : dispute.outcome === "superseded" ? (
									<>
										{resolverLabel}
										<span style={{ marginInlineStart: "0.35rem" }}>
											closed this as superseded, as the phase has since moved on
										</span>
									</>
								) : (
									<>
										{resolverLabel}
										<span style={{ marginInlineStart: "0.35rem" }}>looked again and the decision stands</span>
									</>
								)}
							</span>
							<span className="shrink-0 whitespace-nowrap">{fmtDateTime(dispute.resolvedAt ?? dispute.at)}</span>
						</span>
						<div className="flex justify-end">{commentButton({ id: dispute.id, kind: "DISPUTE_OUTCOME" })}</div>
						{renderComments({ id: dispute.id, kind: "DISPUTE_OUTCOME" })}
					</div>
				</>
			)}
			{canReply ? (
				<div className={skin.form}>
					<label className={skin.label} htmlFor={`dispute-reply-${dispute.id}`}>
						{viewer === "reviewer" ? "Reply to the maker" : "Add to this dispute"}
					</label>
					<textarea
						className={skin.input}
						id={`dispute-reply-${dispute.id}`}
						maxLength={2000}
						onChange={e => setBody(e.target.value)}
						placeholder={
							viewer === "reviewer" ? "What did the review get wrong, or why does it stand?" : "Answer the reviewer…"
						}
						rows={3}
						value={body}
					/>
					{error ? (
						<p aria-live="polite" className={skin.error} role="alert">
							{error}
						</p>
					) : null}
					<div className={skin.actions}>
						<button className={skin.primary} disabled={busy !== null} onClick={reply} type="button">
							{busy === "reply" ? "Sending…" : "Reply"}
						</button>
						{open && reviewerActions && movedOn ? (
							<button
								className={skin.secondary}
								disabled={busy !== null}
								onClick={() =>
									void act(
										"superseded",
										() => rpcResult(() => rpc.review.closeDispute({ id: dispute.id, outcome: "superseded" })),
										supersededQuestion,
									)
								}
								type="button"
							>
								{busy === "superseded" ? "Closing…" : "Close as superseded"}
							</button>
						) : open && reviewerActions ? (
							<button
								className={skin.secondary}
								disabled={busy !== null}
								onClick={() =>
									void act(
										"close",
										() => rpcResult(() => rpc.review.closeDispute({ id: dispute.id })),
										"Close this dispute with the decision left standing?",
									)
								}
								type="button"
							>
								{busy === "close" ? "Closing…" : "Decision stands"}
							</button>
						) : null}
						{open && reviewerActions && canSendBack && phaseStatus === "rejected" ? (
							<button
								className={skin.primary}
								disabled={busy !== null}
								onClick={() => void returnForChanges()}
								type="button"
							>
								{busy === "return" ? "Returning…" : "Return for changes"}
							</button>
						) : null}
						{open && reviewerActions && canSendBack && !movedOn ? (
							<button
								className={skin.primary}
								disabled={busy !== null}
								onClick={() =>
									void act(
										"sendBack",
										() => rpcResult(() => rpc.review.sendDisputeBack({ id: dispute.id })),
										"Send this submission back for a fresh review? The current decision is undone and the ship returns to review.",
									)
								}
								type="button"
							>
								{busy === "sendBack" ? "Sending back…" : "Send back for review"}
							</button>
						) : null}
					</div>
				</div>
			) : null}
			{open && !canReply ? <p className={skin.outcome}>Still open, waiting on a reviewer.</p> : null}
		</div>
	)
}
