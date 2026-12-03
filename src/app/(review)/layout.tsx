import type { Metadata, Viewport } from "next"
import { WorldGuard } from "@/components/WorldGuard"
import "./review.css"

export const metadata: Metadata = {
	robots: { follow: false, index: false },
	title: { default: "Reviews · Half Life", template: "%s · Half Life reviews" },
}

export const viewport: Viewport = {
	colorScheme: "dark",
	initialScale: 1,
	themeColor: "#0a2b26",
	width: "device-width",
}

export const dynamic = "force-dynamic"

/**
 * The review platform's root layout – a fourth world beside the landing page, the platform and the phone handoff.
 *
 * Its own root layout because it is drawn in Fabricate's design system rather than Half Life's: a separate document with its own stylesheet, so neither world's tokens can repaint the other (see `WorldGuard`). Links into it from the rest of the app are plain anchors for the same reason – crossing worlds has to be a full page load.
 *
 * It only draws the document. The guard, the store and the left rail live one level down in `reviews/layout.tsx`, because a root layout cannot 404: a `notFound()` thrown here has no `not-found` boundary above it, so Next falls back to its own unstyled page instead of this world's. `not-found.tsx` beside this file is the boundary the guard's 404 lands in.
 */
export default function ReviewRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	return (
		<html lang="en">
			<body data-world="review">
				<WorldGuard world="review" />
				{children}
			</body>
		</html>
	)
}
