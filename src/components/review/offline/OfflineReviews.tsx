"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { useConfirm } from "@/app/components/ui/useConfirm"
import { DownloadedPaper } from "@/components/review/offline/DownloadedPaper"
import { DownloadPaper } from "@/components/review/offline/DownloadPaper"
import { OutboxPaper } from "@/components/review/offline/OutboxPaper"
import { offlineDetail } from "@/components/review/offline/offlineDetail"
import { downloadSubmissions, type PackProgress } from "@/components/review/offline/pack"
import {
	type OfflinePack,
	type Outbox,
	offlineSupported,
	readDetail,
	readOutbox,
	readPacks,
	readViewer,
	registerWorker,
	removePack,
	type StoredDetail,
	storageEstimate,
	updateOutbox,
} from "@/components/review/offline/store"
import { type Conflicts, checkConflicts, sendReview } from "@/components/review/offline/sync"
import { useOfflineRuntime } from "@/components/review/offline/useOfflineRuntime"
import { useOnline } from "@/components/review/offline/useOnline"
import { ReviewRuntimeProvider } from "@/components/review/runtime"
import { ShipReview } from "@/components/review/ShipReview"
import { FormErrors, PageHead, Paper } from "@/components/review/ui"
import type { ReviewViewer } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"
import { formatDateTime } from "@/lib/time"

/**
 * Offline reviews: download submissions while connected, review them with no connection, send the reviews when back online.
 *
 * Reviewing uses the review screen itself (`ShipReview`) on an offline runtime: its writes go to the outbox instead of the server, and its moves go between downloaded submissions on this page. The page never navigates while reviewing, so it keeps working from the copy the service worker kept of it. Fabricate's offline reviews, on Half Life's screen.
 */

const OPEN_KEY = "halflife:offline-open"

const subscribeNever = (): (() => void) => () => undefined

const sessionGet = (key: string): string | null => {
	try {
		return sessionStorage.getItem(key)
	} catch {
		return null
	}
}

const sessionSet = (key: string, value: string | null): void => {
	try {
		if (value === null) sessionStorage.removeItem(key)
		else sessionStorage.setItem(key, value)
	} catch {
		// Only which submission was open; losing it opens the list instead.
	}
}

export function OfflineReviews() {
	const online = useOnline()
	// Read in the browser only; the server draws the page as if supported, and the answer never changes after that.
	const supported = useSyncExternalStore(subscribeNever, offlineSupported, () => true)
	const [packs, setPacks] = useState<OfflinePack[]>([])
	const [outbox, setOutbox] = useState<Outbox>({})
	const [viewer, setViewer] = useState<ReviewViewer | null>(null)
	const [storage, setStorage] = useState<{ quota: number; usage: number } | null>(null)
	const [openId, setOpenId] = useState<string | null>(null)
	const [stored, setStored] = useState<StoredDetail | null>(null)
	const openRef = useRef<string | null>(null)
	const [pendingIds, setPendingIds] = useState<string[]>([])
	const [videos, setVideos] = useState(true)
	const [progress, setProgress] = useState<PackProgress | null>(null)
	const [errors, setErrors] = useState<string[]>([])
	const [checks, setChecks] = useState<{ [id: string]: Conflicts | "checking" | "sending" | undefined }>({})
	const { confirm, dialog } = useConfirm()

	const reload = useCallback(async () => {
		const [nextPacks, nextOutbox, nextViewer, estimate] = await Promise.all([
			readPacks(),
			readOutbox(),
			readViewer(),
			storageEstimate(),
		])
		setPacks(nextPacks)
		setOutbox(nextOutbox)
		setViewer(nextViewer)
		setStorage(estimate)
	}, [])

	// First load: what's downloaded, which submission was open, and any `?add=` list from the queue.
	useEffect(() => {
		if (!offlineSupported()) return
		void (async () => {
			try {
				await registerWorker()
			} catch {
				// Downloading registers it again, and says so if it fails.
			}
			const url = new URL(location.href)
			const add = (url.searchParams.get("add") ?? "").split(",").filter(Boolean)
			if (add.length > 0) {
				url.searchParams.delete("add")
				history.replaceState(history.state, "", url)
			}
			await reload()
			setPendingIds(add)
			setOpenId(sessionGet(OPEN_KEY))
		})()
	}, [reload])

	/** Reads the open submission back from its download – after opening it, and after every change made to it offline. */
	const loadOpen = useCallback(async () => {
		const id = openRef.current
		if (!id) return
		const found = await readDetail(id)
		if (openRef.current !== id) return
		if (found) setStored(found)
		else {
			openRef.current = null
			setOpenId(null)
			sessionSet(OPEN_KEY, null)
		}
	}, [])

	useEffect(() => {
		openRef.current = openId
		void loadOpen()
	}, [loadOpen, openId])

	const open = useCallback((id: string | null) => {
		sessionSet(OPEN_KEY, id)
		setOpenId(id)
		scrollTo(0, 0)
	}, [])

	const runtime = useOfflineRuntime({ loadOpen, open, openId, packs, reload })

	async function download(ids: string[]): Promise<void> {
		setErrors([])
		try {
			await downloadSubmissions(ids, { videos }, setProgress)
			setPendingIds([])
		} catch (err) {
			setErrors([rpcErrorMessage(err, "Couldn't download")])
			setProgress(null)
		}
		await reload()
	}

	async function check(id: string): Promise<Conflicts | null> {
		const queued = outbox[id]
		if (!queued) return null
		setChecks(c => ({ ...c, [id]: "checking" }))
		try {
			const result = await checkConflicts(id, queued)
			setChecks(c => ({ ...c, [id]: result }))
			return result
		} catch (err) {
			setChecks(c => ({ ...c, [id]: undefined }))
			setErrors([rpcErrorMessage(err, "Couldn't check this review")])
			return null
		}
	}

	async function send(id: string, force = false): Promise<void> {
		setErrors([])
		const result = force ? { hard: [], soft: [] } : await check(id)
		if (!result || result.hard.length > 0 || (result.soft.length > 0 && !force)) return
		const queued = outbox[id]
		if (!queued) return
		setChecks(c => ({ ...c, [id]: "sending" }))
		try {
			await sendReview(id, queued)
			setChecks(c => ({ ...c, [id]: undefined }))
		} catch {
			setChecks(c => ({ ...c, [id]: undefined }))
		}
		await reload()
	}

	async function sendAll(): Promise<void> {
		for (const id of Object.keys(outbox)) await send(id)
	}

	async function discard(id: string): Promise<void> {
		const go = await confirm({
			confirmLabel: "Discard",
			message: "It hasn't been sent, and can't be got back.",
			title: "Throw away this offline review?",
			tone: "danger",
		})
		if (go === null) return
		await updateOutbox(next => {
			delete next[id]
		})
		await reload()
	}

	async function forget(id: string): Promise<void> {
		if (
			outbox[id]
			&& (await confirm({
				confirmLabel: "Remove",
				message: "This submission has an unsent review. It stays in the outbox and can still be sent.",
				title: "Remove the download?",
			})) === null
		)
			return
		await removePack(id)
		await reload()
	}

	if (!supported)
		return (
			<>
				<PageHead eyebrow="Reviews" title="Offline reviews" />
				<Paper>
					<p>
						This browser can&rsquo;t keep pages for offline use (no service workers – a private window, for example).
					</p>
				</Paper>
			</>
		)

	if (openId && stored?.detail.ship.id === openId && viewer)
		return (
			<ReviewRuntimeProvider runtime={runtime}>
				<div className="form__actions mb-[var(--space-1)]">
					<button className="btn btn--ghost btn--sm" onClick={() => open(null)} type="button">
						← Offline reviews
					</button>
					<span className="field__hint">
						Reviewing offline · downloaded {formatDateTime(stored.packedAt)} ·{" "}
						{outbox[openId]?.decision
							? "decision queued, deciding again replaces it"
							: "decisions are queued until you send them"}
					</span>
				</div>
				<ShipReview detail={offlineDetail(stored.detail, packs, outbox)} viewer={viewer} />
			</ReviewRuntimeProvider>
		)

	return (
		<>
			<PageHead
				eyebrow="Reviews"
				lead={
					online
						? "Download submissions from the queue, review them with no connection, and send the reviews when you're back online."
						: "You're offline. Downloaded submissions open from this device; reviews wait in the outbox until you're back online."
				}
				title="Offline reviews"
			/>
			<FormErrors errors={errors} />
			{dialog}

			<OutboxPaper
				checks={checks}
				onDiscard={discard}
				online={online}
				onOpen={open}
				onSend={send}
				onSendAll={sendAll}
				outbox={outbox}
				packs={packs}
			/>

			<DownloadPaper
				onCancel={() => setPendingIds([])}
				onDownload={download}
				online={online}
				pendingIds={pendingIds}
				progress={progress}
				setVideos={setVideos}
				videos={videos}
			/>

			<DownloadedPaper
				online={online}
				onOpen={open}
				onRemove={id => void forget(id)}
				onRetry={id => void download([id])}
				outbox={outbox}
				packs={packs}
				storage={storage}
			/>
		</>
	)
}
