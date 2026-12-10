"use client"

import Link from "next/link"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { Avatar } from "@/components/platform/Avatar"
import { IconSend, IconX } from "@/components/platform/icons"
import { ReportButton } from "@/components/platform/report/ReportButton"
import { cx } from "@/lib/cx"
import type { FeedItem } from "@/lib/feed"
import { rpc, rpcErrorCode, rpcErrorMessage } from "@/lib/rpc/client"
import { ago, compact } from "./format"

const CommentSchema = z.object({
	author: z.object({ id: z.string(), image: z.string().nullable(), name: z.string().nullable() }),
	body: z.string(),
	createdAt: z.string(),
	id: z.string(),
	mine: z.boolean(),
})
type Comment = z.infer<typeof CommentSchema>

const CommentPageSchema = z.object({
	items: z.array(CommentSchema),
	nextCursor: z.string().nullable(),
})
const CommentMutationSchema = z.object({ comment: CommentSchema, commentCount: z.number() })

interface Thread {
	items: Comment[]
	nextCursor: string | null
	status: "loading" | "ready" | "error"
}

const PAGE = 20
const MAX_LENGTH = 1000

/**
 * The conversation under the current reel.
 *
 * Newest first, so the thread opens on the most recent thing said and the "show older comments" button walks back through time in the direction its name promises. A new comment is prepended to the top of the list.
 *
 * It follows the stage: when the reel changes, so does the thread. Threads are kept for the visit, so scrolling back to a reel shows its comments at once instead of a spinner for something already read.
 */
export function ReelComments({
	reel,
	viewer,
	onPatch,
	onClose,
	className,
}: {
	reel: FeedItem | null
	viewer: { name: string; image: string | null }
	onPatch(id: string, next: Partial<FeedItem>): void
	onClose(): void
	className?: string
}) {
	// Two ReelComments can be mounted at once (the side panel and the narrow sheet), so fixed ids would collide; useId scopes them to this instance.
	const uid = useId()
	const [threads, setThreads] = useState<{ [_: string]: Thread }>({})
	const [draft, setDraft] = useState("")
	const [sending, setSending] = useState(false)
	const [sendError, setSendError] = useState<string | null>(null)
	const list = useRef<HTMLOListElement>(null)
	// Comments with a delete in flight: a second remove of the same comment would read the already-decremented
	// count as its base and restore the wrong number on failure.
	const removing = useRef(new Set<string>())

	const reelId = reel?.id ?? null
	// No entry yet reads as loading: the first fetch for a reel is started by the effect below, which must not set state before its await.
	const thread = reelId ? threads[reelId] : undefined

	const patchThread = useCallback((id: string, next: (prev: Thread | undefined) => Thread) => {
		setThreads(all => ({ ...all, [id]: next(all[id]) }))
	}, [])

	// Everything it sets lands after the await, so it is safe to start from an effect. Callers that want the "loading" state shown mark it themselves.
	const load = useCallback(
		async (id: string, cursor: string | null) => {
			try {
				const page = CommentPageSchema.parse(
					await rpc.feed.listComments({ id, limit: PAGE, ...(cursor ? { cursor } : {}) }),
				)
				patchThread(id, prev => {
					const seen = new Set((prev?.items ?? []).map(c => c.id))
					// A first page landing after a comment was sent mid-load must not discard it: comments sent
					// locally that the page (fetched before they existed) does not carry stay at the top, newest
					// first as they were prepended. Later pages append below whatever is already here.
					const localNew = (prev?.items ?? []).filter(c => !page.items.some(p => p.id === c.id))
					return {
						items: cursor
							? [...(prev?.items ?? []), ...page.items.filter(c => !seen.has(c.id))]
							: [...localNew, ...page.items],
						nextCursor: page.nextCursor,
						status: "ready",
					}
				})
			} catch {
				patchThread(id, prev => ({
					items: prev?.items ?? [],
					nextCursor: prev?.nextCursor ?? null,
					status: "error",
				}))
			}
		},
		[patchThread],
	)

	/** A fetch the reader asked for – retry, or the next page – shows that it is working. */
	function fetchAgain(id: string, cursor: string | null) {
		patchThread(id, prev => ({
			items: prev?.items ?? [],
			nextCursor: prev?.nextCursor ?? null,
			status: "loading",
		}))
		void load(id, cursor)
	}

	// Fetching the thread for whichever reel is current is exactly the external-system sync an effect is for. Once asked, a reel keeps its thread for the visit, so scrolling back does not ask again.
	const asked = thread !== undefined
	useEffect(() => {
		if (!reelId || asked) return
		// oxlint-disable-next-line react/set-state-in-effect -- load only sets state after its await; the rule does not follow calls into async functions
		void load(reelId, null)
	}, [reelId, asked, load])

	// A different reel is a different conversation: whatever was half-typed for the last one is not an answer to this one.
	const [draftFor, setDraftFor] = useState(reelId)
	if (draftFor !== reelId) {
		setDraftFor(reelId)
		setDraft("")
		setSendError(null)
	}

	async function send(e: React.SubmitEvent) {
		e.preventDefault()
		const body = draft.trim()
		if (!reel || !body || sending) return
		setSending(true)
		setSendError(null)
		try {
			const { comment, commentCount } = CommentMutationSchema.parse(await rpc.feed.createComment({ body, id: reel.id }))
			// Newest first, so the new comment goes to the top of the thread, not the end of it.
			patchThread(reel.id, prev => ({
				items: [comment, ...(prev?.items ?? [])],
				nextCursor: prev?.nextCursor ?? null,
				status: "ready",
			}))
			// The server's count, not this panel's captured one plus one: with the side panel and the sheet both
			// mounted, each holds its own copy and increments from it would lose-update each other.
			onPatch(reel.id, { commentCount })
			setDraft("")
			// The new comment is at the top of the thread; take the reader to it.
			requestAnimationFrame(() => list.current?.firstElementChild?.scrollIntoView({ block: "nearest" }))
		} catch (err) {
			// A refusal carries the server's reason; anything without a code never arrived.
			setSendError(
				rpcErrorCode(err)
					? rpcErrorMessage(err, "That comment did not post. Try again.")
					: "Could not reach the server. Your comment is still here. Try again.",
			)
		} finally {
			setSending(false)
		}
	}

	async function remove(c: Comment) {
		if (!reel || removing.current.has(c.id)) return
		removing.current.add(c.id)
		const { id } = reel
		const count = reel.commentCount
		// Gone at once; put back where it was if the server says no.
		let at = -1
		patchThread(id, prev => {
			const items = prev?.items ?? []
			at = items.findIndex(x => x.id === c.id)
			return { items: items.filter(x => x.id !== c.id), nextCursor: prev?.nextCursor ?? null, status: "ready" }
		})
		onPatch(id, { commentCount: Math.max(0, count - 1) })
		try {
			// The server's count replaces the optimistic decrement once it lands, for the same reason as send.
			const { commentCount } = await rpc.feed.deleteComment({ id: c.id })
			onPatch(id, { commentCount })
		} catch {
			patchThread(id, prev => {
				const items = [...(prev?.items ?? [])]
				items.splice(at < 0 ? items.length : at, 0, c)
				return { items, nextCursor: prev?.nextCursor ?? null, status: "ready" }
			})
			onPatch(id, { commentCount: count })
		} finally {
			removing.current.delete(c.id)
		}
	}

	const count = reel?.commentCount ?? 0

	return (
		<section aria-labelledby={`${uid}-title`} className={cx("flex min-h-0 flex-col text-navy", className)}>
			<header className="flex shrink-0 items-center gap-2 border-b border-dashed border-line px-5 py-3.5">
				<h2 className="label text-violet-deep" id={`${uid}-title`}>
					Comments
				</h2>
				<span className="label rounded-full bg-violet-pale px-2 py-0.5 text-violet-deep tabular-nums">
					{compact(count)}
				</span>
				<button
					aria-label="Close comments"
					className="ml-auto grid size-8 place-items-center rounded-full text-navy-faint transition-colors hover:bg-black/5 hover:text-navy"
					onClick={onClose}
					type="button"
				>
					<IconX className="text-base" />
				</button>
			</header>

			<div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">
				{reel ? (
					!thread || (thread.status === "loading" && thread.items.length === 0) ? (
						<ul aria-label="Loading comments" className="grid gap-5">
							{[0, 1, 2].map(i => (
								<li className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3 motion-safe:animate-pulse" key={i}>
									<span className="size-9 rounded-full bg-black/[.06]" />
									<span className="grid content-start gap-2 pt-1">
										<span className="h-3 w-24 rounded-full bg-black/[.06]" />
										<span className="h-3.5 w-full max-w-56 rounded-full bg-black/[.06]" />
									</span>
								</li>
							))}
						</ul>
					) : thread.status === "error" && thread.items.length === 0 ? (
						<div className="grid justify-items-center gap-3 py-10 text-center">
							<p className="hand text-[0.9rem] text-coral-deep">the comments did not load.</p>
							<button
								className="label rounded-full border-2 border-line px-4 py-2 text-navy-soft transition-colors hover:border-navy hover:text-navy"
								onClick={() => fetchAgain(reel.id, null)}
								type="button"
							>
								Try again
							</button>
						</div>
					) : thread.items.length === 0 ? (
						<div className="grid justify-items-center gap-1 py-12 text-center">
							<p className="hand text-[0.98rem] text-navy">nobody has said anything yet.</p>
							<p className="hand text-[0.86rem] text-navy-soft">say what you think of the build.</p>
						</div>
					) : (
						<>
							<ol className="grid gap-5" ref={list}>
								{thread.items.map(c => (
									<li className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-3" key={c.id}>
										<Avatar className="size-9 text-[0.88rem]" image={c.author.image} name={c.author.name} />
										<div className="min-w-0">
											<p className="flex min-w-0 items-baseline gap-2">
												<Link
													className="truncate text-[0.84rem] font-extrabold text-navy transition-colors hover:text-violet-deep hover:underline hover:decoration-dashed hover:underline-offset-4"
													href={`/u/${c.author.id}`}
												>
													{c.author.name ?? "A maker"}
												</Link>
												{c.mine && <span className="label shrink-0 text-violet-deep">you</span>}
											</p>
											<p className="mt-0.5 text-[0.9rem] leading-snug whitespace-pre-line [overflow-wrap:anywhere] text-navy">
												{c.body}
											</p>
											<p className="hand mt-1 flex items-center gap-3.5 text-[0.76rem] text-navy-soft">
												<time dateTime={c.createdAt}>{ago(c.createdAt)}</time>
												{c.mine && (
													<button
														className="underline decoration-dashed underline-offset-4 transition-colors hover:text-coral-deep"
														onClick={() => void remove(c)}
														type="button"
													>
														delete
													</button>
												)}
												{!c.mine && (
													<ReportButton
														className="text-[0.76rem]"
														context={c.body}
														target={{ id: c.id, type: "REEL_COMMENT" }}
														title="Report this comment"
													/>
												)}
											</p>
										</div>
									</li>
								))}
							</ol>
							{thread.nextCursor && (
								<button
									className="hand mt-5 text-[0.84rem] text-violet-deep underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
									disabled={thread.status === "loading"}
									onClick={() => fetchAgain(reel.id, thread.nextCursor)}
									type="button"
								>
									{thread.status === "loading" ? "loading…" : "show older comments"}
								</button>
							)}
						</>
					)
				) : null}
			</div>

			<form
				className="shrink-0 border-t border-dashed border-line px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
				onSubmit={e => void send(e)}
			>
				<div className="flex items-center gap-2.5">
					<Avatar className="size-9 text-[0.88rem]" image={viewer.image} name={viewer.name} />
					<label className="sr-only" htmlFor={`${uid}-comment`}>
						Add a comment
					</label>
					<input
						autoComplete="off"
						className="sketch h-11 min-w-0 flex-1 rounded-xl bg-white px-4 text-[0.9rem] text-navy outline-none placeholder:text-navy-faint"
						disabled={!reel}
						id={`${uid}-comment`}
						maxLength={MAX_LENGTH}
						onChange={e => setDraft(e.target.value)}
						placeholder="Add a comment…"
						style={{ "--sk-color": "var(--color-line-strong)", "--sk-radius": "12px" }}
						value={draft}
					/>
					<button
						aria-label="Post comment"
						className="grid size-11 shrink-0 place-items-center rounded-xl border-2 border-violet-deep bg-violet text-white transition-[background-color,transform] duration-150 hover:bg-violet-deep active:translate-y-px disabled:cursor-not-allowed disabled:border-line-strong disabled:bg-line disabled:text-white"
						disabled={!draft.trim() || sending || !reel}
						type="submit"
					>
						<IconSend className="text-[1.1rem]" />
					</button>
				</div>
				{sendError && (
					<p className="hand mt-2 pl-12 text-[0.78rem] text-coral-deep" role="alert">
						{sendError}
					</p>
				)}
			</form>
		</section>
	)
}
