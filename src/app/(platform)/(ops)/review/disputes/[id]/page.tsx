import { redirect } from "next/navigation"

interface Props {
	params: Promise<{ id: string }>
}

/** A dispute thread's old address in the review console, carried by Slack notifications sent before the queue moved back. */
export default async function LegacyReviewDisputeThreadPage({ params }: Props) {
	const { id } = await params
	redirect(`/admin/disputes/${id}`)
}
