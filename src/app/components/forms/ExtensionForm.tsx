"use client"
import { useState } from "react"
import { Button, Callout, TextInput } from "@/app/components/ui"
import { useBrowserValue, useClock } from "@/lib/browser-state"
import { toLocalInput } from "@/lib/deadline"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { DAY_MS } from "@/lib/time"
import { useAction } from "@/lib/use-action"

/**
 * Grant, move or clear an extension.
 *
 * An extension reopens passed weeks for journal entries and lets the work be submitted past a global close. The quick buttons count from whichever is later, now or the current extension, so pressing "+1 day" twice gives two.
 */
/** What an extension grant writes to: the user, one of their weeks, or one theme project. */
export type ExtensionTarget =
	| { kind: "themeProject"; projectId: string }
	| { kind: "user"; userId: string }
	| { kind: "week"; userId: string; week: number }

export function ExtensionForm({
	target,
	current,
}: Readonly<{
	/** Where the grant is written. */
	target: ExtensionTarget
	/** ISO string of the extension now on record, if any. */
	current: string | null
}>) {
	// The input shows the admin's own timezone, which only the browser knows, so it is blank on the server and filled in from the first client render. Typing overrides it, and the override holds only until the extension on record changes.
	const formatted = useBrowserValue(() => (current ? toLocalInput(new Date(current)) : ""), "")
	const [typed, setTyped] = useState<{ base: string | null; value: string } | null>(null)
	const value = typed?.base === current ? typed.value : formatted
	const { busy, error, run } = useAction()

	// Null until mounted. Until the clock arrives the extension on record is taken as live, so the server markup says "Extended" rather than "Expired", and the client's read straight after hydration corrects it.
	const now = useClock()
	const active = current !== null && (now === null || new Date(current) > now)

	function save(until: Date | null) {
		const submissionExtensionUntil = until?.toISOString() ?? null
		void run(
			"save",
			() =>
				rpcResult<unknown>(() =>
					target.kind === "user"
						? rpc.admin.updateUserFlags({ id: target.userId, submissionExtensionUntil })
						: target.kind === "week"
							? rpc.admin.setWeekExtension({ id: target.userId, submissionExtensionUntil, week: target.week })
							: rpc.admin.updateThemeProject({ id: target.projectId, submissionExtensionUntil }),
				),
			() => setTyped({ base: current, value: until ? toLocalInput(until) : "" }),
		)
	}

	function extendBy(days: number) {
		const base = active && current ? new Date(current).getTime() : Date.now()
		save(new Date(base + days * DAY_MS))
	}

	return (
		<div className="hl-stack hl-stack--tight">
			<p className="hl-hint" style={{ margin: 0 }} suppressHydrationWarning>
				{active && current
					? `Extended until ${new Date(current).toLocaleString()}`
					: current
						? `Expired ${new Date(current).toLocaleString()}`
						: "No extension"}
			</p>
			<form
				className="hl-manage-controls"
				onSubmit={e => {
					e.preventDefault()
					if (value) save(new Date(value))
				}}
			>
				<TextInput
					aria-label="Extend until"
					onChange={e => setTyped({ base: current, value: e.target.value })}
					style={{ maxWidth: "14rem" }}
					type="datetime-local"
					value={value}
				/>
				<div className="hl-manage-actions">
					<Button disabled={busy !== null || !value} type="submit">
						Set
					</Button>
					<Button disabled={busy !== null} onClick={() => extendBy(1)} type="button">
						+1 day
					</Button>
					<Button disabled={busy !== null} onClick={() => extendBy(3)} type="button">
						+3 days
					</Button>
					{current ? (
						<Button disabled={busy !== null} onClick={() => save(null)} type="button" variant="danger">
							Clear
						</Button>
					) : null}
				</div>
			</form>
			{error ? <Callout tone="danger">{error}</Callout> : null}
		</div>
	)
}
