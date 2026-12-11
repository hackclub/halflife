"use client"
import { useRef, useState } from "react"
import { z } from "zod"
import { Button, Callout } from "@/app/components/ui"
import { useConfirm } from "@/app/components/ui/useConfirm"
import { rpc, rpcErrorCode, rpcErrorData, rpcErrorMessage } from "@/lib/rpc/client"
import { type SendResult, useAction } from "@/lib/use-action"

const CsvOutcomeSchema = z.object({
	email: z.string(),
	projectId: z.string(),
	reason: z.string().nullable(),
	status: z.enum(["imported", "already_imported", "failed"]),
	title: z.string(),
})
type CsvOutcome = z.infer<typeof CsvOutcomeSchema>

const CsvImportResponseSchema = z.object({
	alreadyImported: z.number().optional(),
	error: z
		.object({
			details: z
				.object({ problems: z.array(z.object({ line: z.number(), message: z.string() })).optional() })
				.optional(),
			message: z.string().optional(),
		})
		.optional(),
	failed: z.number().optional(),
	imported: z.number().optional(),
	outcomes: z.array(CsvOutcomeSchema).optional(),
	read: z.number().optional(),
})

const CsvProblemsSchema = z.object({
	problems: z.array(z.object({ line: z.number(), message: z.string() })),
})

interface CsvSummary {
	alreadyImported: number
	failed: number
	imported: number
	outcomes: CsvOutcome[]
	read: number
}

/**
 * Projects from a Macondo CSV export, in one upload.
 *
 * Like the Airtable importer it says what each row became and what it could not, so a half-failed file is visible rather than swallowed – and it is safe to re-run, since rows filed already are reported instead of duplicated.
 */
export function CsvProjectsImport() {
	const picker = useRef<HTMLInputElement>(null)
	const [file, setFile] = useState<File | null>(null)
	const { busy, error, errorDetails, run: runAction, setError } = useAction()
	const [summary, setSummary] = useState<CsvSummary | null>(null)
	// The refusal's per-line problems, read off the action's details while its error is showing.
	const parsedProblems = error === null ? null : CsvProblemsSchema.safeParse(errorDetails)
	const problems = parsedProblems?.success ? parsedProblems.data.problems : []

	const { confirm, dialog } = useConfirm()

	async function run() {
		if (!file) return
		if (
			(await confirm({
				confirmLabel: "Import",
				message: `This creates an account for any email that has none, one Theme.WARMUP project per row, and a devlog per entry in the row's journals column.`,
				title: `Import ${file.name} as warm-up projects?`,
			})) === null
		)
			return

		setSummary(null)
		await runAction(
			"import",
			async (): Promise<SendResult<CsvSummary>> => {
				try {
					const parsed = CsvImportResponseSchema.safeParse(
						await rpc.admin.importProjectsCsv({ csv: await file.text() }),
					)
					if (!parsed.success) return { message: "The server's answer was not in the expected shape", ok: false }
					return {
						data: {
							alreadyImported: parsed.data.alreadyImported ?? 0,
							failed: parsed.data.failed ?? 0,
							imported: parsed.data.imported ?? 0,
							outcomes: parsed.data.outcomes ?? [],
							read: parsed.data.read ?? 0,
						},
						ok: true,
					}
				} catch (err) {
					if (rpcErrorCode(err))
						return { details: rpcErrorData(err), message: rpcErrorMessage(err, "Import failed"), ok: false }
					return { message: "Could not reach the server", ok: false }
				}
			},
			data => {
				setSummary(data)
				setFile(null)
			},
		)
	}

	const failures = summary?.outcomes.filter(o => o.status === "failed") ?? []

	return (
		<div className="hl-stack hl-stack--tight">
			{dialog}
			{error ? <Callout tone="danger">{error}</Callout> : null}

			{problems.length > 0 ? (
				<Callout>
					<ul className="hl-stack hl-stack--tight" style={{ marginTop: "0.5rem", paddingLeft: "1rem" }}>
						{problems.map(p => (
							<li className="hl-hint" key={`${p.line}-${p.message}`}>
								Line {p.line}: {p.message}
							</li>
						))}
					</ul>
				</Callout>
			) : null}

			{summary ? (
				<Callout>
					<p>
						Read {summary.read} rows: {summary.imported} imported, {summary.alreadyImported} already imported,{" "}
						{summary.failed} failed.
					</p>
					{failures.length > 0 ? (
						<ul className="hl-stack hl-stack--tight" style={{ marginTop: "0.5rem", paddingLeft: "1rem" }}>
							{failures.map(o => (
								<li className="hl-hint" key={o.projectId}>
									<span className="hl-mono">{o.projectId}</span> · {o.email} · failed
									{o.reason ? `: ${o.reason}` : ""}
								</li>
							))}
						</ul>
					) : null}
				</Callout>
			) : null}

			<div className="hl-stack hl-stack--tight">
				<input
					accept=".csv,text/csv,text/plain"
					className="block text-[0.85rem]"
					onChange={e => {
						setFile(e.target.files?.[0] ?? null)
						setSummary(null)
						setError(null)
					}}
					ref={picker}
					type="file"
				/>
				<Button disabled={busy !== null || !file} onClick={() => void run()} variant="primary">
					{busy === null ? "Import projects from CSV" : "Importing… (this can take a while)"}
				</Button>
			</div>
		</div>
	)
}
