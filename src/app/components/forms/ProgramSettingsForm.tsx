"use client"
import { useState } from "react"
import { Button, Callout, Field, Select, TextInput } from "@/app/components/ui"
import { PayoutSource } from "@/lib/enums"
import { sendJson, useAction } from "@/lib/use-action"

const isPayoutSource = (value: string): value is PayoutSource =>
	value === PayoutSource.AIRTABLE || value === PayoutSource.HCB

export function ProgramSettingsForm({
	initial,
}: Readonly<{
	initial: {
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
		payoutSource: PayoutSource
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
				sendJson("/api/admin/program", {
					// The start date has its own form (ProgramStartForm): moving it moves every week's lock, so it is not something to change in passing.
					body: {
						airtableSyncEnabled: form.airtableSyncEnabled,
						buildSubmissionsLastDay: form.buildSubmissionsLastDay,
						designSubmissionsLastDay: form.designSubmissionsLastDay,
						payoutSource: form.payoutSource,
						programTimezone: form.programTimezone,
						repoSyncEnabled: form.repoSyncEnabled,
						reviewClaimTtlMinutes: form.reviewClaimTtlMinutes,
						shopClosesAt: form.shopClosesAt ? new Date(`${form.shopClosesAt}Z`).toISOString() : null,
						shopGraceDays: form.shopGraceDays,
						shopOpen: form.shopOpen,
						submissionsCloseAt: form.submissionsCloseAt ? new Date(`${form.submissionsCloseAt}Z`).toISOString() : null,
						submissionsOpen: form.submissionsOpen,
					},
					method: "PATCH",
				}),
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

			<Field
				hint="Which path pays grants. Airtable keeps the submission evidence and Loops columns either way; under HCB its Requested funding column is written as zero, so the row never shows a payable figure."
				label="Payout source"
			>
				<Select
					onChange={e => {
						const source = e.target.value
						if (isPayoutSource(source)) setForm({ ...form, payoutSource: source })
					}}
					value={form.payoutSource}
				>
					<option value={PayoutSource.AIRTABLE}>Airtable (legacy)</option>
					<option value={PayoutSource.HCB}>HCB card grants</option>
				</Select>
			</Field>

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
			</div>

			<div>
				<Button disabled={busy !== null} type="submit" variant="primary">
					{busy ? "Saving…" : "Save settings"}
				</Button>
			</div>
		</form>
	)
}
