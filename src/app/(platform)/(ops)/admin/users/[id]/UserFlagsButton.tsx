"use client"

import { ActionButton } from "@/app/components/forms/ActionButton"
import { rpc } from "@/lib/rpc/client"

/**
 * Flag or clear one account's fraud flag, client-side so it can carry the typed RPC action.
 *
 * The user page is a server component, which cannot pass functions to `ActionButton` – this wrapper is the client seam, as in ModerationButtons.
 */
export function UserFlagsButton({ fraudFlagged, userId }: Readonly<{ fraudFlagged: boolean; userId: string }>) {
	return (
		<ActionButton
			action={() => rpc.admin.updateUserFlags({ fraudFlagged: !fraudFlagged, id: userId })}
			confirm={fraudFlagged ? "Let this account submit again?" : "Flagging blocks all submissions. Continue?"}
			label={fraudFlagged ? "Clear the flag" : "Flag this account"}
			tone={fraudFlagged ? "default" : "danger"}
			variant="default"
		/>
	)
}
