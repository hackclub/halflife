"use client"

import Link from "next/link"
import { useSyncExternalStore } from "react"
import {
	getAddressReminderOpen,
	subscribeAddressReminderOpen,
} from "@/components/platform/modals/address-reminder-open"
import { ReminderModal } from "@/components/platform/modals/ReminderModal"
import { useDueReminder } from "@/components/platform/modals/useDueReminder"
import { IDENTITY_REMINDER_KEY, IDENTITY_REMINDER_SNOOZE_MS, identityReminderDue } from "@/lib/identity-reminder"
import { HELP_CHANNEL_URL } from "@/lib/routes"
import { rpc } from "@/lib/rpc/client"

/** Where a maker goes to verify their identity with Hack Club. */
const VERIFY_URL = "https://auth.hackclub.com"

async function readNeeded(): Promise<boolean | null> {
	try {
		const { needed } = await rpc.me.identityNeeded()
		return needed
	} catch {
		// An unreachable check leaves the reminder off; the next page load asks again.
		return null
	}
}

/**
 * Asks an approved maker to verify their identity with Hack Club.
 *
 * The same shape as the address reminder, and a nudge rather than a gate: it can be closed, it comes back a day later, and nothing on the site waits for it. Verification is slow on HCA's side, so the copy says so and says the work can carry on in the meantime. It waits its turn like the other prompts, and it re-checks when the maker returns from HCA so a finished verification makes it go away.
 */
export function IdentityReminder({ blocked = false }: { blocked?: boolean }) {
	const addressOpen = useSyncExternalStore(subscribeAddressReminderOpen, getAddressReminderOpen, () => false)
	const { canShow, snooze } = useDueReminder({
		blocked,
		isDue: identityReminderDue,
		readNeeded,
		snoozeMs: IDENTITY_REMINDER_SNOOZE_MS,
		storageKey: IDENTITY_REMINDER_KEY,
		suppressed: addressOpen,
	})

	return (
		<ReminderModal
			ctaHref={VERIFY_URL}
			ctaLabel="Verify my identity"
			footerNote="We'll check again when you come back."
			open={canShow}
			snooze={snooze}
			snoozeLabel="Remind me tomorrow"
			sub="Your design is approved, and grants and shop orders wait on this. Hack Club takes a while to check, so there is nothing you need to do while you wait: keep building, and this goes away once it is done."
			title="Verify your identity"
		>
			Verify with Hack Club Auth. Once it is confirmed, we pick it up the next time you come back to Half Life. If
			verification keeps failing or never arrives, open a ticket in{" "}
			<Link
				className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
				href={HELP_CHANNEL_URL}
				rel="noopener noreferrer"
				target="_blank"
			>
				#half-life-help
			</Link>{" "}
			and we can sort it out with you.
		</ReminderModal>
	)
}
