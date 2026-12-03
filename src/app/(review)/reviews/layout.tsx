import { ReviewShell } from "@/components/review/ReviewShell"
import { requirePermissionPage } from "@/lib/page-guards"
import { hasAnyPermission, Permission } from "@/lib/permissions"
import { getStoreSnapshot } from "@/lib/queries/store"
import { StoreProvider } from "@/lib/store"

/**
 * Everything under `/reviews`: the console's guard, the store the rail reads, and the rail itself.
 *
 * The guard is the console's: REVIEW_SUBMISSIONS, and a 404 for anyone without it, so guessing the URL confirms nothing. It sits here rather than in the root layout because a 404 thrown by a root layout bypasses this world's `not-found.tsx` and renders Next's bare default page; thrown from here it lands in that boundary, the same page as an unmatched URL.
 *
 * The rail carries the platform sidebar's blocks in Fabricate's rail (`ReviewSidebar`), so a reviewer who is also a participant keeps one way around both. It reads the same store snapshot the platform's layout loads, and its links back into the platform are full page loads.
 */
export default async function ReviewLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	const context = await requirePermissionPage(Permission.REVIEW_SUBMISSIONS)
	const snapshot = await getStoreSnapshot(context.user.id)
	const seesAdmin = hasAnyPermission(context.roles, [
		Permission.VIEW_USERS,
		Permission.MANAGE_PROGRAM,
		Permission.MANAGE_CREDIT,
		Permission.VIEW_AUDIT_LOG,
	])

	return (
		<StoreProvider snapshot={snapshot}>
			<ReviewShell admin={seesAdmin}>{children}</ReviewShell>
		</StoreProvider>
	)
}
