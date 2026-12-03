import { NotFoundScene } from "@/components/site/not-found-scene"

/**
 * A `/reviews` address that is not the guard's 404 – a guessed URL the guard lets through, or a review that does not exist – or the guard's own 404 for anyone without REVIEW_SUBMISSIONS. The same page as an unmatched URL (`app/global-not-found.tsx`), so a dead link reads the same wherever it leads.
 *
 * Drawn inside this world's document, so it takes the review stylesheet; the scene's own module styles and fonts carry the rest. The title is set here rather than in metadata, because the route's own metadata (the queue's, a review's) still applies to a 404 raised from its layout.
 */
export default function ReviewNotFound() {
	return (
		<>
			<title>Page not found · Half Life</title>
			<NotFoundScene />
		</>
	)
}
