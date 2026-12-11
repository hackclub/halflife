"use client"
import { useState } from "react"
import { z } from "zod"
import { Button, Callout } from "@/app/components/ui"
import { useConfirm } from "@/app/components/ui/useConfirm"
import { sendJsonParsed, useAction } from "@/lib/use-action"

const ImportOutcomeSchema = z.object({
	email: z.string().nullable(),
	reason: z.string().nullable(),
	recordId: z.string(),
	status: z.enum(["imported", "already_imported", "skipped", "failed"]),
	themeProjectId: z.string().nullable(),
})
type ImportOutcome = z.infer<typeof ImportOutcomeSchema>

const ImportSummarySchema = z.object({
	alreadyImported: z.number(),
	failed: z.number(),
	fetched: z.number(),
	imported: z.number(),
	outcomes: z.array(ImportOutcomeSchema),
	skipped: z.number(),
	table: z.string(),
})
type ImportSummary = z.infer<typeof ImportSummarySchema>

const STATUS_LABEL: { [_ in ImportOutcome["status"]]: string } = {
	already_imported: "already imported",
	failed: "failed",
	imported: "imported",
	skipped: "skipped",
}

/**
 * One button that pulls the warm-up form's rows out of Airtable.
 *
 * It reports what each row did rather than only refreshing: a skipped row is usually something a human has to look at (a row with no email, or one Half Life wrote itself), and the whole point of surfacing it is that the import not silently drop a project it was asked to bring across.
 */
export function AirtableImportForm() {
	const { busy, error, run: runAction } = useAction()
	const [summary, setSummary] = useState<ImportSummary | null>(null)

	const { confirm, dialog } = useConfirm()

	async function run() {
		if (
			(await confirm({
				confirmLabel: "Import",
				message:
					"This creates an account for any submitter who has none, files each project on the Warm Up track, and puts each one in the review queue.",
				title: "Import warm-up projects from Airtable?",
			})) === null
		)
			return

		setSummary(null)
		await runAction(
			"import",
			() =>
				sendJsonParsed(z.object({ summary: ImportSummarySchema }), "/api/admin/program/import-airtable", {
					method: "POST",
				}),
			data => setSummary(data.summary),
		)
	}

	const problems = summary?.outcomes.filter(o => o.status === "skipped" || o.status === "failed") ?? []

	return (
		<div className="hl-stack hl-stack--tight">
			{dialog}
			{error ? <Callout tone="danger">{error}</Callout> : null}

			{summary ? (
				<Callout>
					<p>
						Read {summary.fetched} rows from <code>{summary.table}</code>: {summary.imported} imported,{" "}
						{summary.alreadyImported} already imported, {summary.skipped} skipped, {summary.failed} failed.{" "}
					</p>
					{problems.length > 0 ? (
						<ul className="hl-stack hl-stack--tight" style={{ marginTop: "0.5rem", paddingLeft: "1rem" }}>
							{problems.map(outcome => (
								<li className="hl-hint" key={outcome.recordId}>
									<span className="hl-mono">{outcome.recordId}</span>
									{outcome.email ? ` · ${outcome.email}` : ""} · {STATUS_LABEL[outcome.status]}
									{outcome.reason ? `: ${outcome.reason}` : ""}
								</li>
							))}
						</ul>
					) : null}
				</Callout>
			) : null}

			<div>
				<Button disabled={busy !== null} onClick={() => void run()} variant="primary">
					{busy === null ? "Import projects from Airtable" : "Importing… (this can take a few minutes)"}
				</Button>
			</div>
		</div>
	)
}
