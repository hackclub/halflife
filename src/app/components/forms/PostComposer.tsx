"use client"
import { useRouter } from "next/navigation"
import { type ReactNode, useRef, useState } from "react"
import { PhoneHandoff } from "@/app/components/forms/PhoneHandoff"
import { Button, Callout, Field, Panel, Select, TextArea, TextInput } from "@/app/components/ui"
import { rpc, rpcErrorCode, rpcErrorMessage } from "@/lib/rpc/client"
import { isTruthy } from "@/lib/truthy"
import { isVideoFile, VIDEO_ACCEPT, VIDEO_TYPE_MESSAGE } from "@/lib/uploads/video-accept"
import { uploadFile } from "@/lib/use-handoff"

export interface ComposerProject {
	id: string
	label: string
}

const KIND_OPTIONS = [
	{ label: "Just posting", value: "FREEFORM" },
	{ label: "Idea reel", value: "IDEA" },
	{ label: "Progress reel", value: "PROGRESS" },
	{ label: "Submission reel", value: "SUBMISSION" },
	{ label: "Announcement from HQ", value: "ANNOUNCEMENT" },
] as const

/**
 * Post a reel.
 *
 * Two requests, deliberately: the file goes straight to the bucket with a presigned URL and comes back as an object key, then the `feed.createPost` procedure records the reel. Keeping them apart means a failed post does not have to re-send the video, and the upload path stays the one place that talks to R2.
 *
 * The key is not trusted on the way back through: the server checks it belongs to the poster before it will attach it to anything.
 *
 * The form is one grid in two columns – sourcing the video and its caption on the left, the classification fields on the right – with the caller's `aside` slot above them, so a page can balance its two columns without splitting the form. On a narrow page the columns stack in reading order with the aside dropped to the very bottom, below the submit button (see `hl-compose-aside` in ops.css).
 */
export function PostComposer({
	aside,
	projects,
	canAnnounce,
}: Readonly<{ aside?: ReactNode; projects: readonly ComposerProject[]; canAnnounce: boolean }>) {
	const router = useRouter()
	const fileRef = useRef<HTMLInputElement>(null)
	const [caption, setCaption] = useState("")
	const [kind, setKind] = useState<(typeof KIND_OPTIONS)[number]["value"]>("FREEFORM")
	const [projectId, setProjectId] = useState<string>("")
	const [stage, setStage] = useState<"idle" | "uploading" | "posting">("idle")
	const [progress, setProgress] = useState(0)
	const [error, setError] = useState<string | null>(null)
	/**
	 * An object key that arrived from a phone. When set it stands in for the file input entirely – the bytes are already in R2, so there is nothing left to upload.
	 */
	const [handoffKey, setHandoffKey] = useState<string | null>(null)

	const busy = stage !== "idle"
	const kindOptions = KIND_OPTIONS.filter(option => canAnnounce || option.value !== "ANNOUNCEMENT")

	async function submit(e: React.SubmitEvent) {
		e.preventDefault()
		setError(null)

		const file = fileRef.current?.files?.[0]
		if (!file && !handoffKey) {
			setError("Record or pick a video first.")
			return
		}
		if (file && !isVideoFile(file)) {
			setError(VIDEO_TYPE_MESSAGE)
			return
		}

		try {
			let objectKey = handoffKey

			// A phone upload is already in the bucket; only a locally chosen file still has to be sent.
			if (!objectKey && file) {
				setStage("uploading")
				setProgress(0)
				;({ objectKey } = await uploadFile(file, "posts", setProgress))
			}

			if (!objectKey) {
				setError("Record or pick a video first.")
				return
			}

			setStage("posting")
			await rpc.feed.createPost({
				caption,
				kind,
				objectKey,
				themeProjectId: projectId === "" ? null : projectId,
			})

			setCaption("")
			setProjectId("")
			setHandoffKey(null)
			if (fileRef.current) fileRef.current.value = ""
			router.refresh()
		} catch (err) {
			// A refusal carries the server's reason; anything without a code never arrived.
			setError(
				rpcErrorCode(err)
					? rpcErrorMessage(err, "Could not post. Try again.")
					: "Could not reach the server. Try again.",
			)
		} finally {
			setStage("idle")
		}
	}

	return (
		<form className="hl-feed-grid" onSubmit={e => void submit(e)}>
			{error ? (
				<div className="hl-form-wide">
					<Callout tone="danger">{error}</Callout>
				</div>
			) : null}

			<div className="hl-stack hl-stack--tight">
				<Panel title="Record on your phone">
					<PhoneHandoff onReady={setHandoffKey} />
				</Panel>

				{handoffKey ? (
					<Callout>
						Using the video from your phone.{" "}
						<Button onClick={() => setHandoffKey(null)} type="button">
							Use a file instead
						</Button>
					</Callout>
				) : (
					<Field hint="mp4, webm or mov. Or record on your phone above." label="Video">
						<TextInput accept={VIDEO_ACCEPT} disabled={busy} ref={fileRef} type="file" />
					</Field>
				)}

				<Field label="Caption">
					<TextArea disabled={busy} maxLength={2000} onChange={e => setCaption(e.target.value)} value={caption} />
				</Field>
			</div>

			<div className="hl-stack hl-stack--tight hl-compose-side">
				{isTruthy(aside) ? <div className="hl-compose-aside">{aside}</div> : null}

				<Field label="What kind of reel is this?">
					<Select
						disabled={busy}
						onChange={e => {
							const found = kindOptions.find(option => option.value === e.target.value)
							if (found) setKind(found.value)
						}}
						value={kind}
					>
						{kindOptions.map(option => (
							<option key={option.value} value={option.value}>
								{option.label}
							</option>
						))}
					</Select>
				</Field>

				<Field hint="Optional. Idea and progress reels usually are." label="About a project?">
					<Select disabled={busy} onChange={e => setProjectId(e.target.value)} value={projectId}>
						<option value="">Not about a project</option>
						{projects.map(project => (
							<option key={project.id} value={project.id}>
								{project.label}
							</option>
						))}
					</Select>
				</Field>
			</div>

			<div className="hl-form-wide hl-stack hl-stack--tight">
				{stage === "uploading" ? (
					<div>
						<progress
							aria-label="Uploading the video"
							className="h-[0.6rem] w-full"
							max={1}
							value={progress < 1 ? progress : undefined}
						/>
						<p className="hl-hint">
							{progress < 1 ? `Uploading… ${Math.round(progress * 100)}%` : "Sent. Storing it…"}
						</p>
					</div>
				) : null}

				<div>
					<Button disabled={busy} type="submit" variant="primary">
						{stage === "uploading" ? "Uploading…" : stage === "posting" ? "Posting…" : "Post reel"}
					</Button>
				</div>
			</div>
		</form>
	)
}
