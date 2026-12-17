"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { z } from "zod"
import { IconCheck, IconCoin, IconUpload, IconWarning, IconX } from "@/components/platform/icons"
import { Button, buttonClass } from "@/components/platform/ui"
import { errorMessage } from "@/lib/api-error"
import { cx } from "@/lib/cx"
import type { RecoveryFileResult, RecoveryOutcome } from "@/lib/journal-recovery"
import { jsonOrNull } from "@/lib/unknown"

const OUTCOME_LABEL: { [_ in RecoveryOutcome]: string } = {
	already: "Already there",
	failed: "Couldn't save",
	restored: "Put back in its journal",
	saved: "Saved to your uploads",
	skipped: "Not saved",
}

const OUTCOME_CLASS: { [_ in RecoveryOutcome]: string } = {
	already: "text-navy-faint",
	failed: "text-coral-deep",
	restored: "text-teal-ink",
	saved: "text-sky-ink",
	skipped: "text-gold-ink",
}

interface ZipResults {
	files: RecoveryFileResult[]
	zip: string
}

const recoveryResponseSchema = z.object({
	bannerGranted: z.boolean(),
	bonusCoinAwarded: z.boolean(),
	coinsAwarded: z.number(),
	files: z.array(
		z.object({
			destinations: z.array(z.string()),
			hash: z.string().nullable(),
			name: z.string(),
			projects: z.array(z.string()),
			reason: z.string().nullable(),
			status: z.enum(["restored", "saved", "already", "skipped", "failed"]),
		}),
	),
	stillMissingForYou: z.number().nullable(),
})

/** Read a recovery response, or throw the server's own refusal in words a maker can act on. */
async function uploadRecoveryZip(file: File): Promise<{
	bannerGranted: boolean
	bonusCoinAwarded: boolean
	coinsAwarded: number
	files: RecoveryFileResult[]
	stillMissingForYou: number | null
}> {
	const form = new FormData()
	form.append("file", file)
	const res = await fetch("/api/journal-recovery", { body: form, method: "POST" })
	const payload: unknown = await jsonOrNull(res)
	if (!res.ok) throw new Error(errorMessage(payload, `That zip did not upload (${res.status})`))
	const parsed = recoveryResponseSchema.safeParse(payload)
	if (!parsed.success) throw new Error("That zip did not upload. Try again")
	return parsed.data
}

// The server cap for one recovery zip (lib/journal-recovery's MAX_RECOVERY_ZIP_BYTES), duplicated here so the page does not bundle the server's zip code just to check a size.
const MAX_RECOVERY_ZIP_BYTES = 100 * 1024 * 1024

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`
	return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`
}

/**
 * The recovery zip dropzone: pick (or drop) the zip the recovery tool made, and each verified picture is bucketed back where its journal looks for it.
 *
 * Results are reported file by file, in the zip's own names, because a recovery is handled at a kitchen table: a picture that could not be saved says why, next to the ones that could, and nothing has to be re-run to learn which is which.
 */
export function SaveJournalImagesForm({ initialMissing }: { initialMissing: number }) {
	const router = useRouter()
	const [zips, setZips] = useState<File[]>([])
	const [dragging, setDragging] = useState(false)
	const [busy, setBusy] = useState(false)
	const [progress, setProgress] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [results, setResults] = useState<ZipResults[]>([])
	const [bonusAwarded, setBonusAwarded] = useState(false)
	const [coinsAwarded, setCoinsAwarded] = useState(0)
	const [bannerGranted, setBannerGranted] = useState(false)
	// The count the last upload reported, against the server count it was reported under: a refresh brings a new server count, and that takes over again.
	const [reportedMissing, setReportedMissing] = useState<{ at: number; value: number } | null>(null)
	const stillMissing = reportedMissing && reportedMissing.at === initialMissing ? reportedMissing.value : initialMissing

	function choose(files: FileList | File[] | null): void {
		if (!files) return
		const picked = [...files]
		const zipped = picked.filter(file => /\.zip$/i.test(file.name))
		const accepted = zipped.filter(file => file.size <= MAX_RECOVERY_ZIP_BYTES)
		const oversize = zipped.find(file => file.size > MAX_RECOVERY_ZIP_BYTES)
		if (oversize) {
			setError(`That zip is ${formatBytes(oversize.size)} – recovery zips over 100 MB can't be saved back`)
			if (accepted.length === 0) return
		} else if (zipped.length === picked.length) setError(null)
		else if (zipped.length === 0) {
			setError("Only zip files can be saved back – drop the zip the recovery tool made, not the pictures one by one")

			return
		} else
			setError("Only zip files can be saved back – drop the zip the recovery tool made, not the pictures one by one")

		setZips(current => [...current, ...accepted])
	}

	async function saveBack(): Promise<void> {
		if (zips.length === 0 || busy) return
		setBusy(true)
		setError(null)
		setResults([])
		setBonusAwarded(false)
		setCoinsAwarded(0)
		setBannerGranted(false)
		const collected: ZipResults[] = []
		try {
			for (const [index, zip] of zips.entries()) {
				setProgress(zips.length > 1 ? `Saving back zip ${index + 1} of ${zips.length}…` : "Saving your pictures back…")
				const outcome = await uploadRecoveryZip(zip)
				collected.push({ files: outcome.files, zip: zip.name })
				if (outcome.bonusCoinAwarded) setBonusAwarded(true)
				setCoinsAwarded(current => current + outcome.coinsAwarded)
				if (outcome.bannerGranted) setBannerGranted(true)
				if (outcome.stillMissingForYou !== null)
					setReportedMissing({ at: initialMissing, value: outcome.stillMissingForYou })
			}
			setResults(collected)
			setZips([])
			router.refresh()
		} catch (err) {
			setResults(collected)

			if (err instanceof TypeError)
				setError("That upload didn't reach the server. Check your connection and try again.")
			else setError(err instanceof Error ? err.message : "Those zips did not upload. Try again")
		} finally {
			setBusy(false)
			setProgress(null)
		}
	}

	const perTenCoins = coinsAwarded - (bonusAwarded ? 1 : 0)
	const coinLine =
		perTenCoins === 1
			? "That's ten pictures saved back – 1 coin earned."
			: perTenCoins > 1
				? `${perTenCoins} coins earned – ten saved pictures to the coin.`
				: "More than one picture saved back – 1 bonus coin earned."
	const coinSuffix = bonusAwarded && perTenCoins > 0 ? " Plus a bonus coin for saving back more than one picture." : ""

	const savedCount = results
		.flatMap(group => group.files)
		.filter(file => file.status === "restored" || file.status === "saved").length

	return (
		<div className="grid gap-5">
			<label
				className={cx(
					"grid cursor-pointer place-items-center gap-3 rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-colors",
					dragging ? "border-teal-deep bg-mint/25" : "border-line-strong bg-violet-pale/35",
				)}
				htmlFor="recovery-zips"
				onDragLeave={() => setDragging(false)}
				onDragOver={event => {
					event.preventDefault()
					setDragging(true)
				}}
				onDrop={event => {
					event.preventDefault()
					setDragging(false)
					choose(event.dataTransfer.files)
				}}
			>
				<span
					aria-hidden="true"
					className="grid size-12 place-items-center rounded-xl bg-white/80 text-[1.5rem] text-violet-deep"
				>
					<IconUpload />
				</span>
				<p className="text-[1rem] font-bold text-navy">Drop your recovery zip here</p>
				<p className="hand max-w-[46ch] text-[0.92rem] leading-snug text-navy-soft">
					The zip from running the recovery tool – the one with hash-named pictures and matches.json in it. Each picture
					goes straight back to the journal entry that lost it.
				</p>
				<span className={buttonClass({ variant: "outline" })}>
					<IconUpload className="text-sm" /> Choose zip files
				</span>
				<input
					accept=".zip,application/zip"
					aria-label="Recovery zip files"
					className="sr-only"
					id="recovery-zips"
					multiple
					onChange={event => {
						choose(event.target.files)
						event.target.value = ""
					}}
					type="file"
				/>
			</label>

			{zips.length > 0 ? (
				<ul className="grid gap-2">
					{zips.map((zip, index) => (
						<li
							className="flex items-center gap-3 rounded-xl border-2 border-line bg-white px-3.5 py-2.5 text-[0.9rem] text-navy"
							key={`${zip.name}-${index}`}
						>
							<span className="min-w-0 flex-1 truncate font-semibold">{zip.name}</span>
							<span className="shrink-0 text-navy-faint">{formatBytes(zip.size)}</span>
							<button
								aria-label={`Remove ${zip.name}`}
								className="grid size-8 shrink-0 place-items-center rounded-lg text-navy-soft transition-colors hover:bg-violet-pale hover:text-navy disabled:opacity-50"
								disabled={busy}
								onClick={() => setZips(current => current.filter((_, i) => i !== index))}
								type="button"
							>
								<IconX />
							</button>
						</li>
					))}
				</ul>
			) : null}

			{error ? (
				<p className="flex items-start gap-2 text-[0.92rem] font-semibold text-coral-deep" role="alert">
					<IconWarning className="mt-0.5 shrink-0" /> {error}
				</p>
			) : null}

			<div className="flex flex-wrap items-center gap-3">
				<Button disabled={zips.length === 0 || busy} onClick={() => void saveBack()} type="button">
					<IconUpload className="text-sm" /> {busy ? (progress ?? "Saving…") : "Restore journal images"}
				</Button>
				{stillMissing > 0 ? (
					<p className="text-[0.9rem] font-semibold text-navy-soft">
						{stillMissing} of your journal {stillMissing === 1 ? "image is" : "images are"} still missing
					</p>
				) : (
					<p className="flex items-center gap-1.5 text-[0.9rem] font-semibold text-teal-ink">
						<IconCheck className="text-sm" /> None of your journal images are missing
					</p>
				)}
			</div>

			{results.map(group => (
				<section className="grid gap-2" key={group.zip}>
					<h2 className="label text-navy-soft">{group.zip}</h2>
					{group.files.length === 0 ? (
						<p className="rounded-xl border-2 border-line bg-white px-4 py-3 text-[0.92rem] text-navy-soft">
							Nothing in that zip was a recovered journal image.
						</p>
					) : (
						<ul className="overflow-hidden rounded-xl border-2 border-line bg-white">
							{group.files.map((file, index) => (
								<li
									className="grid gap-0.5 border-b border-line px-4 py-3 last:border-b-0"
									key={`${file.name}-${index}`}
								>
									<span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
										<span className="min-w-0 max-w-full truncate font-mono text-[0.82rem] text-navy" title={file.name}>
											{file.name.split(/[\\/]/).at(-1)}
										</span>
										<span className={cx("text-[0.82rem] font-bold", OUTCOME_CLASS[file.status])}>
											{OUTCOME_LABEL[file.status]}
										</span>
										{file.projects.length > 0 ? (
											<span className="text-[0.82rem] text-navy-faint">{file.projects.join(", ")}</span>
										) : null}
									</span>
									{file.reason ? <span className="text-[0.85rem] text-coral-deep">{file.reason}</span> : null}
								</li>
							))}
						</ul>
					)}
				</section>
			))}

			{savedCount > 0 ? (
				<p className="flex items-start gap-2 text-[0.95rem] font-semibold text-teal-ink" role="status">
					<IconCheck className="mt-0.5 shrink-0" />
					{savedCount === 1
						? "One picture is back where its journal looks for it. Refresh the project page and it will be there."
						: `${savedCount} pictures are back where their journals look for them. Refresh your project pages and they will be there.`}
				</p>
			) : null}

			{coinsAwarded > 0 ? (
				<p className="flex items-start gap-2 text-[0.95rem] font-semibold text-gold-ink" role="status">
					<IconCoin className="mt-0.5 shrink-0 text-[1.05rem] text-gold-deep" />
					{coinLine}
					{coinSuffix}
				</p>
			) : null}

			{bannerGranted ? (
				<p className="flex items-start gap-2 text-[0.95rem] font-semibold text-sky-ink" role="status">
					<IconCheck className="mt-0.5 shrink-0" />
					Your profile earned the &ldquo;Helped save Half Life&rdquo; banner – thank you.
				</p>
			) : null}
		</div>
	)
}
