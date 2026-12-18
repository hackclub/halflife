"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Button, Panel } from "@/components/platform/ui"
import { PLATFORM_HOME } from "@/lib/routes"
import { rpc, rpcErrorCode, rpcErrorMessage } from "@/lib/rpc/client"

/**
 * Delete the project, behind a second click. The server decides what may go (`deleteBlockReason`); `blocked` is that answer, so a project that cannot be deleted says why instead of offering a button that would refuse.
 *
 * A rejected project is wiped rather than deleted: the same soft delete, but the maker goes back to the trail, where the week's "create a project" checkpoint starts it over.
 */
export function DeleteProject({
	projectId,
	name,
	blocked,
	rejected,
}: {
	projectId: string
	name: string
	blocked: string | null
	rejected: boolean
}) {
	const router = useRouter()
	const [confirming, setConfirming] = useState(false)
	const [deleting, setDeleting] = useState(false)
	const [error, setError] = useState<string | null>(null)

	async function remove() {
		setDeleting(true)
		setError(null)
		try {
			await rpc.projects.deleteProject({ id: projectId })
			// Left in the deleting state: the page is on its way out.
			router.push(rejected ? PLATFORM_HOME : "/projects")
			router.refresh()
		} catch (err) {
			setError(
				rpcErrorCode(err)
					? rpcErrorMessage(err, "That did not delete. Try again.")
					: "Could not reach the server. Try again.",
			)
			setDeleting(false)
		}
	}

	return (
		<Panel className="bg-paper px-5 py-5 sm:px-6" radius={20} tone="line">
			<p className="text-[0.9rem] leading-snug text-navy-soft">
				{rejected
					? "This phase was rejected, so it can't be handed in again. Wiping it takes the project off your trail and your projects, so you can start the week over with a new one. Its journal entries stop counting toward your hours and streak. Reels you posted stay in the feed."
					: "Takes it off your trail and your projects. Its journal entries stop counting toward your hours and streak. Reels you posted stay in the feed."}
			</p>
			{blocked ? (
				<p className="hand mt-3 text-[0.84rem] text-navy-soft">{blocked}.</p>
			) : confirming ? (
				<div className="mt-3.5 grid gap-2.5">
					<p className="text-[0.9rem] font-extrabold text-navy">
						{rejected ? "Wipe" : "Delete"} {name}? You can&apos;t undo this yourself.
					</p>
					<div className="flex flex-wrap gap-2">
						<Button disabled={deleting} onClick={() => void remove()} size="sm" variant="coral">
							{deleting ? (rejected ? "Wiping…" : "Deleting…") : rejected ? "Yes, wipe it" : "Yes, delete it"}
						</Button>
						<Button disabled={deleting} onClick={() => setConfirming(false)} size="sm" variant="ghost">
							Cancel
						</Button>
					</div>
				</div>
			) : (
				<Button className="mt-3.5" onClick={() => setConfirming(true)} size="sm" variant="outline">
					{rejected ? "Wipe project" : "Delete project"}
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
