"use client"
import { useState } from "react"
import { Button, Callout, Field, TextInput } from "@/app/components/ui"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

export function ProgramSettingsForm({
	initial,
}: Readonly<{
	initial: {
		autoTakedownReportThreshold: number
		programTimezone: string
		submissionsOpen: boolean
		submissionsCloseAt: string | null
		buildSubmissionsLastDay: string | null
		designSubmissionsLastDay: string | null
		shopOpen: boolean
		shopClosesAt: string | null
		shopGraceDays: number
		reviewClaimTtlMinutes: number
		airtableSyncEnabled: boolean
		grantReissueEnabled: boolean
		repoSyncEnabled: boolean
	}
}>) {
	const [form, setForm] = useState(initial)
	const [saved, setSaved] = useState(false)
	const { busy, error, run } = useAction()

	function submit(e: React.SubmitEvent) {
		e.preventDefault()
		setSaved(false)
		void run(
			"submit",
			() =>
				rpcResult(() =>
					rpc.admin.updateProgramSettings({
						// The start date has its own form (ProgramStartForm): moving it moves every week's lock, so it is not something to change in passing.
						airtableSyncEnabled: form.airtableSyncEnabled,
						autoTakedownReportThreshold: form.autoTakedownReportThreshold,
						buildSubmissionsLastDay: form.buildSubmissionsLastDay,
						designSubmissionsLastDay: form.designSubmissionsLastDay,
						grantReissueEnabled: form.grantReissueEnabled,
						programTimezone: form.programTimezone,
						repoSyncEnabled: form.repoSyncEnabled,
						reviewClaimTtlMinutes: form.reviewClaimTtlMinutes,
						shopClosesAt: form.shopClosesAt ? new Date(`${form.shopClosesAt}Z`).toISOString() : null,
						shopGraceDays: form.shopGraceDays,
						shopOpen: form.shopOpen,
						submissionsCloseAt: form.submissionsCloseAt ? new Date(`${form.submissionsCloseAt}Z`).toISOString() : null,
						submissionsOpen: form.submissionsOpen,
					}),
				),
			() => setSaved(true),
		)
	}

	return (
		<form className="hl-stack hl-stack--tight" onSubmit={submit}>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			{saved ? <Callout>Saved.</Callout> : null}

			<Field hint="Used for week boundaries and journal dates." label="Timezone">
				<TextInput onChange={e => setForm({ ...form, programTimezone: e.target.value })} value={form.programTimezone} />
			</Field>

			<label className="hl-row" style={{ gap: "0.5rem" }}>
				<input
					checked={form.submissionsOpen}
					onChange={e => setForm({ ...form, submissionsOpen: e.target.checked })}
					type="checkbox"
				/>
				<span>Submissions open</span>
			</label>

			<label className="hl-row" style={{ gap: "0.5rem" }}>
				<input
					checked={form.shopOpen}
					onChange={e => setForm({ ...form, shopOpen: e.target.checked })}
					type="checkbox"
				/>
				<span>Shop open</span>
			</label>

			<div className="hl-date-grid">
				<Field
					hint="Closes submissions at this instant even while the toggle is on. Blank never closes."
					label="Submissions close (UTC, optional)"
				>
					<TextInput
						onChange={e => setForm({ ...form, submissionsCloseAt: e.target.value || null })}
						type="datetime-local"
						value={form.submissionsCloseAt ?? ""}
					/>
				</Field>
				<Field
					hint="Build weeks close at 11:59 PM on this day, in the programme's timezone. No extension moves it. Blank leaves them on the schedule."
					label="Build deadline (optional)"
				>
					<TextInput
						onChange={e => setForm({ ...form, buildSubmissionsLastDay: e.target.value || null })}
						type="date"
						value={form.buildSubmissionsLastDay ?? ""}
					/>
				</Field>
				<Field
					hint="Design hand-ins close at 11:59 PM on this day, in the programme's timezone. No extension moves it. Blank removes the deadline."
					label="Design deadline (optional)"
				>
					<TextInput
						onChange={e => setForm({ ...form, designSubmissionsLastDay: e.target.value || null })}
						type="date"
						value={form.designSubmissionsLastDay ?? ""}
					/>
				</Field>
				<Field
					hint="Closes the shop at this instant; the grace window still applies after a review."
					label="Shop closes (UTC, optional)"
				>
					<TextInput
						onChange={e => setForm({ ...form, shopClosesAt: e.target.value || null })}
						type="datetime-local"
						value={form.shopClosesAt ?? ""}
					/>
				</Field>
			</div>

			<label className="hl-row" style={{ gap: "0.5rem" }}>
				<input
					checked={form.airtableSyncEnabled}
					onChange={e => setForm({ ...form, airtableSyncEnabled: e.target.checked })}
					type="checkbox"
				/>
				<span>Push approvals to Airtable</span>
			</label>

			<label className="hl-row" style={{ gap: "0.5rem" }}>
				<input
					checked={form.repoSyncEnabled}
					onChange={e => setForm({ ...form, repoSyncEnabled: e.target.checked })}
					type="checkbox"
				/>
				<span>Sync devlogs and BOMs to repos</span>
			</label>

			<label className="hl-row" style={{ gap: "0.5rem" }}>
				<input
					checked={form.grantReissueEnabled}
					onChange={e => setForm({ ...form, grantReissueEnabled: e.target.checked })}
					type="checkbox"
				/>
				<span>Reissue refunds on returned grant cards (sends real money)</span>
			</label>

			<div className="hl-field-pair">
				<Field hint="How long the shop stays open after someone's last review." label="Shop grace days">
					<TextInput
						max="90"
						min="0"
						onChange={e => setForm({ ...form, shopGraceDays: Number(e.target.value) })}
						type="number"
						value={form.shopGraceDays}
					/>
				</Field>

				<Field label="Review claim TTL (minutes)">
					<TextInput
						max="240"
						min="5"
						onChange={e => setForm({ ...form, reviewClaimTtlMinutes: Number(e.target.value) })}
						type="number"
						value={form.reviewClaimTtlMinutes}
					/>
				</Field>

				<Field
					hint="Open reports that hide one reel or comment from the feed until staff restore it. 0 turns automatic takedown off."
					label="Report takedown threshold"
				>
					<TextInput
						max="100"
						min="0"
						onChange={e => setForm({ ...form, autoTakedownReportThreshold: Number(e.target.value) })}
						type="number"
						value={form.autoTakedownReportThreshold}
					/>
				</Field>
			</div>

			<div>
				<Button disabled={busy !== null} type="submit" variant="primary">
					{busy ? "Saving…" : "Save settings"}
				</Button>
			</div>
		</form>
	)
}
