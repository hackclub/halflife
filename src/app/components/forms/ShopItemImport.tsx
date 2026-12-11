"use client"
import { useRef, useState } from "react"
import { z } from "zod"
import { Button, Callout } from "@/app/components/ui"
import { SHOP_CSV_COLUMNS, SHOP_CSV_MAX_ROWS, SHOP_CSV_TEMPLATE } from "@/lib/shop-csv"
import { type SendResult, sendJson, useAction } from "@/lib/use-action"

/**
 * Add many shop items from a spreadsheet export.
 *
 * All or nothing, like the route behind it: a refused file lists every line to fix, so staff correct the sheet and import it again rather than working out which half of it made it in.
 */
const ShopCsvProblemSchema = z.object({ line: z.number(), message: z.string() })

const ShopImportResponseSchema = z.object({
	created: z.number().optional(),
	error: z
		.object({
			details: z.object({ problems: z.array(ShopCsvProblemSchema).optional() }).optional(),
			message: z.string().optional(),
		})
		.optional(),
})

export function ShopItemImport() {
	const picker = useRef<HTMLInputElement>(null)
	const [file, setFile] = useState<File | null>(null)
	const { busy, error, errorDetails, run: runAction, setError } = useAction()
	const [created, setCreated] = useState<number | null>(null)
	// The refusal's per-line problems, read off the action's details while its error is showing.
	const parsedProblems =
		error === null ? null : z.object({ problems: z.array(ShopCsvProblemSchema) }).safeParse(errorDetails)
	const problems = parsedProblems?.success ? parsedProblems.data.problems : []

	async function run() {
		if (!file) return
		setCreated(null)
		await runAction(
			"import",
			async (): Promise<SendResult<number>> => {
				const result = await sendJson("/api/admin/shop/items/import", { body: { csv: await file.text() } })
				if (!result.ok) return result
				const parsed = ShopImportResponseSchema.safeParse(result.data)
				if (!parsed.success) return { message: "The server's answer was not in the expected shape", ok: false }
				return { data: parsed.data.created ?? 0, ok: true }
			},
			data => {
				setCreated(data)
				setFile(null)
			},
		)
	}

	return (
		<div className="hl-stack hl-stack--tight">
			<p className="hl-hint">
				Columns: <span className="hl-mono">{SHOP_CSV_COLUMNS.join(", ")}</span>. Slug, name, description and price are
				required. Category is upgrade, consumable or misc (upgrade if blank); cost is in USD; gated is yes or no (yes if
				blank). Up to {SHOP_CSV_MAX_ROWS} items, and new slugs only.{" "}
				<a download="shop-items.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(SHOP_CSV_TEMPLATE)}`}>
					Download a template
				</a>
				.
			</p>

			{error ? (
				<Callout tone="danger">
					{error}
					{problems.length > 0 ? (
						<ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem" }}>
							{problems.map((p, i) => (
								// Two problems can share a line; the list is replaced whole, never reordered.
								<li key={`${p.line}-${i}`}>
									{p.line > 0 ? `Line ${p.line}: ` : ""}
									{p.message}
								</li>
							))}
						</ul>
					) : null}
				</Callout>
			) : null}
			{created === null ? null : (
				<Callout>
					Added {created} {created === 1 ? "item" : "items"}.
				</Callout>
			)}

			<div className="hl-row" style={{ alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
				<Button disabled={busy !== null} onClick={() => picker.current?.click()} type="button">
					{file ? "Choose another file" : "Choose a CSV"}
				</Button>
				{file ? <span className="hl-mono">{file.name}</span> : null}
				<input
					accept=".csv,text/csv"
					hidden
					onChange={e => {
						setFile(e.target.files?.[0] ?? null)
						setError(null)
						setCreated(null)
						e.target.value = ""
					}}
					ref={picker}
					type="file"
				/>
				<Button disabled={!file || busy !== null} onClick={() => void run()} type="button" variant="primary">
					{busy === null ? "Import items" : "Importing…"}
				</Button>
			</div>
		</div>
	)
}
