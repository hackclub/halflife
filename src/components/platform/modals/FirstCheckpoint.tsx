"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { OnboardingFlow } from "@/components/platform/onboarding/OnboardingFlow"
import { Button } from "@/components/platform/ui"
import { type OnboardingView, OnboardingViewSchema } from "@/lib/onboarding-view"
import { rpc, rpcErrorMessage } from "@/lib/rpc/client"
import { useStore, useStoreUi } from "@/lib/store"
import { Modal, ModalTitle } from "./Modal"

/**
 * The dashboard's Get started checkpoint. The standalone onboarding page is intentionally not a second implementation: this modal consumes the same onboarding state machine and view model as the server flow.
 */
export function FirstCheckpoint() {
	const { finishOnboarding } = useStore()
	const { setOpenCheckpoint, setPhase } = useStoreUi()
	const router = useRouter()
	const [view, setView] = useState<OnboardingView | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [attempt, setAttempt] = useState(0)

	useEffect(() => {
		let cancelled = false

		async function load() {
			setError(null)
			try {
				const { onboarding } = await rpc.onboarding.getState()
				const parsed = OnboardingViewSchema.safeParse(onboarding)
				if (!parsed.success) throw new Error("The onboarding state could not be loaded")
				if (!cancelled) setView(parsed.data)
			} catch (err) {
				if (!cancelled) setError(rpcErrorMessage(err, "The onboarding state could not be loaded"))
			}
		}

		void load()
		return () => {
			cancelled = true
		}
		// oxlint-disable-next-line react/exhaustive-effect-dependencies -- the retry button bumps attempt to run the load again; the body never reads it
	}, [attempt])

	const close = () => setOpenCheckpoint(null)

	if (error)
		return (
			<Modal accent="var(--color-gold-deep)" onClose={close} open>
				<ModalTitle sub={error}>Something went wrong</ModalTitle>
				<Button onClick={() => setAttempt(value => value + 1)} variant="outline">
					Try again
				</Button>
			</Modal>
		)

	if (!view)
		return (
			<Modal accent="var(--color-gold-deep)" onClose={close} open>
				<p className="hand text-navy-soft" role="status">
					Loading your project setup…
				</p>
			</Modal>
		)

	return (
		<Modal accent="var(--color-gold-deep)" onClose={close} open scrollKey={view.reached} size="xl">
			<OnboardingFlow
				initial={view}
				onComplete={() => {
					// Marked done before anything is closed, so the goal prompt – which is gated on it – is already up by the time this modal unmounts, rather than arriving a refresh later over the tab tour.
					finishOnboarding()
					setOpenCheckpoint(null)
					setPhase("tour")
					router.refresh()
				}}
			/>
		</Modal>
	)
}
