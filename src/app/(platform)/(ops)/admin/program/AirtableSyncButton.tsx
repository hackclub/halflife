"use client"

import { ActionButton } from "@/app/components/forms/ActionButton"
import type { Phase } from "@/lib/enums"
import { rpc } from "@/lib/rpc/client"

/**
 * Replay one submission's Airtable row write, client-side so it can carry the typed RPC action.
 *
 * The program page is a server component, which cannot pass functions to `ActionButton` – this wrapper is the client seam, as in ModerationButtons.
 */
export function AirtableSyncButton({ phase, themeProjectId }: Readonly<{ phase: Phase; themeProjectId: string }>) {
	return (
		<ActionButton action={() => rpc.admin.syncThemeProjectToAirtable({ id: themeProjectId, phase })} label="Retry" />
	)
}
