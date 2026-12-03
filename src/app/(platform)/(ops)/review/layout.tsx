import { AdminFrame } from "@/app/components/admin/AdminFrame"
import type { AdminNavGroup } from "@/app/components/admin/admin-nav"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"

export const dynamic = "force-dynamic"

/** The review console's sections: the disputes queue, and the review platform, which is its own root layout so it is a full page load. */
const groups: AdminNavGroup[] = [
	{
		items: [
			{ href: "/review/disputes", label: "Disputes" },
			{ hard: true, href: "/reviews", label: "Review queue" },
		],
		label: "Review",
	},
]

export default async function ReviewLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	// 404s rather than 403s for anyone without the permission, so guessing at /review tells you nothing about whether it exists.
	const { user } = await requirePermissionPage(Permission.REVIEW_SUBMISSIONS)

	return (
		<AdminFrame brand="Half-Life review" email={user.email} groups={groups}>
			{children}
		</AdminFrame>
	)
}
