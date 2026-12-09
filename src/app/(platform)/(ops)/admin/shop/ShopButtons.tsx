"use client"

import { ActionButton } from "@/app/components/forms/ActionButton"
import { rpc } from "@/lib/rpc/client"

/**
 * The shop catalogue buttons, client-side so they can carry typed RPC actions.
 *
 * The shop page is a server component, which cannot pass functions to `ActionButton` – these wrappers are the client seam, as in ModerationButtons.
 */

/** Retire an active item, or re-list a retired one. */
export function ShopItemActiveButton({ active, id }: Readonly<{ active: boolean; id: string }>) {
	return active ? (
		<ActionButton
			action={() => rpc.admin.shop.retireItem({ id })}
			confirm="Retire this item? Existing orders keep working."
			label="Retire"
			variant="danger"
		/>
	) : (
		<ActionButton action={() => rpc.admin.shop.updateItem({ active: true, id })} label="Re-list" variant="primary" />
	)
}

/** Switch a sales region on or off; off falls everyone on it back to base pricing. */
export function ShopRegionToggleButton({ active, id }: Readonly<{ active: boolean; id: string }>) {
	return (
		<ActionButton
			action={() => rpc.admin.shop.updateRegion({ active: !active, id })}
			confirm={active ? "Switch this region off? Everyone on it falls back to base pricing." : "Switch this region on?"}
			label={active ? "Switch off" : "Switch on"}
		/>
	)
}
