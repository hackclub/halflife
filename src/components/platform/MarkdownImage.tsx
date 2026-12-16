"use client"

import { useEffect, useRef, useState } from "react"
import { IconCamera, IconWarning } from "@/components/platform/icons"

interface MarkdownImageProps {
	alt: string
	src: string
}

/** A Markdown picture that turns into a readable notice when its file cannot be loaded, instead of a broken image with only the browser's alt text. */
export function MarkdownImage({ alt, src }: MarkdownImageProps) {
	const [unavailable, setUnavailable] = useState(false)
	const image = useRef<HTMLImageElement>(null)

	// A server-rendered image can finish failing before hydration attaches onError, so check once on mount too.
	useEffect(() => {
		const element = image.current
		if (element?.complete && element.naturalWidth === 0) setUnavailable(true)
	}, [])

	if (unavailable)
		return (
			<span
				aria-label={alt ? `Image unavailable: ${alt}` : "Image unavailable"}
				className="my-1 flex max-w-md items-center gap-3 rounded-xl border-2 border-dashed border-line-strong bg-violet-pale/45 px-3.5 py-3 text-navy-soft"
				role="img"
			>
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
				</span>
			</span>
		)

	return (
		<img
			alt={alt}
			className="my-1 block max-w-full rounded-xl border-2 border-line"
			loading="lazy"
			onError={() => setUnavailable(true)}
			ref={image}
			src={src}
		/>
	)
}
