"use client"

import { setAddressReminderOpen } from "@/components/platform/modals/address-reminder-open"
import { ReminderModal } from "@/components/platform/modals/ReminderModal"
import { useDueReminder } from "@/components/platform/modals/useDueReminder"
import { ADDRESS_REMINDER_KEY, ADDRESS_REMINDER_SNOOZE_MS, addressReminderDue } from "@/lib/address-reminder"
import { rpc } from "@/lib/rpc/client"

/** Where a maker adds or checks the address we ship to. */
const ADDRESSES_URL = "https://auth.hackclub.com/addresses"

async function readNeeded(): Promise<boolean | null> {
	try {
		const { needed } = await rpc.me.shippingAddressNeeded()
		return needed
	} catch {
		// An unreachable check leaves the reminder off; the next page load asks again.
		return null
	}
}

/**
 * Warns a maker whose approved design has no mailing address on file.
 *
 * The same shape as the NPS prompt and mounted in the shell rather than on one page, because an approved design is no longer something you only look at on the trail. It is dismissible, unlike NPS, and comes back after an hour (lib/address-reminder) – the work stays approved and address-less however many times it is closed.
 *
 * It waits its turn: the intro ceremony, the goal question and picker, an open checkpoint, the Doomscroller and the NPS prompt all own the screen first, so this never opens two dialogs at once. Return from Hack Club Auth and it checks again, so an address added while it was open makes it disappear rather than linger for the rest of the snooze. The identity reminder waits for this one to close, so the two never stack.
 */
export function AddressReminder({ blocked = false }: { blocked?: boolean }) {
	const { canShow, snooze } = useDueReminder({
		blocked,
		isDue: addressReminderDue,
		onCanShow: setAddressReminderOpen,
		readNeeded,
		snoozeMs: ADDRESS_REMINDER_SNOOZE_MS,
		storageKey: ADDRESS_REMINDER_KEY,
	})

	return (
		<ReminderModal
			ctaHref={ADDRESSES_URL}
			ctaLabel="Add my address"
			footerNote="We'll ask again shortly if it's still not set."
			open={canShow}
			snooze={snooze}
			snoozeLabel="Remind me later"
			sub="Your design was approved, but there's no mailing address on your Hack Club account. We need one for your funding paperwork and for anything you order in the shop."
			title="Add a mailing address"
		>
			Add a mailing address in Hack Club Auth and we&apos;ll pick it up automatically. Once it&apos;s saved there, this
			reminder stops.
		</ReminderModal>
	)
}
