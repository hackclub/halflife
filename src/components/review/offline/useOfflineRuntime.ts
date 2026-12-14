"use client"

import { useMemo } from "react"
import { ReviewApiError } from "@/components/review/api"
import { OFFLINE_CLAIM_UNTIL } from "@/components/review/offline/offlineDetail"
import { type OfflinePack, queuedFor, readDetail, updateOutbox, writeDetail } from "@/components/review/offline/store"
import type { ReviewRuntime } from "@/components/review/runtime"

const NEEDS_CONNECTION = "This needs a connection. Do it once you're back online."

const idFromHref = (href: string): string | null => /^\/reviews\/([^/?#]+)/.exec(href)?.[1] ?? null

export const useOfflineRuntime = ({
	loadOpen,
	open,
	openId,
	packs,
	reload,
}: {
	loadOpen(): Promise<void>
	open(id: string | null): void
	openId: string | null
	packs: OfflinePack[]
	reload(): Promise<void>
}): ReviewRuntime =>
	useMemo<ReviewRuntime>(() => {
		const go = (href: string): void => {
			const id = idFromHref(href)
			void reload()
			open(id && packs.some(pack => pack.id === id && pack.status === "ready") ? id : null)
		}
		const needsConnection = (): Promise<never> => Promise.reject(new ReviewApiError("OFFLINE", NEEDS_CONNECTION))
		return {
			addTimelineComment: needsConnection,
			adjustHours: needsConnection,
			claim: () => Promise.resolve({ expiresAt: OFFLINE_CLAIM_UNTIL }),
			closeDispute: needsConnection,
			async decide(submissionId, body) {
				const detail = await readDetail(submissionId)
				if (!detail) throw new ReviewApiError("OFFLINE", "This submission isn't downloaded")
				await updateOutbox(next => {
					const queued = queuedFor(next, submissionId, detail)
					queued.decision = body
					queued.decidedAt = new Date().toISOString()
					queued.error = null
				})
				await reload()
			},
			mediaSrc: (url: string) =>
				/^https?:\/\//.test(url) && new URL(url).origin !== location.origin
					? `/reviews/offline/media?${new URLSearchParams({ url })}`
					: url,
			offline: true,
			overrideDecision: needsConnection,
			push: go,
			refresh: () => {
				void loadOpen()
				void reload()
			},
			releaseQuietly: () => Promise.resolve(),
			removeTimelineComment: needsConnection,
			replace: go,
			replyToDispute: needsConnection,
			returnDisputeForChanges: needsConnection,
			async saveSessionHours(entry) {
				const id = openId
				const detail = id ? await readDetail(id) : null
				if (!id || !detail) throw new ReviewApiError("OFFLINE", "This submission isn't downloaded")
				await updateOutbox(next => {
					const queued = queuedFor(next, id, detail)
					queued.hours[entry.id] = entry
					queued.error = null
				})
				// The screen reads the entry back from the download, so it shows what was typed after a refresh or a reload.
				await writeDetail(id, {
					...detail,
					detail: {
						...detail.detail,
						entries: detail.detail.entries.map(e =>
							e.id === entry.id
								? {
										...e,
										approvedSeconds: Math.round(entry.hoursApproved * 3600),
										reviewerNote: entry.comments || null,
									}
								: e,
						),
					},
				})
			},
			sendDisputeBack: needsConnection,
			takeBack: needsConnection,
		}
	}, [loadOpen, open, openId, packs, reload])
