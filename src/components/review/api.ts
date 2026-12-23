"use client"
import type { CheckVerdict } from "@/lib/review-checks/results"
import type { UnifiedNoteKind } from "@/lib/review-platform/types"
import { rpc, rpcErrorCode, rpcErrorMessage, rpcKeepalive } from "@/lib/rpc/client"

/**
 * The review platform's writes, as typed RPC procedures.
 *
 * Nothing new on the server decides anything: a claim, an hours change, a decision or a reversal is the same guarded procedure the console's rules already enforced over REST, so every rule holds here too. This file turns their coded refusals into the thrown `ReviewApiError` messages the UI shows – callers branch on `message`, and the offline runtime (which throws the same class locally) is untouched.
 *
 * The two remaining REST reads at the bottom (`request`) are the submission-detail GET the offline sync polls for conflicts and the experience check; they migrate separately, if at all.
 */

export class ReviewApiError extends Error {
	readonly code: string

	constructor(code: string, message: string) {
		super(message)
		this.name = "ReviewApiError"
		this.code = code
	}
}

interface ErrorBody {
	error?: { code?: string; details?: unknown; message?: string }
}

/** The first field-level message out of a zod tree, so "Invalid request" can say which field. */
function firstDetail(details: unknown): string | null {
	if (!details || typeof details !== "object") return null
	const tree = details as { errors?: unknown; properties?: { [_: string]: unknown } }
	if (Array.isArray(tree.errors) && typeof tree.errors[0] === "string") return tree.errors[0]
	for (const [field, child] of Object.entries(tree.properties ?? {})) {
		const inner = firstDetail(child)
		if (inner) return `${field}: ${inner}`
	}
	return null
}

export async function request<T = unknown>(
	url: string,
	init: { body?: unknown; keepalive?: boolean; method?: "GET" | "POST" | "DELETE" | "PATCH" } = {},
): Promise<T> {
	let response: Response
	try {
		response = await fetch(url, {
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
			credentials: "same-origin",
			headers: {
				Accept: "application/json",
				...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
			},
			keepalive: init.keepalive,
			method: init.method ?? "POST",
		})
	} catch {
		throw new ReviewApiError("NETWORK", "Couldn't reach Half Life, check your connection")
	}
	let parsed: unknown = {}
	try {
		parsed = await response.json()
	} catch {
		// A body that is not JSON reads as no body: the status alone says what happened.
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the two REST reads left on this helper (submission detail for offline sync, the experience check); their shapes are each caller's own schema's job
	const data = parsed as ErrorBody & T
	if (!response.ok) {
		const detail = firstDetail(data.error?.details)
		const message = data.error?.message ?? `Request failed (${response.status})`
		throw new ReviewApiError(data.error?.code ?? String(response.status), detail ? `${message} – ${detail}` : message)
	}
	return data
}

/** A coded refusal becomes the thrown message callers show; a call with no code never reached the server. */
async function rpcCall<T>(call: Promise<T>): Promise<T> {
	try {
		return await call
	} catch (err) {
		const code = rpcErrorCode(err)
		throw new ReviewApiError(
			code ?? "NETWORK",
			code ? rpcErrorMessage(err, "Request failed") : "Couldn't reach Half Life, check your connection",
		)
	}
}

export const claim = (submissionId: string): Promise<{ expiresAt: string }> =>
	rpcCall(rpc.review.claim({ id: submissionId }))

export const release = (submissionId: string, keepalive = false) =>
	rpcCall((keepalive ? rpcKeepalive : rpc).review.releaseClaim({ id: submissionId }))

/** Hand a claim back without caring whether it lands: leaving the screen or skipping must not stall on it, and the claim expires on its own anyway. */
export async function releaseQuietly(submissionId: string, keepalive = false): Promise<void> {
	try {
		await release(submissionId, keepalive)
	} catch {
		// See above: a lost release only means the claim times out.
	}
}

export const saveSessionHours = (entry: { comments: string; hoursApproved: number; id: string }, keepalive = false) =>
	rpcCall(
		(keepalive ? rpcKeepalive : rpc).review.saveSessionHours({
			decisions: [{ comments: entry.comments, hoursApproved: entry.hoursApproved, id: entry.id, kind: "session" }],
		}),
	)

/** A linked Hackatime project's counted hours, through the same route as an entry's. */
export const saveHackatimeHours = (link: { hoursApproved: number; id: string }, keepalive = false) =>
	rpcCall(
		(keepalive ? rpcKeepalive : rpc).review.saveSessionHours({
			decisions: [{ hoursApproved: link.hoursApproved, id: link.id, kind: "hackatime" }],
		}),
	)

/** `takeBack` replaces the reviewer's own standing decision with this one, in the same request; `replaced` says the reviewer took their decision on this hand-in back first (see `takeBack`), so the maker is told what this replaces. */
export type DecisionBody = (
	| {
			/** A whole-project deflation's account, with `projectHours`. */
			deflationReason?: string
			feedback: string
			grantUsdOverride?: number
			hoursOverride?: number
			/** The approval's justification without its sign-off, which the server appends (see lib/review-platform/justification). */
			justification?: string
			/** A whole-project deflation's time, which is also the approval's hours override. */
			projectHours?: number
			reason?: string
			result: "APPROVED"
			technicalFeatures?: string
			tier?: number
	  }
	| { deflationReason?: string; feedback: string; projectHours?: number; reason?: string; result: "RETURNED" }
	| { feedback: string; reason: string; result: "REJECTED" }
) & { replaced?: true; takeBack?: true }

export const decide = (submissionId: string, body: DecisionBody) =>
	rpcCall(rpc.review.decide({ ...body, id: submissionId }))

/** Take back your own decision that moved nothing the maker holds (a held approval, a return or a rejection): the ship goes back into review, claimed by you. */
export const takeBack = (submissionId: string) => rpcCall(rpc.review.takeBack({ id: submissionId }))

/** Re-deflate a standing decision's entries or whole-project time, or switch between the two (`project` null goes back to the entries); an approval is re-paid at the new total. */
export const adjustHours = (
	submissionId: string,
	entries: { comments: string; hoursApproved: number; id: string }[],
	project?: { hours: number; note: string } | null,
	hackatime: { hoursApproved: number; id: string }[] = [],
): Promise<{ approvedHours: number | null; unrecovered: number }> =>
	rpcCall(rpc.review.adjustHours({ entries, hackatime, id: submissionId, project }))

export const overrideDecision = (
	projectId: string,
	body: { action: "unapprove" | "reopen"; phase: "DESIGN" | "BUILD"; reason: string },
) => rpcCall(rpc.review.overrideDecision({ ...body, id: projectId }))

export const replyToDispute = (disputeId: string, body: string) =>
	rpcCall(rpc.review.replyToDispute({ body, id: disputeId }))

export const closeDispute = (disputeId: string, outcome?: "stood" | "superseded") =>
	rpcCall(rpc.review.closeDispute({ id: disputeId, outcome }))

export const sendDisputeBack = (disputeId: string) => rpcCall(rpc.review.sendDisputeBack({ id: disputeId }))

export const returnDisputeForChanges = (disputeId: string, reason: string) =>
	rpcCall(rpc.review.returnDisputeForChanges({ id: disputeId, reason }))

export const addTimelineComment = (
	targetKind: "DECISION" | "RESUBMISSION" | "DISPUTE_MESSAGE" | "DISPUTE_NOTE" | "DISPUTE_OUTCOME",
	targetId: string,
	body: string,
) => rpcCall(rpc.review.addTimelineComment({ body, targetId, targetKind }))

export const removeTimelineComment = (id: string) => rpcCall(rpc.review.removeTimelineComment({ id }))

/** T2: save an approval's unified fields to its Airtable row, or approve it, which also sends it to the unified database. */
export const saveUnified = (
	reviewId: string,
	body: { approve: boolean; fields: { [_: string]: string }; screenshots: string[] },
): Promise<{ sent: boolean }> => rpcCall(rpc.review.saveUnified({ ...body, id: reviewId }))

/** T2: a note on an approval waiting to be sent on, for admins only. */
export const addUnifiedNote = (body: {
	body: string
	kind: UnifiedNoteKind
	reviewId: string
}): Promise<{ id: string }> => rpcCall(rpc.review.addUnifiedNote(body))

/** T2: mark a note done, or open it again. */
export const resolveUnifiedNote = (id: string, resolved: boolean) =>
	rpcCall(rpc.review.resolveUnifiedNote({ id, resolved }))

/** T2: delete a note you wrote. */
export const deleteUnifiedNote = (id: string) => rpcCall(rpc.review.deleteUnifiedNote({ id }))

/** T2: replace the reviewer's deflation with Claude's draft, keeping theirs to restore. */
export const applyAiDeflation = (reviewId: string) => rpcCall(rpc.review.applyAiDeflation({ id: reviewId }))

/** T2: put back the reviewer's deflation. */
export const restoreDeflation = (reviewId: string) => rpcCall(rpc.review.restoreDeflation({ id: reviewId }))

/** T2: mark one of Claude's drafts good or bad (null clears the mark). */
export const markReviewCheck = (reviewId: string, kind: "deflation" | "features", verdict: CheckVerdict | null) =>
	rpcCall(rpc.review.markReviewCheck({ id: reviewId, kind, verdict }))

/** T2: have a draft that failed done again on the job's next run. */
export const redoReviewCheck = (reviewId: string, kind: "deflation" | "features") =>
	rpcCall(rpc.review.redoReviewCheck({ id: reviewId, kind }))

/** A note for other reviewers, or a flag on the project, written from this ship (see "Flags & notes"). Online only: it is not part of what a decision needs, so the offline outbox does not carry it. */
export const addReviewNote = (body: { body: string; flag: boolean; submissionId: string }): Promise<{ id: string }> =>
	rpcCall(rpc.review.addNote(body))

/** Removes a note, or clears a flag. */
export const removeReviewNote = (id: string) => rpcCall(rpc.review.removeNote({ id }))

export type RobertActionBody =
	{ action: "send" } | { action: "outcome"; reason?: string; status: "approved" | "rejected" }

/** Send a project to Robert, or record our outcome in it once its fraud review has passed. */
export const robertAction = (submissionId: string, body: RobertActionBody) =>
	rpcCall(rpc.review.robertAction({ ...body, id: submissionId }))

export type SporkActionBody = { action: "run" } | { action: "verdict"; verdict: "real" | "false_flag" | null }

/** Screen a repo with Spork again, or mark its flag real or false (null clears the mark). */
export const sporkAction = (submissionId: string, body: SporkActionBody) =>
	rpcCall(rpc.review.sporkAction({ ...body, id: submissionId }))
