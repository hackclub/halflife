import type { Route } from "next"
import Link from "next/link"
import { shipHref } from "@/components/review/shipRoutes"

/** Back to the queue, and to the ship the viewer decided last, for when they remember something after moving on. */
export function BackLinks({ back, last, queueQuery }: { back: Route; last: string | null; queueQuery: string }) {
	return (
		<>
			<Link href={back}>←</Link> ·
			{last ? (
				<>
					{" "}
					<Link href={shipHref(last, queueQuery)} title="The ship you decided last">
						↩ last review
					</Link>{" "}
					·
				</>
			) : null}
		</>
	)
}
