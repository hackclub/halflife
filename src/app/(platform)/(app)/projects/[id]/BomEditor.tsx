"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"
import { IconArrowDown, IconPlus } from "@/components/platform/icons"
import { Button } from "@/components/platform/ui"
import { BOM_MARGIN_USD, bomTotalUsd } from "@/lib/bom-policy"
import type { BomLine } from "@/lib/bom-schema"
import { cx } from "@/lib/cx"
import { formatUsd } from "@/lib/money"
import { rpc, rpcErrorCode, rpcErrorData, rpcErrorMessage } from "@/lib/rpc/client"
import { isRecord } from "@/lib/unknown"
import { type SendResult, useAction } from "@/lib/use-action"
import { BomExtraRow } from "./BomExtraRow"
import { BomImportDialog } from "./BomImportDialog"
import { BomLineForm } from "./BomLineForm"
import { BomLineRow } from "./BomLineRow"
import {
	type BomPayload,
	BomPayloadSchema,
	type Draft,
	draftOf,
	EMPTY,
	isDraftField,
	parsePrice,
	requiredMessage,
} from "./bom-editor-model"

/**
 * The parts list, kept here rather than typed out at submission time.
 *
 * One table, one form. The form sits under the table and serves both adding and editing, so the table itself never grows inputs and stays readable at phone width with a horizontal scroll. The total is read against the tier's funding because that is the question the list answers: does this project fit the money it is asking for.
 *
 * Tax and shipping close the table as one fixed line for the whole order. It has an amount and nothing else – no edit form and no remove – because every order has it, even at zero.
 */
/** The field names an RPC validation refusal carries in its error data, so they can be outlined like the form's own check does. */
function validationFields(err: unknown): (keyof Draft)[] {
	const data = rpcErrorData(err)
	const issues = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.issues) ? data.issues : []
	const fields: (keyof Draft)[] = []
	for (const issue of issues) {
		const path = isRecord(issue) ? issue.path : undefined
		const first: unknown = Array.isArray(path) ? path[0] : undefined
		if (typeof first === "string" && isDraftField(first) && !fields.includes(first)) fields.push(first)
	}
	return fields
}

export function BomEditor({
	projectId,
	items: initial,
	taxShippingUsd: initialExtra,
	locked,
	tier,
	grantUsd,
}: {
	projectId: string
	items: BomLine[]
	taxShippingUsd: number
	/** Why the list cannot change, or null when it can. */
	locked: string | null
	tier: number
	grantUsd: number
}) {
	const router = useRouter()
	const [items, setItems] = useState(initial)
	// null: form closed. "new": adding. Otherwise the id of the line being edited.
	const [editing, setEditing] = useState<string | null>(null)
	const [draft, setDraft] = useState<Draft>(EMPTY)
	const nameInput = useRef<HTMLInputElement>(null)
	const { busy, error, run, setError } = useAction()
	const saving = busy !== null
	// The fields the last save found missing, outlined until they are filled.
	const [invalid, setInvalid] = useState<Set<keyof Draft>>(new Set())

	const [taxShipping, setTaxShipping] = useState(initialExtra)

	// The repo import, kept apart from the line form: it is one read, a preview, and one confirm, not a field-by-field edit.
	const [importOpen, setImportOpen] = useState(false)

	// The same arithmetic the submit gate reads, so the number warning here is the number being held to there.
	const total = bomTotalUsd(items, taxShipping)
	const over = total > grantUsd
	// Past the funding it warns; past the margin handing it in means partial funding, which the submit sheet asks about.
	const pastMargin = total > grantUsd + BOM_MARGIN_USD

	function open(target: "new" | BomLine) {
		setEditing(target === "new" ? "new" : target.id)
		setDraft(target === "new" ? EMPTY : draftOf(target))
		setError(null)
		setInvalid(new Set())
	}

	async function send<T>(call: () => Promise<T>): Promise<boolean> {
		let done = false
		await run(
			"save",
			async (): Promise<SendResult<BomPayload>> => {
				try {
					const parsed = BomPayloadSchema.safeParse(await call())
					if (!parsed.success)
						return { message: "The server's answer was not in the expected shape. Try again.", ok: false }
					return { data: parsed.data, ok: true }
				} catch (err) {
					// The server's field check says which fields, not just "Invalid request": outline those and say it the way the form's own check does. This catches anything the form let through, like a tab still running an older copy of it.
					const fields = validationFields(err)
					if (fields.length > 0) {
						setInvalid(new Set(fields))
						return { message: requiredMessage(fields), ok: false }
					}
					return {
						message: rpcErrorCode(err)
							? rpcErrorMessage(err, "That did not save. Try again.")
							: "Could not reach the server. Try again.",
						ok: false,
					}
				}
			},
			data => {
				setItems(data.items ?? [])
				done = true
			},
		)
		return done
	}

	async function save() {
		if (saving) return
		// Every field, because a reviewer prices the tier from this list: a line without a vendor, a link or a price is one they cannot check.
		const quantity = /^\d+$/.test(draft.quantity.trim()) ? Number(draft.quantity) : Number.NaN
		const unitCostUsd = parsePrice(draft.unitCostUsd)
		let link = draft.link.trim()
		if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`
		let linkOk = false
		try {
			linkOk = Boolean(link) && new URL(link).hostname.includes(".")
		} catch {
			linkOk = false
		}

		const bad = new Set<keyof Draft>()
		if (!draft.name.trim()) bad.add("name")
		if (!draft.purpose.trim()) bad.add("purpose")
		if (!(quantity >= 1)) bad.add("quantity")
		if (!(unitCostUsd > 0)) bad.add("unitCostUsd")
		if (!draft.vendor.trim()) bad.add("vendor")
		// A line bought with no product page waives the link; the vendor name above is still required either way.
		if (!draft.noPage && !linkOk) bad.add("link")
		setInvalid(bad)
		if (bad.size > 0) return setError(requiredMessage([...bad]))

		const body = {
			link: draft.noPage ? null : link,
			name: draft.name.trim(),
			purpose: draft.purpose.trim(),
			quantity,
			unitCostUsd,
			vendor: draft.vendor.trim(),
		}
		const target = editing
		const done =
			target === "new"
				? await send(() => rpc.projects.addBomItem({ ...body, id: projectId }))
				: target
					? await send(() => rpc.projects.updateBomItem({ ...body, id: projectId, itemId: target }))
					: false
		if (done)
			if (editing === "new") {
				// Adding is usually several parts in a row, so the form stays open and the cursor goes back to the first field.
				setDraft(EMPTY)
				nameInput.current?.focus()
			} else setEditing(null)
	}

	async function remove(line: BomLine) {
		if (saving) return
		const done = await send(() => rpc.projects.deleteBomItem({ id: projectId, itemId: line.id }))
		if (done && editing === line.id) setEditing(null)
	}

	function changeDraft(key: keyof Draft, value: string) {
		setDraft(d => ({ ...d, [key]: value }))
		if (error) setError(null)
		if (invalid.has(key))
			setInvalid(s => {
				const next = new Set(s)
				next.delete(key)
				return next
			})
	}

	/** Ticking the local-buying box waives the link check, so a link outlined by the last save clears with it. */
	function changeNoPage(checked: boolean) {
		setDraft(d => ({ ...d, noPage: checked }))
		if (error) setError(null)
		if (invalid.has("link"))
			setInvalid(s => {
				const next = new Set(s)
				next.delete("link")
				return next
			})
	}

	async function saveTaxShipping(value: number): Promise<boolean> {
		if (saving) return false
		if (value === taxShipping) return true
		let saved = false
		await run(
			"save",
			async (): Promise<SendResult<number>> => {
				try {
					const { taxShippingUsd } = await rpc.projects.setBomTaxShipping({ id: projectId, taxShippingUsd: value })
					return { data: taxShippingUsd, ok: true }
				} catch (err) {
					return {
						message: rpcErrorCode(err)
							? rpcErrorMessage(err, "That did not save. Try again.")
							: "Could not reach the server. Try again.",
						ok: false,
					}
				}
			},
			data => {
				setTaxShipping(data)
				saved = true
			},
		)
		return saved
	}

	return (
		<div>
			<p className="mb-4 text-[0.88rem] leading-snug text-navy-soft">
				Parts only. Don&apos;t list tools here. Enter all prices in US dollars (USD). Soldering irons, multimeters,
				cutters and the like are bought in the{" "}
				<Link className="underline decoration-dashed underline-offset-4 hover:text-navy" href="/shop">
					programme shop
				</Link>{" "}
				after your project is approved. Your grant covers this whole list – parts, tax and shipping together – up to
				your tier amount, so shipping comes out of that same pot. Order early: PCB fabrication plus shipping often takes
				2–5 weeks, and longer outside the US.
			</p>
			<div className="-mx-1 px-1">
				<table className="w-full text-left text-[0.86rem]">
					<thead className="hidden sm:table-header-group">
						<tr className="border-b border-dashed border-line">
							{["Part", "Qty", "Unit", "Total", "Vendor"].map(h => (
								<th className="label px-3 py-2 text-navy-soft first:pl-0" key={h} scope="col">
									{h}
								</th>
							))}
							{!locked && (
								<th className="w-0 px-0 py-2" scope="col">
									<span className="sr-only">Actions</span>
								</th>
							)}
						</tr>
					</thead>
					<tbody>
						{items.length === 0 && (
							<tr className="block border-b border-dashed border-line/60 sm:table-row">
								<td
									className="hand block px-1 py-4 text-[0.88rem] text-navy-soft sm:table-cell"
									colSpan={locked ? 5 : 6}
								>
									no parts listed yet. Add what the build needs, with a vendor and price for every line – no product
									page needed if you bought it locally.
								</td>
							</tr>
						)}
						{items.map(l => (
							<BomLineRow
								editing={editing === l.id}
								key={l.id}
								line={l}
								locked={locked}
								onEdit={open}
								onRemove={line => void remove(line)}
								saving={saving}
							/>
						))}
					</tbody>
					<tfoot>
						<BomExtraRow
							disabled={saving}
							hint="for the whole order"
							label="Tax & shipping"
							locked={locked}
							onSave={saveTaxShipping}
							value={taxShipping}
						/>
					</tfoot>
				</table>
			</div>

			<div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
				<p className="text-[0.9rem] text-navy-soft">
					Total{" "}
					<span className={cx("text-[1.05rem] font-extrabold tabular-nums", over ? "text-coral-deep" : "text-navy")}>
						{formatUsd(total)}
					</span>{" "}
					of <span className="font-bold text-navy tabular-nums">${grantUsd}</span> tier {tier} funding
					{over && (
						<span className="hand block text-[0.84rem] text-coral-deep">
							{pastMargin
								? `${formatUsd(total - grantUsd)} over. You can still submit, but only $${grantUsd} of it will be funded and you'll cover the rest.`
								: `${formatUsd(total - grantUsd)} over. That is still within the $${BOM_MARGIN_USD} margin, so you can submit, but cut parts or ask for a higher tier if you can.`}
						</span>
					)}
				</p>
				{!locked && editing === null && (
					<div className="flex flex-wrap gap-2">
						<Button onClick={() => open("new")} size="sm" variant="outline">
							<IconPlus className="text-base" /> Add a part
						</Button>
						<Button disabled={saving || importOpen} onClick={() => setImportOpen(true)} size="sm" variant="ghost">
							<IconArrowDown className="text-base" /> Import from repo
						</Button>
					</div>
				)}
			</div>

			{locked && <p className="hand mt-2 text-[0.84rem] text-navy-soft">{locked}.</p>}

			{!locked && editing !== null && (
				<BomLineForm
					draft={draft}
					editing={editing}
					error={error}
					invalid={invalid}
					items={items}
					nameInput={nameInput}
					onCancel={() => setEditing(null)}
					onChange={changeDraft}
					onSave={() => void save()}
					onToggleNoPage={changeNoPage}
					saving={saving}
				/>
			)}
			{error && editing === null && (
				<p className="mt-2 text-[0.82rem] font-semibold text-coral-deep" role="alert">
					{error}
				</p>
			)}

			<BomImportDialog
				onClose={() => setImportOpen(false)}
				onImported={next => {
					setItems(next)
					router.refresh()
				}}
				open={importOpen}
				projectId={projectId}
			/>
		</div>
	)
}
