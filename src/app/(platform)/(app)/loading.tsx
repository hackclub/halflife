/**
 * The shape of a page arriving, shown while the next one loads.
 *
 * Next paints this on a client-side navigation as soon as the route changes, instead of leaving the last page frozen until the new page's data lands – under the layout above it, whose snapshot every route shares. A hard load still waits on that layout (the cache in `readUnifiedSubmitted` is what keeps it quick), but link navigation, which is how makers move around, gets this immediately.
 *
 * Generic on purpose: one skeleton stands in for the trail, projects, shop and docs alike, so it says "loading" without promising one page's shape. Bars match the platform's pulse treatment (`motion-safe:animate-pulse` over a faint fill), as the reel placeholders already do.
 */
import type { ReactNode } from "react"

export default function Loading(): ReactNode {
	return (
		<div aria-busy="true" className="mx-auto grid w-full max-w-280 gap-6 px-4 pt-2 sm:px-8">
			<span className="sr-only">Loading…</span>
			<div className="h-10 w-56 rounded-xl bg-black/[.06] motion-safe:animate-pulse" />
			<div className="grid gap-4">
				<div className="h-36 rounded-[20px] bg-black/[.06] motion-safe:animate-pulse" />
				<div className="h-36 rounded-[20px] bg-black/[.06] motion-safe:animate-pulse" />
				<div className="h-24 rounded-[20px] bg-black/[.06] motion-safe:animate-pulse" />
			</div>
		</div>
	)
}
