import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import { UnifiedCheck } from "@/components/review/UnifiedCheck"
import { T2_VIEWER, t2ReviewDetail, UnifiedHours } from "@/components/review/UnifiedHours"
import { UnifiedReview } from "@/components/review/UnifiedReview"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import { t2Checks } from "@/lib/review-checks/store"
import { getUnifiedReview, type UnifiedQueueFilters } from "@/lib/review-platform/unified"

export const metadata: Metadata = { title: "T2 review" }

interface Props {
	params: Promise<{ id: string }>
	searchParams: Promise<{ kind?: string; q?: string; reviewer?: string }>
}

export default async function UnifiedReviewPage({ params, searchParams }: Props) {
	const { user } = await requirePermissionPage(Permission.REVIEW_UNIFIED)
	// The dashboard's filters ride along, so the queue this page walks is the one the admin narrowed to.
	const query = await searchParams
	const filters: UnifiedQueueFilters = {
		kind: query.kind === "design" || query.kind === "build" ? query.kind : "",
		q: query.q?.trim() ?? "",
		reviewer: query.reviewer ?? "",
	}
	const { id } = await params
	const [detail, checks] = await Promise.all([getUnifiedReview(id, user.id, filters), t2Checks(id)])
	if (!detail) notFound()
	const carried = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString()
	const fieldValue = (key: string): string => detail.fields.find(field => field.key === key)?.value ?? ""
	return (
		<UnifiedReview
			check={
				<Suspense fallback={<p className="field__hint">Checking Unified for this project…</p>}>
					<UnifiedCheck
						codeUrl={fieldValue("codeUrl")}
						email={fieldValue("email")}
						kind={detail.kind}
						playableUrl={fieldValue("playableUrl")}
					/>
				</Suspense>
			}
			checks={checks}
			detail={detail}
			hours={
				<Suspense fallback={<p className="field__hint">Reading the hours…</p>}>
					<UnifiedHours submissionId={detail.submissionId} />
				</Suspense>
			}
			query={carried ? `?${carried}` : ""}
			// Not awaited: the Journal tab reads it when opened, so the form does not wait on the hours.
			review={t2ReviewDetail(detail.submissionId)}
			reviewViewer={T2_VIEWER}
		/>
	)
}
