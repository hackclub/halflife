import type { Route } from "next"
import Link from "next/link"

/** Back to the queue, and to the ship the viewer decided last, for when they remember something after moving on. */
export function BackLinks({ back, last }: { back: Route; last: string | null }) {
	return (
		<>
			<Link href={back}>←</Link> ·
			{last ? (
				<>
					{" "}
					<Link href={`/reviews/${last}`} title="The ship you decided last">
						↩ last review
					</Link>{" "}
					·
				</>
			) : null}
		</>
	)
}
