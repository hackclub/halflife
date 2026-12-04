import type { Metadata } from "next"
import { UnifiedQueueView } from "@/components/review/UnifiedQueueView"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import type { UnifiedFilters } from "@/lib/review-platform/types"
import { listUnified } from "@/lib/review-platform/unified"

export const metadata: Metadata = { title: "T2 review" }

interface Props {
	searchParams: Promise<{ kind?: string; q?: string; reviewer?: string; sender?: string; status?: string }>
}

/** T2's dashboard: the website approvals waiting for this admin, oldest first, or the latest sent, with filters for kind, reviewer and who sent them. */
export default async function UnifiedQueuePage({ searchParams }: Props) {
	const { user } = await requirePermissionPage(Permission.REVIEW_UNIFIED)
	const params = await searchParams
	const status = params.status === "sent" ? "sent" : "waiting"
	const filters: UnifiedFilters = {
		kind: params.kind === "design" || params.kind === "build" ? params.kind : "",
		q: params.q?.trim() ?? "",
		reviewer: params.reviewer ?? "",
		sender: status === "sent" ? (params.sender ?? "") : "",
		status,
	}
	return <UnifiedQueueView filters={filters} list={await listUnified(user.id, filters)} />
}
