import { redirect } from "next/navigation"

interface Props {
	params: Promise<{ id: string }>
}

/**
 * The old dispute thread's address. Messages sent before the disputes queue carry this link, so it forwards to the queue's page for the same dispute, where the thread is answered.
 */
export default async function LegacyReviewDisputePage({ params }: Props) {
	const { id } = await params
	redirect(`/review/disputes/${id}`)
}
