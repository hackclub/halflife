"use client"

import { type DragEvent, useEffect, useRef, useState } from "react"
import { isVideoUrl } from "@/components/review/format"
import { IMAGE_ACCEPT } from "@/lib/uploads/image-accept"
import { uploadFile } from "@/lib/use-handoff"

export const sameList = (a: readonly string[], b: readonly string[]): boolean =>
	a.length === b.length && a.every((value, i) => value === b[i])

function Thumb({ url }: { url: string }) {
	return isVideoUrl(url) ? (
		<video muted playsInline preload="metadata" src={url} />
	) : (
		<img alt="" draggable={false} src={url} />
	)
}

type Drag = { from: "picked"; index: number } | { from: "option"; url: string }

/** Whether a drag carries files from the computer, rather than a thumbnail from the picker. */
const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files")

/**
 * Fabricate's screenshot picker: the chosen screenshots in order, the first being the cover, reordered by dragging or the arrows, and the rest of the project's images to pick from.
 *
 * An admin can add their own images too, from the upload tile or by dropping files anywhere on the picker. Each goes into the next free slot, or into the pool once the slots are full.
 */
export function ScreenshotPicker({
	generated,
	max,
	onChange,
	options,
	previews,
	value,
}: {
	generated: string[]
	max: number
	onChange(urls: string[]): void
	options: string[]
	/** A link to show in place of a screenshot's own, when that one will not load in the browser. */
	previews: { [url: string]: string }
	value: string[]
}) {
	const [drag, setDrag] = useState<Drag | null>(null)
	const [over, setOver] = useState<number | null>(null)
	const [added, setAdded] = useState<string[]>([])
	const [uploading, setUploading] = useState(0)
	const [uploadError, setUploadError] = useState<string | null>(null)
	const [dropping, setDropping] = useState(false)
	const input = useRef<HTMLInputElement>(null)
	// The picks as they are now: an upload takes seconds, and the admin can reorder or remove meanwhile.
	const latest = useRef(value)
	useEffect(() => {
		latest.current = value
	}, [value])
	const pool = [...new Set([...options, ...added])].filter(url => !value.includes(url))
	const full = value.length >= max

	async function upload(files: FileList | null): Promise<void> {
		const images = Array.from(files ?? []).filter(file => IMAGE_ACCEPT.split(",").includes(file.type))
		if (images.length === 0) {
			if (files?.length) setUploadError("Only PNG, JPEG, WebP or GIF images can be added.")
			return
		}
		setUploadError(null)
		setUploading(count => count + images.length)
		// One at a time, as the journal does: parallel uploads share one uplink and each one stretches past the edge's timeout.
		for (const file of images) {
			try {
				const { url } = await uploadFile(file, "sessions")
				if (!url) throw new Error("Uploads have no public URL on this deployment.")
				setAdded(current => [...current, url])
				if (latest.current.length < max && !latest.current.includes(url)) {
					latest.current = [...latest.current, url]
					onChange(latest.current)
				}
			} catch (err) {
				setUploadError(`${file.name}: ${err instanceof Error ? err.message : "upload failed"}`)
			}
			setUploading(count => count - 1)
		}
	}

	function move(from: number, to: number): void {
		if (to < 0 || to >= value.length || from === to) return
		const next = [...value]
		const [url] = next.splice(from, 1)
		if (url !== undefined) next.splice(to, 0, url)
		onChange(next)
	}

	function place(url: string, at: number): void {
		const next = [...value]
		if (full) next[Math.min(at, next.length - 1)] = url
		else next.splice(at, 0, url)
		onChange(next)
	}

	function endDrag(): void {
		setDrag(null)
		setOver(null)
	}

	function drop(at: number): void {
		if (!drag) return
		if (drag.from === "picked") move(drag.index, Math.min(at, value.length - 1))
		else place(drag.url, at)
		endDrag()
	}

	const slot = (i: number) => ({
		onDragLeave: () => setOver(current => (current === i ? null : current)),
		onDragOver: (e: DragEvent) => {
			if (!drag) return
			e.preventDefault()
			setOver(i)
		},
		onDrop: (e: DragEvent) => {
			e.preventDefault()
			drop(i)
		},
	})

	return (
		<fieldset
			aria-label="Screenshots"
			className={["shot-picker", dropping ? "is-dropping" : ""].filter(Boolean).join(" ")}
			onDragLeave={e => {
				if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDropping(false)
			}}
			onDragOver={e => {
				if (drag || !hasFiles(e)) return
				e.preventDefault()
				setDropping(true)
			}}
			onDrop={e => {
				if (drag || !hasFiles(e)) return
				e.preventDefault()
				setDropping(false)
				void upload(e.dataTransfer.files)
			}}
		>
			<ol className="shot-picker__picked">
				{value.map((url, i) => (
					<li
						className={["shot-picker__slot", over === i ? "is-over" : ""].filter(Boolean).join(" ")}
						draggable
						key={url}
						onDragEnd={endDrag}
						onDragStart={() => setDrag({ from: "picked", index: i })}
						{...slot(i)}
					>
						<a className="shot-picker__image" href={previews[url] ?? url} rel="noopener noreferrer" target="_blank">
							<Thumb url={previews[url] ?? url} />
						</a>
						<div className="shot-picker__bar">
							<span>{i === 0 ? "Cover" : i + 1}</span>
							<button aria-label="Move earlier" disabled={i === 0} onClick={() => move(i, i - 1)} type="button">
								←
							</button>
							<button
								aria-label="Move later"
								disabled={i === value.length - 1}
								onClick={() => move(i, i + 1)}
								type="button"
							>
								→
							</button>
							<button aria-label="Remove" onClick={() => onChange(value.filter(other => other !== url))} type="button">
								×
							</button>
						</div>
					</li>
				))}
				{full ? null : (
					<li
						className={["shot-picker__slot shot-picker__slot--empty", over === value.length ? "is-over" : ""]
							.filter(Boolean)
							.join(" ")}
						{...slot(value.length)}
					>
						<button onClick={() => input.current?.click()} type="button">
							{value.length === 0 ? "Pick a screenshot" : `Add one (${value.length}/${max})`}
						</button>
					</li>
				)}
			</ol>
			<div className="shot-picker__more">
				<p className="field__hint">
					Drag to reorder, or drop an image onto a slot to swap it in. Click one to add it, or drop image files here to
					upload your own.
					{sameList(value, generated) ? null : (
						<>
							{" "}
							<button className="unified__reset" onClick={() => onChange(generated)} type="button">
								Reset to generated
							</button>
						</>
					)}
				</p>
				{uploadError ? <p className="field__error">{uploadError}</p> : null}
				<div className="shot-picker__pool">
					<button
						className="btn btn--outline shot-picker__upload"
						disabled={uploading > 0}
						onClick={() => input.current?.click()}
						type="button"
					>
						{uploading > 0 ? `Uploading ${uploading}…` : "Upload images"}
					</button>
					<input
						accept={IMAGE_ACCEPT}
						hidden
						multiple
						onChange={e => {
							void upload(e.currentTarget.files)
							e.currentTarget.value = ""
						}}
						ref={input}
						type="file"
					/>
					{pool.map(url => (
						<button
							className="shot-picker__option"
							draggable
							key={url}
							onClick={() => {
								if (!full) onChange([...value, url])
							}}
							onDragEnd={endDrag}
							onDragStart={() => setDrag({ from: "option", url })}
							title={full ? "Drag onto a slot to swap it in" : "Add"}
							type="button"
						>
							<Thumb url={previews[url] ?? url} />
						</button>
					))}
				</div>
			</div>
		</fieldset>
	)
}
