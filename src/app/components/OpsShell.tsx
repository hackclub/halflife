import type { ReactNode } from "react"
import { ThemeToggle } from "@/app/components/admin/ThemeToggle"

/**
 * The frame around every ops screen: the nav along the top, the light/dark toggle and the signed-in address pinned right, and the shell around the page.
 *
 * Admin and review each supply their own links; the nav itself, the toggle, the address and the main column are the same on both. The `hl-theme-scope` marker is what lets `ops.css` give the page the dark palette, and the toggle shares the admin console's remembered mode.
 */
export function OpsShell({
	children,
	email,
	nav,
	title,
}: Readonly<{ children: ReactNode; email: string; nav: ReactNode; title: string }>) {
	return (
		<>
			<nav className="hl-nav hl-theme-scope">
				<strong>{title}</strong>
				{nav}
				<span className="ml-auto flex items-center gap-3">
					<ThemeToggle />
					<span className="hl-muted">{email}</span>
				</span>
			</nav>
			<main className="hl-shell">{children}</main>
		</>
	)
}
