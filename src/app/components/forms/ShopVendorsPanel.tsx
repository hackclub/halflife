"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button, Callout, EmptyState, Field, Panel, TextInput } from "@/app/components/ui"
import { useConfirm } from "@/app/components/ui/useConfirm"
import { sendJson, useAction } from "@/lib/use-action"

export interface ShopVendorRow {
	archived: boolean
	id: string
	name: string
	purchaseCount: number
	sourceNote: string
}

/** The vendors prizes are bought from. An archived vendor keeps its history but can't be picked for a new purchase. */
export function ShopVendorsPanel({
	archived,
	vendors,
}: Readonly<{ archived: boolean; vendors: readonly ShopVendorRow[] }>) {
	return (
		<>
			{archived ? null : <NewVendorPanel />}
			{vendors.length === 0 ? (
				<Panel title={archived ? "Archived" : "Vendors"}>
					<EmptyState>{archived ? "No archived vendors." : "No vendors yet."}</EmptyState>
				</Panel>
			) : (
				vendors.map(vendor => <VendorPanel key={vendor.id} vendor={vendor} />)
			)}
		</>
	)
}

function NewVendorPanel() {
	const router = useRouter()
	const [name, setName] = useState("")
	const [sourceNote, setSourceNote] = useState("")
	const { busy, error, run } = useAction()

	function create() {
		void run(
			"create",
			() => sendJson("/api/admin/shop/vendors", { body: { name, sourceNote }, method: "POST" }),
			() => {
				setName("")
				setSourceNote("")
				router.refresh()
			},
		)
	}

	return (
		<Panel title="Add a vendor">
			{error ? <Callout tone="danger">{error}</Callout> : null}
			<div className="hl-field-pair hl-field-pair--wide">
				<Field label="Name">
					<TextInput onChange={event => setName(event.target.value)} value={name} />
				</Field>
				<Field
					hint="Anything worth knowing about buying here, for example the regional store or shipping limits."
					label="Note"
				>
					<TextInput onChange={event => setSourceNote(event.target.value)} value={sourceNote} />
				</Field>
			</div>
			<div className="hl-savebar">
				<Button disabled={busy !== null || name.trim() === ""} onClick={create} type="button" variant="primary">
					{busy === "create" ? "Adding…" : "Add vendor"}
				</Button>
			</div>
		</Panel>
	)
}

function VendorPanel({ vendor }: Readonly<{ vendor: ShopVendorRow }>) {
	const router = useRouter()
	const [name, setName] = useState(vendor.name)
	const [sourceNote, setSourceNote] = useState(vendor.sourceNote)
	const { busy, error, run, setError } = useAction()
	const { confirm, dialog } = useConfirm()

	function save() {
		void run(
			"save",
			() => sendJson(`/api/admin/shop/vendors/${vendor.id}`, { body: { name, sourceNote }, method: "PATCH" }),
			() => router.refresh(),
		)
	}

	async function archive() {
		const answer = await confirm({
			confirmLabel: "Archive vendor",
			message: `Archive ${vendor.name}? Its purchases keep their history, and it can be restored from the archived tab. It can't be picked for a new purchase while archived.`,
			title: `Archive ${vendor.name}`,
		})
		if (answer === null) return
		setError(null)
		void run(
			"archive",
			() => sendJson(`/api/admin/shop/vendors/${vendor.id}`, { body: { archived: true }, method: "PATCH" }),
			() => router.refresh(),
		)
	}

	function restore() {
		setError(null)
		void run(
			"restore",
			() => sendJson(`/api/admin/shop/vendors/${vendor.id}`, { body: { archived: false }, method: "PATCH" }),
			() => router.refresh(),
		)
	}

	return (
		<Panel
			actions={
				<span className="hl-hint">
					{vendor.purchaseCount === 1 ? "1 purchase" : `${vendor.purchaseCount} purchases`}
				</span>
			}
			title={vendor.name}
		>
			{error ? <Callout tone="danger">{error}</Callout> : null}
			<div className="hl-field-pair hl-field-pair--wide">
				<Field label="Name">
					<TextInput onChange={event => setName(event.target.value)} value={name} />
				</Field>
				<Field label="Note">
					<TextInput onChange={event => setSourceNote(event.target.value)} value={sourceNote} />
				</Field>
			</div>
			<div className="hl-row" style={{ alignItems: "center", gap: "0.75rem" }}>
				<Button disabled={busy !== null || name.trim() === ""} onClick={save} type="button" variant="primary">
					{busy === "save" ? "Saving…" : "Save changes"}
				</Button>
				{vendor.archived ? (
					<Button disabled={busy !== null} onClick={restore} type="button">
						{busy === "restore" ? "Restoring…" : "Restore"}
					</Button>
				) : (
					<Button disabled={busy !== null} onClick={() => void archive()} type="button">
						{busy === "archive" ? "Archiving…" : "Archive vendor"}
					</Button>
				)}
			</div>
			{dialog}
		</Panel>
	)
}
