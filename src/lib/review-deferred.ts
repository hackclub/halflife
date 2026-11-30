import "server-only"
import { AuditAction, logAudit } from "@/lib/audit"
import { Phase, PhaseStatus } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import type { JsonObject } from "@/lib/json"
import { statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import type { FinalizeInput } from "@/lib/review-finalize"
import type { PublishedDecision } from "@/lib/review-publish"

/** Whether a build approval was refused only because its design is not approved yet. */
export function isDesignNotApproved(err: unknown): boolean {
	return err instanceof HttpError && err.code === "DESIGN_NOT_APPROVED"
}

/**
 * Keep a build approval the reviewer made before its design was approved, to be applied once the design is.
 *
 * Only the state checks a decision makes now are repeated here; the rest is checked when it is applied. Replaces an earlier kept decision for the same hand-in.
 */
export async function deferBuildApproval(input: FinalizeInput, published: PublishedDecision): Promise<void> {
	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: input.submissionId })
		.include("themeProject", proj => proj.include("user", user => user.select("id")))
		.first()
	const project = submission?.themeProject
	if (!submission || !project?.user) throw new HttpError("NOT_FOUND", "Submission not found")
	if (submission.phase !== Phase.BUILD)
		throw new HttpError("VALIDATION_FAILED", "Only a build approval can wait for its design")
	if (project.userId === input.reviewerId) throw new HttpError("FORBIDDEN", "You cannot review your own submission")
	if (submission.resolvedAt) throw new HttpError("ALREADY_RESOLVED", "This submission has already been decided")
	if (statusFor(project, Phase.BUILD) !== PhaseStatus.in_review)
		throw new HttpError("PHASE_LOCKED", "This phase is not awaiting a review")

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every field is plain JSON (strings, numbers, booleans, null), and the reader checks the shape again
	const decision = structuredClone({ input, published }) as unknown as JsonObject
	await db.transaction(async tx => {
		await tx.orm.public.DeferredBuildApproval.where({ submissionId: input.submissionId }).deleteAndCount()
		await tx.orm.public.DeferredBuildApproval.create({
			decision,
			submissionId: input.submissionId,
		})
	})
	await logAudit({
		action: AuditAction.REVIEW_APPROVE,
		actorEmail: input.reviewerEmail,
		actorId: input.reviewerId,
		metadata: { deferred: true, phase: Phase.BUILD },
		targetId: project.id,
		targetType: "ThemeProject",
	})
}
