"use client"

import type { OfflinePack, Outbox } from "@/components/review/offline/store"
import { Paper } from "@/components/review/ui"
import { HardLink } from "@/components/site/HardLink"

const formatBytes = (bytes: number): string =>
	bytes >= 1e9
		? `${(bytes / 1e9).toFixed(1)} GB`
		: bytes >= 1e6
			? `${(bytes / 1e6).toFixed(1)} MB`
			: `${Math.round(bytes / 1e3)} KB`

/** The downloaded submissions, with what each holds and what can be done with it. */
export function DownloadedPaper({
	onOpen,
	onRemove,
	onRetry,
	online,
	outbox,
	packs,
	storage,
}: {
	onOpen(id: string): void
	onRemove(id: string): void
	onRetry(id: string): void
	online: boolean
	outbox: Outbox
	packs: OfflinePack[]
	storage: { quota: number; usage: number } | null
}) {
	const ready = packs.filter(pack => pack.status === "ready")
	return (
		<Paper
			meta={
				storage
					? `${formatBytes(storage.usage)} used on this device, of ${formatBytes(storage.quota)} the browser allows.`
					: undefined
			}
			title={`Downloaded (${ready.length})`}
		>
			{packs.length === 0 ? (
				<p className="field__hint">
					Nothing yet. In the <HardLink href="/reviews">review queue</HardLink>, filter to what you want and use “Save
					for offline”.
				</p>
			) : (
				<div className="table-wrap">
					<table className="table">
						<thead>
							<tr>
								<th>Submission</th>
								<th>Maker</th>
								<th>Downloaded</th>
								<th className="num">Size</th>
								<th />
							</tr>
						</thead>
						<tbody>
							{packs.map(pack => (
								<tr key={pack.id}>
									<td>
										{pack.title} <span className="field__hint">{pack.kind}</span>
										{pack.status === "failed" ? <div className="field__error">{pack.error ?? "Failed"}</div> : null}
										{pack.status === "downloading" ? <div className="field__hint">Downloading…</div> : null}
										{pack.missing > 0 ? (
											<div className="field__hint">
												{pack.missing} {pack.missing === 1 ? "thing" : "things"} couldn&rsquo;t be downloaded (pictures,
												files or videos)
											</div>
										) : null}
										{outbox[pack.id]?.decision ? (
											<div className="field__hint">
												Decision queued: {outbox[pack.id]?.decision?.result.toLowerCase()}
											</div>
										) : null}
									</td>
									<td>{pack.maker}</td>
									<td>{new Date(pack.packedAt).toLocaleString()}</td>
									<td className="num">{formatBytes(pack.bytes)}</td>
									<td>
										<div className="form__actions">
											{pack.status === "ready" ? (
												<button className="btn btn--ink btn--sm" onClick={() => onOpen(pack.id)} type="button">
													Review
												</button>
											) : null}
											{pack.status === "failed" && online ? (
												<button className="btn btn--ghost btn--sm" onClick={() => onRetry(pack.id)} type="button">
													Retry
												</button>
											) : null}
											<button className="btn btn--ghost btn--sm" onClick={() => onRemove(pack.id)} type="button">
												Remove
											</button>
										</div>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</Paper>
	)
}
