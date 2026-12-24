interface Person {
	slackId: string | null
}

interface Decision {
	reviewer: Person | null
	reviewerEmail: string | null
}

/**
 * Blank the contact details of everyone a submission names besides its maker, whom `getSubmissionDetail` handles: the people in the dispute's thread, who include the maker, and whoever reviewed the project.
 *
 * For a detail that is about to be serialised. The review pages need the Slack ids first, to draw pictures from, and never send them on.
 */
export function hidePeopleContact(detail: {
	priorReviews: Decision[]
	submission: { dispute: { messages: { author: Person | null }[] } | null; reviews: Decision[] }
}): void {
	const { dispute, reviews } = detail.submission
	for (const { author } of dispute?.messages ?? []) if (author) author.slackId = null
	for (const review of [...reviews, ...detail.priorReviews]) {
		review.reviewerEmail = null
		if (review.reviewer) review.reviewer.slackId = null
	}
}
