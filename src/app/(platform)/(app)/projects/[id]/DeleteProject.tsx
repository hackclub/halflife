"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button, Panel } from "@/components/platform/ui"
import { errorMessage } from "@/lib/api-error"

/**
 * Delete the project, behind a second click. The server decides what may go (`deleteBlockReason`); `blocked` is that answer, so a project that cannot be deleted says why instead of offering a button that would refuse.
 */
export function DeleteProject({
	projectId,
	name,
	blocked,
}: {
	projectId: string
	name: string
	blocked: string | null
}) {
	const router = useRouter()
	const [confirming, setConfirming] = useState(false)
	const [deleting, setDeleting] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function remove() {
		setDeleting(true)
		setError(null)
		try {
			const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" })
			if (!res.ok) {
				const payload: unknown = await res.json().catch(() => null)
				setError(errorMessage(payload, `That did not delete (${res.status})`))
				setDeleting(false)
				return
			}
			// Left in the deleting state: the page is on its way out.
			router.push("/projects")
			router.refresh()
		} catch {
			setError("Could not reach the server. Try again.")
			setDeleting(false)
		}
	}

	return (
		<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
			<p className="text-[0.9rem] leading-snug text-navy-soft">
				Takes it off your trail and your projects. Its journal entries stop counting toward your hours and streak. Reels
				you posted stay in the feed.
			</p>
			{blocked ? (
				<p className="hand mt-3 text-[0.84rem] text-navy-soft">{blocked}.</p>
			) : confirming ? (
				<div className="mt-3.5 grid gap-2.5">
					<p className="text-[0.9rem] font-extrabold text-navy">Delete {name}? You can&apos;t undo this yourself.</p>
					<div className="flex flex-wrap gap-2">
						<Button disabled={deleting} onClick={() => void remove()} size="sm" variant="coral">
							{deleting ? "Deleting…" : "Yes, delete it"}
						</Button>
						<Button disabled={deleting} onClick={() => setConfirming(false)} size="sm" variant="ghost">
							Cancel
						</Button>
					</div>
				</div>
			) : (
				<Button className="mt-3.5" onClick={() => setConfirming(true)} size="sm" variant="outline">
					Delete project
				</Button>
			)}
			{error && (
				<p className="mt-2.5 text-[0.82rem] font-semibold text-coral-deep" role="alert">
					{error}
				</p>
			)}
		</Panel>
	)
}
