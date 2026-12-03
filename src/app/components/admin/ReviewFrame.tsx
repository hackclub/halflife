import type { ReactNode } from "react"
import type { AdminNavItem } from "./admin-nav"
import { DashboardLink } from "./DashboardLink"
import { FrameLinks } from "./FrameLinks"
import { ThemeToggle } from "./ThemeToggle"

/**
 * The review console's frame: the admin console's header, with the review sections in it in place of a sidebar. Two sections do not earn a column of their own, and the console has nothing to search across, so the header carries both.
 */
export function ReviewFrame({
	children,
	email,
	links,
}: Readonly<{ children: ReactNode; email: string; links: AdminNavItem[] }>) {
	return (
		<div className="hl-admin">
			<header className="hl-admin-top">
				<strong className="hl-admin-brand">Half-Life review</strong>
				<FrameLinks items={links}>
					<DashboardLink />
				</FrameLinks>
				<ThemeToggle />
				<span className="hl-muted hl-admin-email">{email}</span>
			</header>
			<main className="hl-admin-main">{children}</main>
		</div>
	)
}
