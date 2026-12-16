"use client"

import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { IconCamera, IconUpload, IconWarning } from "@/components/platform/icons"
import { rpc, rpcErrorMessage } from "@/lib/rpc/client"
import { IMAGE_ACCEPT } from "@/lib/uploads/image-accept"
import { uploadFile } from "@/lib/use-handoff"

/** The owned journal entry a broken image belongs to. */
export interface ImageRepairContext {
	projectId: string
	sessionId: string
}

interface MarkdownImageProps {
	alt: string
	repair?: ImageRepairContext & { oldSrc: string }
	src: string
}

/** A Markdown picture that turns into a readable notice when its file cannot be loaded, instead of a broken image with only the browser's alt text. */
export function MarkdownImage({ alt, repair, src }: MarkdownImageProps) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null)
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const image = useRef<HTMLImageElement>(null)
	const picker = useRef<HTMLInputElement>(null)
	const router = useRouter()
	const unavailable = failedSrc === src

	// A server-rendered image can finish failing before hydration attaches onError, so check once on mount too.
	useEffect(() => {
		const element = image.current
		if (element?.complete && element.naturalWidth === 0) setFailedSrc(src)
	}, [src])

	async function replaceImage(file: File | undefined): Promise<void> {
		if (!file || !repair || busy) return
		setBusy(true)
		setError(null)
		try {
			const { objectKey } = await uploadFile(file, "sessions")
			await rpc.projects.replaceMissingImage({
				id: repair.projectId,
				newObjectKey: objectKey,
				oldSrc: repair.oldSrc,
				sessionId: repair.sessionId,
			})
			setFailedSrc(null)
			router.refresh()
		} catch (err) {
			setError(rpcErrorMessage(err, "That image did not upload"))
		} finally {
			setBusy(false)
		}
	}

	if (unavailable) {
		const className =
			"my-1 flex max-w-md flex-wrap items-center gap-3 rounded-xl border-2 border-dashed border-line-strong bg-violet-pale/45 px-3.5 py-3 text-navy-soft"
		const body = (
			<>
				<span
					aria-hidden="true"
					className="relative grid size-10 shrink-0 place-items-center rounded-lg bg-white/80 text-violet-deep"
				>
					<IconCamera className="text-[1.35rem]" />
					<span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-gold-pale text-[0.65rem] text-gold-ink">
						<IconWarning />
					</span>
				</span>
				<span className="min-w-0">
					<span className="block text-[0.86rem] font-bold text-navy">Image unavailable</span>
					<span className="hand block text-[0.82rem] leading-snug text-navy-soft">
						{alt ? `“${alt}”` : "This picture couldn't be loaded."}
					</span>
					{repair ? (
						<span className="mt-2 flex flex-wrap items-center gap-2">
							<button
								aria-label={alt ? `Replace unavailable image: ${alt}` : "Replace unavailable image"}
								className="inline-flex items-center gap-1.5 rounded-lg border-2 border-field bg-white px-2.5 py-1 text-[0.78rem] font-semibold text-navy transition-colors hover:border-violet hover:text-violet-deep disabled:cursor-wait disabled:opacity-60"
								disabled={busy}
								onClick={() => picker.current?.click()}
								type="button"
							>
								<IconUpload className="text-sm" />
								{busy ? "Uploading…" : "Replace image"}
							</button>
							{error ? (
								<span className="text-[0.78rem] font-semibold text-coral-deep" role="alert">
									{error}
								</span>
							) : null}
						</span>
					) : null}
				</span>
				{repair ? (
					<input
						accept={IMAGE_ACCEPT}
						aria-hidden="true"
						className="sr-only"
						onChange={event => {
							const file = event.target.files?.[0]
							event.target.value = ""
							void replaceImage(file)
						}}
						ref={picker}
						tabIndex={-1}
						type="file"
					/>
				) : null}
			</>
		)
		if (repair) return <span className={className}>{body}</span>
		return (
			<span aria-label={alt ? `Image unavailable: ${alt}` : "Image unavailable"} className={className} role="img">
				{body}
			</span>
		)
	}

	return (
		<img
			alt={alt}
			className="my-1 block max-w-full rounded-xl border-2 border-line"
			loading="lazy"
			onError={() => setFailedSrc(src)}
			ref={image}
			src={src}
		/>
	)
}
