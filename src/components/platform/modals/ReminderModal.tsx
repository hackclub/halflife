"use client"

import type { Route } from "next"
import type { ReactNode } from "react"
import { Modal, ModalTitle } from "@/components/platform/modals/Modal"
import { Button, LinkButton } from "@/components/platform/ui"

/**
 * The due reminders' shared shell: coral modal, a footer note, a snooze, and the one call to action.
 *
 * The address and identity reminders differ only in their copy and destination; the shape (and the snooze-on-close behaviour) is one component's.
 */
export function ReminderModal({
	ctaHref,
	ctaLabel,
	footerNote,
	open,
	snooze,
	snoozeLabel,
	sub,
	title,
	children,
}: {
	children: ReactNode
	ctaHref: Route
	ctaLabel: string
	footerNote: string
	open: boolean
	snooze(): void
	snoozeLabel: string
	sub: string
	title: string
}) {
	return (
		<Modal
			accent="var(--color-coral)"
			footer={
				<>
					<p className="hand hidden min-w-0 flex-1 text-[0.78rem] text-navy-soft sm:block">{footerNote}</p>
					<Button onClick={snooze} variant="ghost">
						{snoozeLabel}
					</Button>
					<LinkButton href={ctaHref} rel="noopener noreferrer" target="_blank" variant="coral">
						{ctaLabel}
					</LinkButton>
				</>
			}
			onClose={snooze}
			open={open}
		>
			<ModalTitle sub={sub}>{title}</ModalTitle>

			<p className="text-[0.92rem] leading-relaxed text-navy-soft">{children}</p>
		</Modal>
	)
}
