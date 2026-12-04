"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import { HardLink } from "@/components/site/HardLink"
import { type AdminNavItem, isAdminNavActive } from "./admin-nav"

/**
 * The sections of a console whose header carries them, with the section the page is in marked as the current page. A hard link leaves the router for a full load, as it does in the sidebar. Anything passed as children sits in the same row, so it takes the same link style.
 */
export function FrameLinks({ children, items }: Readonly<{ children?: ReactNode; items: AdminNavItem[] }>) {
	const pathname = usePathname()
	return (
		<nav aria-label="Sections" className="hl-admin-links">
			{items.map(item =>
				item.hard ? (
					<HardLink href={item.href} key={item.href}>
						{item.label}
					</HardLink>
				) : (
					<Link
						aria-current={isAdminNavActive(pathname, item.href) ? "page" : undefined}
						href={item.href}
						key={item.href}
					>
						{item.label}
					</Link>
				),
			)}
			{children}
		</nav>
	)
}
