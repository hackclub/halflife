"use client"

import type { Route } from "next"
import Link from "next/link"
import { type ReactNode, useRef, useState } from "react"
import { WeekPainting } from "@/components/platform/art"
import { IconArrowRight, IconCamera, IconChevronLeft, IconClock } from "@/components/platform/icons"
import { ProjectThumb } from "@/components/platform/ProjectThumb"
import { UploadProgress } from "@/components/platform/UploadProgress"
import { Button, Chip } from "@/components/platform/ui"
import { messageOf } from "@/lib/errors"
import { fmtDate, fmtHours } from "@/lib/projects"
import { displayRepo } from "@/lib/repo"
import { useStore } from "@/lib/store"
import type { ProjectThumbnail } from "@/lib/thumbnail"
import { IMAGE_ACCEPT } from "@/lib/uploads/image-accept"
import { uploadFile } from "@/lib/use-handoff"

/**
 * The way back off a project page, to the list it was opened from.
 */
export function ProjectBackLink<R extends string>({ href, label }: Readonly<{ href: Route<R>; label: string }>) {
	return (
		<Link
			className="label inline-flex items-center gap-1.5 text-navy-soft transition-colors hover:text-navy"
			href={href}
		>
			<IconChevronLeft className="text-base" /> {label}
		</Link>
	)
}

/**
 * The way from this project to the row that manages it in the staff console.
 *
 * The address is the projects directory filtered by project id, which `q` matches exactly, so the list opens on this one project – the same link the dispute and audit pages already use, with unstarted rows included because a project can be started by a description or a hand-in before the naming stamp the directory filters on has landed.
 * The server offers it only to a viewer holding `VIEW_USERS`, the permission that page itself requires, so a participant never sees a link that would refuse them.
 */
export function ProjectAdminLink({ projectId }: Readonly<{ projectId: string }>) {
	return (
		<Link
			className="label inline-flex items-center gap-1.5 text-navy-soft transition-colors hover:text-navy"
			href={`/admin/projects?q=${encodeURIComponent(projectId)}&unstarted=1`}
		>
			Admin panel <IconArrowRight className="text-base" />
		</Link>
	)
}

/**
 * The project's facts under its name: how much work is on it, which week it belongs to, and where its repo lives.
 *
 * The owner's page and someone else's show the same facts; only the optional started date and tier are the owner's own.
 */
export function ProjectFacts({
	hours,
	entries,
	theme,
	weekId,
	buildWeekId,
	warmup,
	repo,
	startedAt,
	tier,
	starter,
}: Readonly<{
	hours: number
	entries: number
	theme: string
	weekId: number
	buildWeekId: number
	warmup: boolean
	repo: string | null
	startedAt?: number
	tier?: number
	starter?: boolean
}>) {
	return (
		<div className="hand mt-4 grid gap-1 text-[0.84rem] text-navy-soft tabular-nums">
			<p className="flex flex-wrap items-center gap-x-2">
				<span className="inline-flex items-center gap-1.5 text-teal-ink">
					<IconClock className="text-sm" /> {fmtHours(hours)} logged
				</span>
				<Dot />
				<span>{entries === 1 ? "1 entry" : `${entries} entries`}</span>
				{startedAt ? (
					<>
						<Dot />
						<span>started {fmtDate(startedAt)}</span>
					</>
				) : null}
			</p>
			<p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
				<Chip tone="muted">{warmup ? "Warm Up" : theme}</Chip>
				{tier === undefined ? null : (
					<Chip tone="violet">
						Tier {tier}
						{starter ? " · starter" : ""}
					</Chip>
				)}
				{warmup ? null : (
					<span>
						weeks {weekId} &amp; {buildWeekId}
					</span>
				)}
				{repo ? (
					<>
						<Dot />
						<a
							className="min-w-0 truncate text-navy underline decoration-line-strong decoration-dashed underline-offset-4 transition-colors hover:decoration-violet"
							href={repo}
							rel="noopener noreferrer"
							target="_blank"
							title={repo}
						>
							{displayRepo(repo)}
						</a>
					</>
				) : null}
			</p>
		</div>
	)
}

function Dot() {
	return (
		<span aria-hidden="true" className="text-navy-faint">
			·
		</span>
	)
}

/** A titled section of a project page, with an optional note on the right of its heading. */
export function ProjectSection({
	title,
	aside,
	children,
	id,
}: Readonly<{ title: string; aside?: ReactNode; children: ReactNode; id: string }>) {
	return (
		<section aria-labelledby={id} className="mt-8">
			<div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
				<h2 className="label text-violet-deep" id={id}>
					{title}
				</h2>
				{aside}
			</div>
			{children}
		</section>
	)
}

/**
 * The project's thumbnail – what its card and the review queue show.
 *
 * Until one is uploaded the newest picture in the journal stands in, and before there is one of those, the week's own scene on the week's colour, so an empty project still looks like the week it belongs to rather than a grey box. Changing it is one button on the image itself: pick a file, it uploads, the page re-reads.
 *
 * It is offered whatever state the project is in. A cover is what a card shows rather than a claim about the work, so it stays the maker's to change after hand-in and after a decision, when every other detail is final; a phase under review is no exception, and the picture on its Airtable row is updated with it.
 */
export function CoverImage({
	projectId,
	url,
	fallback,
	theme,
	accent,
}: {
	projectId: string
	/** The one the maker chose. */
	url: string | null
	/** What stands in until they choose one: a journal image, then a reel frame. */
	fallback: ProjectThumbnail | null
	theme: string
	accent: string
}) {
	const shown: ProjectThumbnail | null = url ? { kind: "image", url } : fallback
	const { updateProject } = useStore()
	const input = useRef<HTMLInputElement>(null)
	const [busy, setBusy] = useState(false)
	// How much of a new thumbnail has gone up; null when none is uploading.
	const [progress, setProgress] = useState<number | null>(null)
	const [uploading, setUploading] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function pick(file: File | undefined) {
		if (!file) return
		// The input's `accept` is advisory: a renamed file picked on purpose sails through it and fails confusingly at the upload.
		if (!file.type.startsWith("image/")) {
			setError("That file is not an image. Pick a PNG or JPEG.")
			if (input.current) input.current.value = ""
			return
		}
		setBusy(true)
		setUploading(true)
		setProgress(null)
		setError(null)
		try {
			const { objectKey } = await uploadFile(file, "covers", setProgress)
			const refused = await updateProject(projectId, { coverImageKey: objectKey })
			if (refused) setError(refused)
		} catch (err) {
			setError(messageOf(err))
		} finally {
			setBusy(false)
			setUploading(false)
			if (input.current) input.current.value = ""
		}
	}

	async function clear() {
		setBusy(true)
		setError(null)
		const refused = await updateProject(projectId, { coverImageKey: null })
		if (refused) setError(refused)
		setBusy(false)
	}

	return (
		<div>
			<div
				className="relative grid aspect-21/9 place-items-center overflow-hidden rounded-2xl @3xl:aspect-4/3"
				style={{ background: shown ? "var(--color-navy)" : accent }}
			>
				{shown ? (
					<ProjectThumb className="absolute inset-0 size-full" thumb={shown} />
				) : (
					<WeekPainting
						alt=""
						className="sticker-shadow aspect-square h-[82%] max-w-full"
						sizes="(min-width: 768px) 360px, 50vw"
						theme={theme}
					/>
				)}
				{!url && fallback && (
					<div className="absolute inset-x-0 bottom-0 bg-navy/65 px-3 py-2">
						<p className="text-[0.74rem] font-semibold leading-snug text-white">
							No cover image set yet. This picture is a stand-in from your work.
						</p>
					</div>
				)}
				{/* The bar sits on the picture it is replacing, where the eye already is, on a veil dark enough to read over any thumbnail. */}
				{uploading && (
					<div className="absolute inset-0 grid items-end bg-navy/45 p-3">
						<div className="rounded-xl bg-white/95 px-3 py-2">
							<UploadProgress name="New cover image" progress={progress} />
						</div>
					</div>
				)}
				{busy && !uploading && (
					<span className="hand absolute inset-0 grid place-items-center bg-navy/55 text-[0.9rem] text-white">
						saving…
					</span>
				)}
			</div>

			<div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
				<input
					accept={IMAGE_ACCEPT}
					aria-hidden="true"
					className="sr-only"
					onChange={e => void pick(e.target.files?.[0])}
					ref={input}
					tabIndex={-1}
					type="file"
				/>
				<Button className="-ml-3.5" disabled={busy} onClick={() => input.current?.click()} size="sm" variant="ghost">
					<IconCamera className="text-base" /> {url ? "Change cover image" : "Add a cover image"}
				</Button>
				{url && (
					<button
						className="hand text-[0.8rem] text-navy-soft underline decoration-dashed underline-offset-4 hover:text-coral-deep"
						disabled={busy}
						onClick={() => void clear()}
						type="button"
					>
						remove
					</button>
				)}
			</div>
			<p className="hand mt-1 text-[0.8rem] leading-snug text-navy-soft">
				Your cover has to be a photo or screenshot of the project itself: the first thing a reviewer sees, so not a logo
				or a stock photo.
			</p>
			{error && (
				<p className="mt-1 text-[0.8rem] font-semibold text-coral-deep" role="alert">
					{error}
				</p>
			)}
		</div>
	)
}
