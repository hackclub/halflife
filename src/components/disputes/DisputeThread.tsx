"use client"
import { useState } from "react"
import { useConfirm as useConsoleConfirm } from "@/app/components/ui/useConfirm"
import { useConfirm as usePlatformConfirm } from "@/components/platform/modals/useConfirm"
import type { PhaseStatus } from "@/lib/enums"
import { fmtDate } from "@/lib/projects"
import type { PhaseDispute } from "@/lib/queries/project-page"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { type SendResult, useAction } from "@/lib/use-action"

/**
 * A dispute and its thread: the maker's opening note, then every reply.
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

export function DisputeThread({
	dispute,
	projectId,
	viewer,
	surface = "platform",
	reviewerActions = false,
	canSendBack = false,
	phaseStatus,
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
}>) {
	const skin = SKINS[surface]
	const { busy, error, refuse, run } = useAction()
	const [body, setBody] = useState("")
	const open = dispute.resolvedAt === null

	// A reviewer reading the thread sees who wrote each reviewer message; the maker never does, so the name is only ever read here.
	const who = (part: { fromReviewer: boolean; reviewerName?: string | null }): string => {
		if (part.fromReviewer && viewer === "reviewer") {
			if (surface === "console" && part.reviewerName) return `Reviewer: ${part.reviewerName}`
			return part.reviewerName ?? "A reviewer"
		}
		return part.fromReviewer === (viewer === "reviewer") ? "You" : part.fromReviewer ? "A reviewer" : "The maker"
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

	const parts = [{ at: dispute.at, body: dispute.note, fromReviewer: false, id: "note" }, ...dispute.messages]

	return (
		<div className={skin.root}>
			{dialog}
			<ol className={skin.list}>
				{parts.map(part => (
					<li
						className={skin.item}
						data-dispute-message={surface === "console" ? (part.fromReviewer ? "reviewer" : "maker") : undefined}
						key={part.id}
					>
						<span className={skin.meta}>
							{who(part)} · {fmtDate(part.at)}
						</span>
						<p className={skin.body}>{part.body}</p>
					</li>
				))}
			</ol>

			{open ? null : (
				<p className={skin.outcome}>
					{dispute.outcome === "upheld"
						? `a reviewer sent this back for a fresh review on ${fmtDate(dispute.resolvedAt ?? dispute.at)}.`
						: dispute.outcome === "returned"
							? `a reviewer returned this phase for changes on ${fmtDate(dispute.resolvedAt ?? dispute.at)}, so the rejection no longer stands.`
							: dispute.outcome === "superseded"
								? `a reviewer closed this as superseded on ${fmtDate(dispute.resolvedAt ?? dispute.at)}, as the phase has since moved on.`
								: `a reviewer looked again and the decision stands, closed ${fmtDate(dispute.resolvedAt ?? dispute.at)}.`}
				</p>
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
