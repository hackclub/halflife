"use client"
import { useRef, useState } from "react"
import { Button, Callout, Field, Select, TextArea, TextInput } from "@/app/components/ui"
import type { ShopItemCategory } from "@/lib/enums"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { IMAGE_ACCEPT } from "@/lib/uploads/image-accept"
import { useAction } from "@/lib/use-action"
import { uploadFile } from "@/lib/use-handoff"

const CATEGORIES: { value: ShopItemCategory; label: string }[] = [
	{ label: "Printer (not listed in the shop)", value: "PRINTER" },
	{ label: "Printer upgrade", value: "PRINTER_UPGRADE" },
	{ label: "Consumable", value: "CONSUMABLE" },
	{ label: "Misc", value: "MISC" },
]

/** The fields an existing item is edited from. */
export interface ShopItemInitial {
	category: ShopItemCategory
	costUsd: number | null
	description: string
	/** The IDs of the grant card merchants the item is linked to. */
	grantCardMerchants: readonly string[]
	id: string
	imageUrl: string | null
	name: string
	priceCredits: number
	requiresPrinterQualified: boolean
}

/** A merchant the item form can link to. */
export interface GrantCardMerchantOption {
	id: string
	idCount: number
	name: string
}

const blank = {
	category: "PRINTER_UPGRADE",
	costUsd: "",
	description: "",
	grantCardMerchants: [] as string[],
	id: "",
	imageUrl: "",
	name: "",
	priceCredits: "50",
	requiresPrinterQualified: true,
}

/**
 * The preview URL for the image field, or null when the value is not an https URL yet.
 *
 * React escapes attribute values and `<img src>` never executes `javascript:` or an SVG payload, so the raw value was not an XSS hole – but CodeQL cannot see either fact. `js/xss-through-dom` sees a DOM read (`e.target.value`) reach a `src` write and reports it, because the guards it recognises are `DomBasedXss::Sanitizer`, not a `/^https:\/\//` test. The global `.replace` of HTML meta-characters below is one of them (`Xss.qll`'s `MetacharEscapeSanitizer`); parse first to pin the scheme, then escape.
 *
 * These characters do not belong in a URL literally, and percent-encoding them (rather than `encodeURI`, which would also re-encode an existing `%20` into `%2520`) leaves ordinary URLs, query strings and all, exactly as they were.
 */
function previewImageUrl(value: string): string | null {
	try {
		const url = new URL(value.trim())
		if (url.protocol !== "https:") return null
		return url.href.replaceAll(/[<>"']/g, c => `%${(c.codePointAt(0) ?? 0).toString(16).toUpperCase()}`)
	} catch {
		return null
	}
}

/**
 * Add a shop item, or edit one when `item` is given. The slug is fixed once an item exists, because orders and analytics refer to it. Per-person limit, stock and shelf order are left to their defaults (one per person, unlimited stock, first) and an edit never sends them, so an item that already has them keeps them.
 */
export function ShopItemForm({
	item,
	merchants,
}: {
	item?: ShopItemInitial
	merchants: readonly GrantCardMerchantOption[]
}) {
	const editing = item !== undefined
	const [form, setForm] = useState(
		item
			? {
					category: item.category,
					costUsd: item.costUsd === null ? "" : String(item.costUsd),
					description: item.description,
					grantCardMerchants: [...item.grantCardMerchants],
					id: item.id,
					imageUrl: item.imageUrl ?? "",
					name: item.name,
					priceCredits: String(item.priceCredits),
					requiresPrinterQualified: item.requiresPrinterQualified,
				}
			: blank,
	)
	const [saved, setSaved] = useState(false)
	const [uploading, setUploading] = useState(false)
	const { busy, error, run, setError } = useAction()
	const picker = useRef<HTMLInputElement>(null)

	async function uploadImage(file: File | undefined) {
		if (!file) return
		setUploading(true)
		setError(null)
		try {
			const { url } = await uploadFile(file, "shop")
			if (!url) throw new Error("Uploads have no public URL on this deployment (S3_PUBLIC_URL)")
			setForm(f => ({ ...f, imageUrl: url }))
		} catch (err) {
			setError(err instanceof Error ? err.message : "The image did not upload")
		} finally {
			setUploading(false)
		}
	}

	function submit(e: React.SubmitEvent) {
		e.preventDefault()
		setSaved(false)
		const fields = {
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the select only ever sets a catalogue category (see CATEGORIES)
			category: form.category as ShopItemCategory,
			costUsd: form.costUsd === "" ? null : Number(form.costUsd),
			description: form.description,
			grantCardMerchants: form.grantCardMerchants,
			imageUrl: form.imageUrl.trim() === "" ? null : form.imageUrl.trim(),
			name: form.name,
			priceCredits: Number(form.priceCredits),
			requiresPrinterQualified: form.requiresPrinterQualified,
		}
		void run(
			"submit",
			() =>
				rpcResult(() =>
					editing
						? rpc.admin.shop.updateItem({ ...fields, id: item.id })
						: rpc.admin.shop.createItem({ id: form.id, ...fields }),
				),
			() => {
				// An edit stays on the page; a create clears for the next one.
				if (editing) setSaved(true)
				else setForm(blank)
			},
		)
	}

	const previewUrl = previewImageUrl(form.imageUrl)

	return (
		<form className="hl-form-grid" onSubmit={submit} style={{ columnGap: "0.5rem" }}>
			{/* A callout is a grid cell of its own unless it spans the row, so it takes the whole width and pushes nothing into the fields' columns. */}
			{error ? (
				<div className="hl-form-wide">
					<Callout tone="danger">{error}</Callout>
				</div>
			) : null}
			{saved ? (
				<div className="hl-form-wide">
					<Callout>Saved.</Callout>
				</div>
			) : null}
			<Field
				hint={
					editing
						? "Fixed once the item exists: orders and analytics refer to it."
						: "Lowercase, hyphens. Appears in analytics, so it should not change."
				}
				label="Slug"
			>
				<TextInput
					className="hl-mono"
					onChange={e => setForm({ ...form, id: e.target.value })}
					pattern="[a-z0-9][a-z0-9-]*"
					readOnly={editing}
					required
					value={form.id}
				/>
			</Field>
			<Field label="Name">
				<TextInput onChange={e => setForm({ ...form, name: e.target.value })} required value={form.name} />
			</Field>
			<Field className="hl-form-wide" label="Description">
				<TextArea onChange={e => setForm({ ...form, description: e.target.value })} required value={form.description} />
			</Field>
			<Field hint="Printers are not listed in the shop; everything else is paid for in coins." label="Category">
				<Select
					onChange={e => {
						const picked = CATEGORIES.find(category => category.value === e.target.value)
						if (picked) setForm({ ...form, category: picked.value })
					}}
					value={form.category}
				>
					{CATEGORIES.map(c => (
						<option key={c.value} value={c.value}>
							{c.label}
						</option>
					))}
				</Select>
			</Field>
			<Field className="hl-form-wide" hint="Paste an https link, or upload one. Blank for no picture." label="Image">
				<div className="hl-row" style={{ alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
					<TextInput
						onChange={e => setForm({ ...form, imageUrl: e.target.value })}
						placeholder="https://…"
						style={{ flex: "1 1 16rem" }}
						type="url"
						value={form.imageUrl}
					/>
					<Button disabled={uploading} onClick={() => picker.current?.click()} type="button">
						{uploading ? "Uploading…" : "Upload"}
					</Button>
					<input
						accept={IMAGE_ACCEPT}
						hidden
						onChange={e => {
							const file = e.target.files?.[0]
							e.target.value = ""
							void uploadImage(file)
						}}
						ref={picker}
						type="file"
					/>
				</div>
				{previewUrl ? (
					// A plain img, as the shop itself shows it: next/image refuses any host not listed in next.config, and a pasted link can be anywhere. Staff paste any host into the item's image field
					<img
						alt=""
						src={previewUrl}
						style={{ height: "7rem", marginTop: "0.5rem", objectFit: "contain", width: "7rem" }}
					/>
				) : null}
			</Field>
			<div className="hl-row hl-form-wide" style={{ alignItems: "flex-start", gap: "1.25rem" }}>
				<Field label="Price (coins)">
					<TextInput
						min="0"
						onChange={e => setForm({ ...form, priceCredits: e.target.value })}
						style={{ width: "9rem" }}
						type="number"
						value={form.priceCredits}
					/>
				</Field>
				<Field hint="Per unit, tax and shipping included. Shown on the fulfillment sheet." label="Cost to us (USD)">
					<TextInput
						min="0"
						onChange={e => setForm({ ...form, costUsd: e.target.value })}
						step="0.01"
						type="number"
						value={form.costUsd}
					/>
				</Field>
			</div>
			{/* Not a Field: a Field wraps its controls in a label, and clicking a label's empty space presses its first button, which here was AliExpress. */}
			<fieldset
				className="hl-stack hl-stack--tight hl-form-wide"
				style={{ border: 0, gap: "0.25rem", margin: 0, minWidth: 0, padding: 0 }}
			>
				<legend className="hl-label-text" style={{ padding: 0 }}>
					Grant card merchants
				</legend>
				<div>
					{merchants.length === 0 ? (
						<p className="hl-hint" style={{ margin: 0 }}>
							No merchants yet.
						</p>
					) : (
						<div className="hl-chips">
							{merchants.map(merchant => {
								const selected = form.grantCardMerchants.includes(merchant.id)
								return (
									<button
										aria-pressed={selected}
										className="hl-chip"
										key={merchant.id}
										onClick={() =>
											setForm({
												...form,
												grantCardMerchants: selected
													? form.grantCardMerchants.filter(id => id !== merchant.id)
													: [...form.grantCardMerchants, merchant.id],
											})
										}
										type="button"
									>
										{merchant.name}
										<span className="hl-merchant-count">
											{merchant.idCount} {merchant.idCount === 1 ? "ID" : "IDs"}
										</span>
									</button>
								)
							})}
						</div>
					)}
				</div>
				<span className="hl-hint">
					The merchants a grant card for this item may be spent at. None means the card can be used anywhere. Manage the
					merchants and their IDs on the merchants page.
				</span>
			</fieldset>
			<label className="hl-row hl-form-wide" style={{ gap: "0.5rem" }}>
				<input
					checked={form.requiresPrinterQualified}
					onChange={e => setForm({ ...form, requiresPrinterQualified: e.target.checked })}
					type="checkbox"
				/>
				<span>Requires all five projects shipped</span>
			</label>
			<div className="hl-savebar hl-form-wide">
				<Button disabled={busy !== null || uploading} type="submit" variant="primary">
					{busy ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create item"}
				</Button>
			</div>
		</form>
	)
}
