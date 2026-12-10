import { type ReactNode, Suspense } from "react"
import { AdminPalette } from "./AdminPalette"
import { AdminSidebar } from "./AdminSidebar"
import type { AdminNavGroup } from "./admin-nav"
import { DashboardLink } from "./DashboardLink"
import { TabPending } from "./TabPending"
import { ThemeToggle } from "./ThemeToggle"

/**
 * The console's frame, shared by the admin panel and the review console: a slim header with search and the signed-in address, a sidebar of grouped sections, and the page filling the rest of the window. The page gets the full width of the window rather than the reading column the rest of the ops console uses, because its tables are the widest things on the site.
 */
export function AdminFrame({
	brand,
	children,
	email,
	groups,
}: Readonly<{ brand: string; children: ReactNode; email: string; groups: AdminNavGroup[] }>) {
	return (
		<div className="hl-admin">
			<header className="hl-admin-top">
				<strong className="hl-admin-brand">{brand}</strong>
				<DashboardLink />
				<AdminPalette groups={groups} />
				<ThemeToggle />
				<span className="hl-muted hl-admin-email">{email}</span>
			</header>
			<div className="hl-admin-body">
				<AdminSidebar groups={groups} />
				<main className="hl-admin-main">
					<Suspense fallback={null}>
						<TabPending />
					</Suspense>
					{children}
				</main>
			</div>
		</div>
	)
}
