"use client"

import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { z } from "zod"
import { IconClock, IconPlus, IconWarning, IconX } from "@/components/platform/icons"
import { Button, inputClass, Panel } from "@/components/platform/ui"
import { linkHackatime } from "@/lib/auth-client"
import { cx } from "@/lib/cx"
import { messageOf } from "@/lib/errors"
import { fmtDate, fmtHours } from "@/lib/projects"
import { rpc, rpcErrorCode } from "@/lib/rpc/client"
import { formatAgoMs } from "@/lib/time"
import type { Phase } from "@/lib/types"

const LinkSchema = z.object({
	cachedAt: z.string().nullable(),
	hackatimeProject: z.string(),
	hours: z.number(),
	hoursApproved: z.number().nullable(),
	id: z.string(),
	lastFetchError: z.string().nullable(),
	/** A reviewer has set hours on it, shown or not yet, so it cannot be unlinked. */
	locked: z.boolean(),
	phase: z.enum(["DESIGN", "BUILD"]),
	// Null until the first successful sync: "not synced yet", not 0h.
	trackedSeconds: z.number().nullable(),
})
type Link = z.infer<typeof LinkSchema>

type Account =
	| { state: "loading" }
	| { state: "unlinked" }
	| {
			state: "linked"
			projects: { name: string; totalSeconds: number }[]
			/** Hackatime could not be read at all, as opposed to there genuinely being nothing to pick. */
			unavailable: boolean
			/** The week window the picker's prices were counted in, when the phase has one. */
			window: { from: string; to: string } | null
	  }
	| { state: "error" }

const LinkPageSchema = z.object({ links: z.array(LinkSchema) })
const HackatimeProjectsSchema = z.object({
	projects: z.array(z.object({ name: z.string(), totalSeconds: z.number() })),
	unavailable: z.boolean(),
	window: z.object({ from: z.string(), to: z.string() }).nullable(),
})

/**
 * Hours that came from the editor rather than the journal.
 *
 * Firmware and CAD scripting are tracked by Hackatime, and a link here is what folds that time into the week – the trail reads it back as off-book hours on the next snapshot, which is why every change ends in a refresh rather than a local patch. The journal is still the evidence; this is only the clock.
 *
 * A link a reviewer has already put hours on cannot be removed: those hours are part of a decision, and the route refuses it, so the button does too.
 */
export function HackatimeLinks({
	defaultPhase,
	phases,
	projectId,
}: {
	/** The week the panel opens on: the one still taking hours. */
	defaultPhase: Phase
	/** Every week the maker can link into. A season project has both; a warm-up has its one. */
	phases: Phase[]
	projectId: string
}) {
	const router = useRouter()
	const [phase, setPhase] = useState<Phase>(defaultPhase)
	const [links, setLinks] = useState<Link[] | null>(null)
	const [account, setAccount] = useState<Account>({ state: "loading" })
	const [picked, setPicked] = useState("")
	const [busy, setBusy] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	// When the links were read, so "updated … ago" is measured from the fetch rather than by calling Date.now() during render.
	const [loadedAt, setLoadedAt] = useState(0)
	const apiPhase = phase === "build" ? "BUILD" : "DESIGN"

	// Only the latest load may set state: one for the other week can land after its tab was left, and would price this week's list in that week's hours.
	const loadSeq = useRef(0)
	const load = useCallback(async () => {
		const seq = ++loadSeq.current
		try {
			const page = LinkPageSchema.parse(await rpc.projects.listHackatimeLinks({ id: projectId }))
			if (seq !== loadSeq.current) return
			setLinks(page.links)
			setLoadedAt(Date.now())
		} catch (err) {
			if (seq !== loadSeq.current) return
			if (!rpcErrorCode(err)) {
				// The request never produced a response at all (offline, DNS, abort). Both reads are unusable, so fail visibly with a retry rather than leaving the panel on "checking hackatime…" forever.
				console.error("[hackatime] failed to load links/account:", err)
				setLinks([])
				setAccount({ state: "error" })
				setError("Could not reach Hackatime. Check your connection and try again.")
				return
			}
			setError(messageOf(err))
			setLinks([])
		}
		try {
			const { projects, unavailable, window } = HackatimeProjectsSchema.parse(
				await rpc.projects.listHackatimeProjects({ phase: apiPhase, projectId }),
			)
			if (seq !== loadSeq.current) return
			setAccount({ projects, state: "linked", unavailable, window })
		} catch (err) {
			if (seq !== loadSeq.current) return
			const code = rpcErrorCode(err)
			if (code === "HACKATIME_NOT_LINKED") setAccount({ state: "unlinked" })
			else if (code) {
				setAccount({ projects: [], state: "linked", unavailable: true, window: null })
				setError(messageOf(err))
			} else {
				console.error("[hackatime] failed to load links/account:", err)
				setLinks([])
				setAccount({ state: "error" })
				setError("Could not reach Hackatime. Check your connection and try again.")
			}
		}
	}, [apiPhase, projectId])

	/** Retry after a total load failure: show the spinner again, then re-fetch. */
	const retry = useCallback(() => {
		setError(null)
		setLinks(null)
		setAccount({ state: "loading" })
		void load()
	}, [load])

	useEffect(() => {
		// fetching on mount
		// oxlint-disable-next-line react/set-state-in-effect -- load only sets state after its await; the rule does not follow calls into async functions
		void load()
	}, [load])

	async function run(key: string, fn: () => Promise<void>) {
		setBusy(key)
		setError(null)
		try {
			await fn()
			await load()
			router.refresh()
		} catch (err) {
			setError(messageOf(err))
		} finally {
			setBusy(null)
		}
	}

	const link = () =>
		run("link", async () => {
			await rpc.projects.linkHackatimeProject({ hackatimeProject: picked, id: projectId, phase: apiPhase })
			setPicked("")
		})

	const unlink = (id: string) =>
		run(id, async () => {
			await rpc.projects.unlinkHackatimeProject({ id: projectId, linkId: id })
		})

	const sync = (id: string) =>
		run(`sync-${id}`, async () => {
			await rpc.projects.refreshHackatimeLink({ id: projectId, linkId: id })
		})

	// Names linked to this phase are taken on this tab. The other phase may carry the same project, counting its own week, so its tab still offers the name – priced for that week by the picker fetch above.
	const linkedNames = new Set((links ?? []).filter(l => l.phase === apiPhase).map(l => l.hackatimeProject))
	const available = account.state === "linked" ? account.projects.filter(p => !linkedNames.has(p.name)) : []
	const shownLinks = (links ?? []).filter(l => l.phase === apiPhase)

	return (
		<>
			<h2 className="label mt-8 mb-3 text-violet-deep">Hackatime</h2>
			<Panel className="bg-paper px-5 py-5 sm:px-6" radius={18} tone="line">
				<p className="max-w-[62ch] text-[0.9rem] leading-snug text-navy-soft">
					Code hours count too: link the Hackatime project you wrote them in.
				</p>
				{account.state === "linked" && (
					<p className="hand mt-2 text-[0.84rem] text-navy-soft">
						Syncs every ~15 minutes – or use Sync now after a coding session.
					</p>
				)}

				{phases.length > 1 && (
					<div className="mt-4 flex flex-wrap items-center gap-2">
						{phases.map(option => (
							<Button
								aria-pressed={phase === option}
								disabled={busy !== null}
								key={option}
								onClick={() => {
									setPicked("")
									setPhase(option)
								}}
								size="sm"
								variant={phase === option ? "teal" : "outline"}
							>
								{option === "build" ? "Build week" : "Design week"}
							</Button>
						))}
					</div>
				)}

				{error && account.state !== "error" && (
					<p
						className="mt-4 flex items-start gap-2 rounded-xl bg-coral/10 px-3.5 py-2.5 text-[0.85rem] font-semibold text-coral-dark"
						role="alert"
					>
						<IconWarning className="mt-0.5 shrink-0 text-base" /> {error}
					</p>
				)}

				{links === null || account.state === "loading" ? (
					<p aria-live="polite" className="hand mt-4 text-[0.84rem] text-navy-soft">
						checking hackatime…
					</p>
				) : account.state === "error" ? (
					<div className="mt-4 flex flex-wrap items-center gap-3">
						<Button disabled={busy !== null} onClick={retry} variant="outline">
							Try again
						</Button>
						<span className="hand text-[0.84rem] text-coral-deep" role="alert">
							{error ?? "Hackatime could not be loaded."}
						</span>
					</div>
				) : (
					<>
						{shownLinks.length > 0 && (
							<ul className="mt-4 grid gap-2">
								{shownLinks.map(l => (
									<li
										className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-cream px-3.5 py-2.5"
										key={l.id}
									>
										<span className="min-w-0 flex-1 truncate font-bold text-navy">{l.hackatimeProject}</span>
										<span className="hand inline-flex items-center gap-1.5 text-[0.84rem] text-teal-ink tabular-nums">
											<IconClock className="text-sm" />{" "}
											{l.trackedSeconds === null && l.hoursApproved === null
												? "not synced yet"
												: `${fmtHours(l.hours)}${l.hoursApproved === null ? "" : " approved"}`}
										</span>
										{l.cachedAt && (
											<span className="hand text-[0.78rem] text-navy-soft">
												updated {formatAgoMs(loadedAt - Date.parse(l.cachedAt))} ago
											</span>
										)}
										{l.lastFetchError && (
											<span className="hand basis-full text-[0.78rem] text-coral-deep">
												last sync failed: {l.lastFetchError}
											</span>
										)}
										<Button
											aria-label={`Sync ${l.hackatimeProject} now`}
											disabled={busy !== null}
											onClick={() => void sync(l.id)}
											size="sm"
											variant="ghost"
										>
											{busy === `sync-${l.id}` ? "Syncing…" : "Sync now"}
										</Button>
										<Button
											aria-label={`Unlink ${l.hackatimeProject}`}
											disabled={busy !== null || l.locked}
											onClick={() => void unlink(l.id)}
											size="sm"
											title={l.locked ? "A reviewer has set hours on this link, so it stays" : undefined}
											variant="ghost"
										>
											<IconX className="text-sm" /> {busy === l.id ? "Unlinking…" : "Unlink"}
										</Button>
									</li>
								))}
							</ul>
						)}

						{account.state === "unlinked" ? (
							<div className="mt-4 flex flex-wrap items-center gap-3">
								<Button
									disabled={busy !== null}
									onClick={() =>
										void run("account", async () => {
											await linkHackatime(`/projects/${projectId}`)
										})
									}
									variant="teal"
								>
									{busy === "account" ? "Redirecting…" : "Connect Hackatime"}
								</Button>
								<span className="hand text-[0.84rem] text-navy-soft">optional, and only matters for code hours.</span>
							</div>
						) : (
							<div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
								<label className="sr-only" htmlFor={`hackatime-${projectId}`}>
									Hackatime project
								</label>
								<select
									className={cx(inputClass, "min-w-0 flex-1 py-2.5 disabled:text-navy-soft")}
									disabled={available.length === 0 || busy !== null}
									id={`hackatime-${projectId}`}
									onChange={e => setPicked(e.target.value)}
									value={picked}
								>
									<option value="">
										{available.length === 0
											? account.state === "linked" && account.unavailable
												? "Couldn't reach Hackatime right now"
												: "No other Hackatime projects yet"
											: "Pick a Hackatime project…"}
									</option>
									{available.map(p => (
										<option key={p.name} value={p.name}>
											{p.name} · {fmtHours(p.totalSeconds / 3600)}
										</option>
									))}
								</select>
								<Button disabled={!picked || busy !== null} onClick={() => void link()} variant="outline">
									<IconPlus className="text-sm" /> {busy === "link" ? "Linking…" : "Link project"}
								</Button>
							</div>
						)}
						{account.state === "linked" && account.window && (
							<p className="hand mt-2 text-[0.84rem] text-navy-soft">
								Counts {fmtDate(Date.parse(account.window.from))} – {fmtDate(Date.parse(account.window.to))} for this
								week.
							</p>
						)}
					</>
				)}
			</Panel>
		</>
	)
}
