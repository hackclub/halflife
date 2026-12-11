"use client"

import { useCallback } from "react"
import { rpc, rpcErrorCode, rpcErrorMessage } from "./rpc/client"
import type { PostReelResult } from "./store-types"
import type { StoreWrites, WriteContext } from "./store-writes-shared"
import type { CheckpointState } from "./trail"

/** Checkpoint writes: marking a node done, and posting the reel that proves it. */
export function useCheckpointWrites({
	patchCheckpoint,
	router,
	routeOf,
	setFacts,
}: WriteContext): Pick<StoreWrites, "complete" | "postReel"> {
	/**
	 * Mark a checkpoint done.
	 *
	 * Which write that means depends on the node, because the trail's nodes are derived from real records rather than stored as a list of ticks: a reel is a post, a submission is a submission, and the first checkpoint is the onboarding flow's own business.
	 */
	const complete = useCallback(
		(id: string, patch: Partial<CheckpointState> = {}) => {
			patchCheckpoint(id, patch)

			const route = routeOf(id)
			if (route && id.endsWith("-submit")) {
				void (async () => {
					try {
						await rpc.projects.submit({ id: route.projectId, phase: route.phase })
					} catch (err) {
						// Swallowed on purpose, as the old send() swallowed: the checkpoint was patched optimistically, and the refresh reloads the server's version either way. Log it so a diverged optimistic patch is at least visible in the console.
						console.error("[checkpoint] submit write failed; refresh will reload server state:", err)
					} finally {
						router.refresh()
					}
				})()
				return
			}

			// Reels are posted by the reel modal, which has to upload the video before there is anything to post; the first checkpoint is written by the onboarding API as its steps are answered. Both arrive back through the snapshot, so there is nothing to send here.
			router.refresh()
		},
		[patchCheckpoint, routeOf, router],
	)

	/**
	 * Post a reel against the node that asked for it.
	 *
	 * `checkpointKey` is what binds the post to the node, and it has to: the 5h and the 15h reel are both PROGRESS, so counting posts by kind would tick the 15h node the moment the 5h one landed.
	 */
	// Resolves to the new post's id – what a public link gets attached to – or to the reason it did not land. The node is patched first either way, and the refresh puts the truth back if the write failed.
	const postReel = useCallback(
		async (id: string, caption: string, objectKey: string): Promise<PostReelResult> => {
			patchCheckpoint(id, { artefacts: 1, caption })
			const route = routeOf(id)
			try {
				const created = await rpc.feed.createPost({
					caption,
					checkpointKey: id,
					// Three occasions, three kinds: the pitch at the start of a design week, the ones that mark the hours, and the one that closes a week inside Submit.
					kind: id.endsWith("-reel-idea") ? "IDEA" : id.endsWith("-reel-submission") ? "SUBMISSION" : "PROGRESS",
					objectKey,
					themeProjectId: route?.projectId ?? null,
				})
				// Re-recording an owed reel lifts the hold now rather than on the refresh, so the map opens back up the moment it is posted.
				setFacts(f => (f.owedReels.includes(id) ? { ...f, owedReels: f.owedReels.filter(k => k !== id) } : f))
				return { postId: created.post.id }
			} catch (err) {
				// A refusal carries the server's reason; anything without a code never arrived, which is the one case the old wording was actually right for.
				return {
					error: rpcErrorCode(err)
						? rpcErrorMessage(err, "Your reel didn't post. Try again.")
						: "Your reel didn't post. Check your connection and try again.",
				}
			} finally {
				router.refresh()
			}
		},
		[patchCheckpoint, routeOf, router, setFacts],
	)

	return { complete, postReel }
}
