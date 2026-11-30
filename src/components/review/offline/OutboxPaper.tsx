"use client"

import type { OfflinePack, Outbox } from "@/components/review/offline/store"
import type { Conflicts } from "@/components/review/offline/sync"
import { Paper } from "@/components/review/ui"

export function OutboxPaper({
	checks,
	online,
	onDiscard,
	onOpen,
	onSend,
	onSendAll,
	outbox,
	packs,
}: {
	checks: { [id: string]: Conflicts | "checking" | "sending" | undefined }
	online: boolean
	onDiscard(id: string): Promise<void>
	onOpen(id: string): void
	onSend(id: string, force?: boolean): Promise<void>
	onSendAll(): Promise<void>
	outbox: Outbox
	packs: OfflinePack[]
}) {
	const queuedIds = Object.keys(outbox)
	if (queuedIds.length === 0) return null
	return (
		<Paper
			actions={
				<button className="btn btn--solid btn--sm" disabled={!online} onClick={() => void onSendAll()} type="button">
					Send all
				</button>
			}
			meta={
				online ? "Each is checked against the submission as it is now before it's sent." : "Waiting for a connection."
			}
			title={`Outbox (${queuedIds.length})`}
		>
			<div className="table-wrap">
				<table className="table">
					<thead>
						<tr>
							<th>Submission</th>
							<th>Review</th>
							<th />
						</tr>
					</thead>
					<tbody>
						{queuedIds.map(id => {
							const queued = outbox[id]
							if (!queued) return null
							const state = checks[id]
							const hours = Object.keys(queued.hours).length
							return (
								<tr key={id}>
									<td>{queued.title}</td>
									<td>
										{queued.decision ? queued.decision.result.toLowerCase() : "no decision"}
										{hours > 0 ? ` · ${hours} hours ${hours === 1 ? "edit" : "edits"}` : ""}
										{queued.error ? <div className="field__error">Last try: {queued.error}</div> : null}
										{typeof state === "object" ? (
											<>
												{state.hard.map(reason => (
													<div className="field__error" key={reason}>
														{reason}
													</div>
												))}
												{state.soft.map(reason => (
													<div className="field__hint" key={reason}>
														{reason}
													</div>
												))}
											</>
										) : null}
									</td>
									<td>
										<div className="form__actions">
											{typeof state === "object" && state.hard.length === 0 && state.soft.length > 0 ? (
												<button
													className="btn btn--ink btn--sm"
													disabled={!online}
													onClick={() => void onSend(id, true)}
													type="button"
												>
													Send anyway
												</button>
											) : (
												<button
													className="btn btn--ink btn--sm"
													disabled={!online || state === "checking" || state === "sending"}
													onClick={() => void onSend(id)}
													type="button"
												>
													{state === "sending" ? "Sending…" : state === "checking" ? "Checking…" : "Send"}
												</button>
											)}
											{packs.some(pack => pack.id === id) ? (
												<button className="btn btn--ghost btn--sm" onClick={() => onOpen(id)} type="button">
													Open
												</button>
											) : null}
											<button className="btn btn--ghost btn--sm" onClick={() => void onDiscard(id)} type="button">
												Discard
											</button>
										</div>
									</td>
								</tr>
							)
						})}
					</tbody>
				</table>
			</div>
		</Paper>
	)
}
