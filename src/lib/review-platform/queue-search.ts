import "server-only"
import { type ModelAccessor, or } from "@prisma/orm-postgres/orm-client"
import type { Contract } from "@/app/generated/prisma8/contract.d"
import { queueSearchFrom } from "@/lib/review-platform/queue-filters"
import type { ReviewViewer } from "@/lib/review-platform/types"
import { containsPattern } from "@/lib/text"

type SubmissionRef = ModelAccessor<Contract, "PhaseSubmission", "public">

/**
 * The queue's search box as a condition on a submission: its id or its project's, the project's title or repo, or the maker's id, names or Slack name. The maker's email and Slack id are contact details, so only a viewer who sees emails matches on them.
 */
export function searchCondition(submission: SubmissionRef, q: string, viewer: ReviewViewer) {
	const search = queueSearchFrom(q)
	if (!search) return null
	const { id, text } = search
	const pattern = text === null ? null : containsPattern(text)
	return or(
		...(id === null ? [] : [submission.id.eq(id)]),
		submission.themeProject.some(project =>
			or(
				...(id === null ? [] : [project.id.eq(id)]),
				...(pattern === null ? [] : [project.title.ilike(pattern), project.githubRepo.ilike(pattern)]),
				project.user.some(user =>
					or(
						...(id === null ? [] : [user.id.eq(id)]),
						...(pattern === null
							? []
							: [
									user.name.ilike(pattern),
									user.displayName.ilike(pattern),
									user.slackDisplayName.ilike(pattern),
									...(viewer.seesEmail ? [user.email.ilike(pattern), user.slackId.ilike(pattern)] : []),
								]),
					),
				),
			),
		),
	)
}
