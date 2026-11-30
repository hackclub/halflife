"use client"

import { useId, useState } from "react"
import { IconPencil } from "@/components/platform/icons"
import { Button } from "@/components/platform/ui"
import { getStarterProject, STARTER_PROJECT_TIER, starterProjectsFor } from "@/lib/config/onboarding"
import { MIN_HOURS_PER_WEEK, printerById, submitFloorFor } from "@/lib/config/printers"
import { DESIGN_WEEKS, MIN_PROJECT_DESCRIPTION_CHARS, THEMES } from "@/lib/config/program"
import { getTier } from "@/lib/config/tiers"
import { cx } from "@/lib/cx"
import { ParticipantGoal } from "@/lib/enums"
import { validateRepoField } from "@/lib/repo"
import { README_GUIDE_URL } from "@/lib/routes"
import { useStore } from "@/lib/store"
import type { Project } from "@/lib/types"
import { DetailsStarterPicker } from "./DetailsStarterPicker"
import { DetailsTierPicker } from "./DetailsTierPicker"

/**
 * The project's own details – name, description, repo and tier – read as the page's heading, and changed together behind one pencil.
 *
 * One editor rather than a pencil per field, because they are one decision: what this project is, where it lives, and what it is asking for. Editing swaps the block for a form in place, so nothing around it moves far, and Save sends everything that changed in one request, which is also how the server's refusal comes back as one message rather than four.
 *
 * The tier has two rules the form keeps. A starter project is scoped to tier 1, so its tier is never offered. And once the design week is handed in the tier is the claim a reviewer is deciding on, so it is shown but not editable. Every other tier stays pickable, including ones the hours do not cover yet: until you submit, a tier is a plan, and the line under each one says what it costs. The refusal stays in the submit sheet, where the claim is made.
 */
export function ProjectDetails({
	project,
	hours,
	tierLocked,
	locked,
	descriptionLocked,
	meta,
	unsubmit,
}: {
	project: Project
	/** Hours logged in the design week, for what each tier would ask. */
	hours: number
	/** The design decision is approved, so the tier is final. */
	tierLocked: boolean
	/** Why nothing here can change right now, or null when it can. */
	locked: string | null
	/** Why the description alone cannot change, or null when it can. */
	descriptionLocked: string | null
	/** The facts under the description while reading: progress, then what it is. */
	meta: React.ReactNode
	/** Take the phase in review back out of it, when one is. */
	unsubmit?: { label: string; run(): Promise<string | null> }
}) {
	const [editing, setEditing] = useState(false)
	const lockedId = useId()
	// A decided design freezes the details but not the words: the build still needs a description of its own, and the submit gate refuses one below its floor. The button opens a description-only form in that case.
	const descriptionOnly = Boolean(locked) && !descriptionLocked
	const editDisabled = Boolean(locked) && Boolean(descriptionLocked)
	// Two steps, in place: unsubmitting pulls the week out of the review queue, so the first press asks, and the second does it.
	const [confirming, setConfirming] = useState(false)
	const [unsubmitting, setUnsubmitting] = useState(false)
	const [unsubmitError, setUnsubmitError] = useState<string | null>(null)

	async function takeBack() {
		if (!unsubmit) return
		setUnsubmitting(true)
		setUnsubmitError(null)
		const refused = await unsubmit.run()
		setUnsubmitting(false)
		if (refused) setUnsubmitError(refused)
		else setConfirming(false)
	}

	if (editing)
		return (
			<DetailsForm
				detailsLock={locked}
				hours={hours}
				onDone={() => setEditing(false)}
				project={project}
				tierLocked={tierLocked}
			/>
		)

	return (
		<div>
			<div className="flex items-start gap-3">
				<h1 className="min-w-0 flex-1 text-[1.5rem] leading-tight font-extrabold tracking-[-0.03em] text-balance [overflow-wrap:anywhere] text-navy sm:text-[1.9rem]">
					{project.name}
				</h1>
				{/* Always where it lives, even while it cannot be used: a control that disappears sends the reader looking for it. Shut, it says why right underneath, instead of at the foot of the block. */}
				<div className="mt-1 flex shrink-0 flex-col items-end gap-1">
					<Button
						aria-describedby={editDisabled ? lockedId : undefined}
						disabled={editDisabled}
						onClick={() => setEditing(true)}
						size="sm"
						title={(editDisabled ? locked : null) ?? undefined}
						variant="outline"
					>
						<IconPencil className="text-sm" /> {descriptionOnly ? "Edit description" : "Edit details"}
					</Button>
					{editDisabled && (
						<p className="hand max-w-56 text-right text-[0.78rem] leading-snug text-navy-soft" id={lockedId}>
							{locked}.
						</p>
					)}
					{descriptionOnly && (
						<p className="hand max-w-80 text-right text-[0.78rem] leading-snug text-navy-soft">
							{locked}. You can still update the description for the build.
						</p>
					)}
					{unsubmit
						&& (confirming ? (
							<div className="flex max-w-64 flex-col items-end gap-1.5 text-right">
								<p className="text-[0.82rem] leading-snug text-navy">
									Take {unsubmit.label} out of review? You can submit it again when you&apos;re done.
								</p>
								<div className="flex gap-1.5">
									<Button disabled={unsubmitting} onClick={() => setConfirming(false)} size="sm" variant="ghost">
										Keep it in
									</Button>
									<Button disabled={unsubmitting} onClick={() => void takeBack()} size="sm" variant="solid">
										{unsubmitting ? "Unsubmitting…" : "Unsubmit"}
									</Button>
								</div>
							</div>
						) : (
							<Button
								className="-mr-3.5"
								onClick={() => {
									setUnsubmitError(null)
									setConfirming(true)
								}}
								size="sm"
								variant="ghost"
							>
								Unsubmit {unsubmit.label}
							</Button>
						))}
					{unsubmitError && (
						<p className="hand max-w-64 text-right text-[0.78rem] leading-snug text-coral-deep" role="alert">
							{unsubmitError}
						</p>
					)}
				</div>
			</div>

			<p className="mt-3 max-w-[62ch] text-[0.95rem] leading-relaxed whitespace-pre-line [overflow-wrap:anywhere] text-navy-soft">
				{project.description || <span className="hand">no description yet.</span>}
			</p>
			{project.starterProjectId ? (
				<p className="hand mt-2 text-[0.84rem] text-navy-soft">
					Built from the {getStarterProject(project.starterProjectId)?.title ?? "starter project"} starter
					{/* Picked the wrong one by accident: the picker lives in Edit details. */}
					<span aria-hidden="true"> · </span>wrong one? Pick another any time in Edit details.
				</p>
			) : null}

			{meta}
		</div>
	)
}

// Not inputClass: its drawn outline cannot render on a field, which leaves a white box on the white panel that reads as plain text rather than an input.
const field =
	"block w-full rounded-xl border-2 border-field bg-black/[.02] px-4 py-3 text-navy outline-none placeholder:text-navy-faint transition-colors hover:border-navy-soft focus:border-violet focus:bg-white aria-invalid:border-coral-deep"

function DetailsForm({
	project,
	hours,
	tierLocked,
	detailsLock,
	onDone,
}: {
	project: Project
	hours: number
	tierLocked: boolean
	detailsLock: string | null
	onDone(): void
}) {
	const { updateProject, goalId, participantGoal } = useStore()
	const id = useId()
	const [name, setName] = useState(project.name)
	const [description, setDescription] = useState(project.description)
	const [repo, setRepo] = useState(project.githubRepo ?? "")
	const [tier, setTier] = useState<1 | 2 | 3>(project.tier)
	const [starterId, setStarterId] = useState<string | null>(project.starterProjectId ?? null)
	const [saving, setSaving] = useState(false)
	const [error, setError] = useState<{ field: "name" | "repo" | null; message: string } | null>(null)

	// The week's starters, as at creation – offered to everyone here, so a custom project can switch to one and back. The tier-1 scoping is what keeps a starter a starter, not who was offered it during onboarding. A project already on one keeps a way off it even when the week offers nothing, so a wrong pick is never stuck.
	const designWeek = project.weekId > DESIGN_WEEKS ? project.weekId - DESIGN_WEEKS : project.weekId
	const theme = THEMES[designWeek - 1]?.id
	const starters = theme ? starterProjectsFor(theme) : []
	const showStarterPicker =
		starters.length > 0 || (project.starterProjectId !== null && project.starterProjectId !== undefined)

	const takingStarter = starterId !== null
	const tierEditable = !takingStarter && !tierLocked
	// A longer starter (the MIDI keyboard) is deliberately past the usual Tier 1 pace, so the "about N hours, no more" warning below would be wrong for it.
	const selectedStarter = starterId === null ? undefined : getStarterProject(starterId)

	// The printer goal every hour is paced against, and only when the person is actually saving toward one: "funding for all/some weeks" goals have no machine to pace to, so nothing should warn against their tier or their starter.
	const goal = printerById(goalId)
	const selectedTier = getTier(tier)
	const readyToSubmit = selectedTier !== undefined && hours >= submitFloorFor(selectedTier.fundingHours)
	const pacingToPrinter = participantGoal === null || participantGoal === ParticipantGoal.PRINTER
	const hotGoal = pacingToPrinter && goal.hoursPerWeek > MIN_HOURS_PER_WEEK

	function takeStarter(chosen: string) {
		setStarterId(chosen)
		// A starter is scoped to tier 1 from the start, so taking one carries the tier with it – the server holds the same rule.
		setTier(STARTER_PROJECT_TIER)
	}

	async function save() {
		if (!name.trim()) return setError({ field: "name", message: "A project needs a name." })
		const { url, error: repoError } = validateRepoField(repo)
		if (repoError) return setError({ field: "repo", message: repoError })

		// Only what changed, so an untouched tier is never re-sent against a server rule it does not need to meet. Taking a starter always carries tier 1 with it when the project is not already there – the server refuses a starter at any other tier. A description-only form is held to the one field it shows.
		const patch = detailsLock
			? description.trim() === project.description.trim()
				? {}
				: { description: description.trim() }
			: {
					...(name.trim() === project.name ? {} : { name: name.trim() }),
					...(description.trim() === project.description.trim() ? {} : { description: description.trim() }),
					...(url === (project.githubRepo ?? null) ? {} : { githubRepo: url }),
					...(starterId === (project.starterProjectId ?? null) ? {} : { starterProjectId: starterId }),
					...(takingStarter && project.tier !== STARTER_PROJECT_TIER
						? { tier: STARTER_PROJECT_TIER }
						: tierEditable && tier !== project.tier
							? { tier }
							: {}),
				}
		if (Object.keys(patch).length === 0) return onDone()

		setSaving(true)
		setError(null)
		const refused = await updateProject(project.id, patch)
		setSaving(false)
		if (refused) setError({ field: null, message: refused })
		else onDone()
	}

	// A decided design leaves only the words editable: hide the fields that cannot change rather than showing a form full of disabled controls. The patch `save` builds still carries only what differs, which here can only be the description.
	if (detailsLock)
		return (
			<form
				aria-label="Edit project description"
				className="grid gap-4"
				onKeyDown={e => {
					if (e.key === "Escape" && !saving) onDone()
				}}
				onSubmit={e => {
					e.preventDefault()
					void save()
				}}
			>
				<p className="hand text-[0.84rem] leading-snug text-navy-soft">
					{detailsLock}. You can still update the description for the build.
				</p>
				<div className="grid gap-1.5">
					<label className="label text-violet-deep" htmlFor={`${id}-desc`}>
						Description
					</label>
					<textarea
						className={cx(field, "resize-y text-[0.92rem] leading-relaxed")}
						id={`${id}-desc`}
						maxLength={4000}
						onChange={e => {
							setDescription(e.target.value)
							if (error) setError(null)
						}}
						placeholder="What it is, and what it will do when it works."
						rows={6}
						value={description}
					/>
					<p
						className={cx(
							"hand text-[0.78rem] leading-snug",
							description.trim().length < MIN_PROJECT_DESCRIPTION_CHARS ? "text-coral-deep" : "text-navy-soft",
						)}
					>
						{description.trim().length}/{MIN_PROJECT_DESCRIPTION_CHARS} characters. A week needs at least{" "}
						{MIN_PROJECT_DESCRIPTION_CHARS} to submit.
					</p>
				</div>
				{error && (
					<p className="text-[0.84rem] font-semibold text-coral-deep" role="alert">
						{error.message}
					</p>
				)}
				<div className="flex flex-wrap gap-2">
					<Button disabled={saving} size="sm" type="submit" variant="solid">
						{saving ? "Saving…" : "Save description"}
					</Button>
					<Button disabled={saving} onClick={onDone} size="sm" type="button" variant="ghost">
						Cancel
					</Button>
				</div>
			</form>
		)

	return (
		<form
			aria-label="Edit project details"
			className="grid gap-4"
			onKeyDown={e => {
				if (e.key === "Escape" && !saving) onDone()
			}}
			onSubmit={e => {
				e.preventDefault()
				void save()
			}}
		>
			<div className="grid gap-1.5">
				<label className="label text-violet-deep" htmlFor={`${id}-name`}>
					Project name
				</label>
				<input
					aria-invalid={error?.field === "name" || undefined}
					className={cx(field, "text-[1.05rem] font-extrabold")}
					id={`${id}-name`}
					maxLength={120}
					onChange={e => {
						setName(e.target.value)
						if (error) setError(null)
					}}
					value={name}
				/>
			</div>

			<div className="grid gap-1.5">
				<label className="label text-violet-deep" htmlFor={`${id}-desc`}>
					Description
				</label>
				<textarea
					className={cx(field, "resize-y text-[0.92rem] leading-relaxed")}
					id={`${id}-desc`}
					maxLength={4000}
					onChange={e => setDescription(e.target.value)}
					placeholder="What it is, and what it will do when it works."
					rows={4}
					value={description}
				/>
				<p
					className={cx(
						"hand text-[0.78rem] leading-snug",
						description.trim().length < MIN_PROJECT_DESCRIPTION_CHARS ? "text-coral-deep" : "text-navy-soft",
					)}
				>
					{description.trim().length}/{MIN_PROJECT_DESCRIPTION_CHARS} characters. A week needs at least{" "}
					{MIN_PROJECT_DESCRIPTION_CHARS} to submit.
				</p>
			</div>

			<div className="grid gap-1.5">
				<label className="label text-violet-deep" htmlFor={`${id}-repo`}>
					Repo link
				</label>
				<input
					aria-invalid={error?.field === "repo" || undefined}
					autoComplete="url"
					className={cx(field, "text-[0.9rem]")}
					id={`${id}-repo`}
					inputMode="url"
					onChange={e => {
						setRepo(e.target.value)
						if (error) setError(null)
					}}
					placeholder="github.com/you/your-project"
					spellCheck={false}
					value={repo}
				/>
				<p className="text-[0.78rem] leading-snug text-navy-soft">
					Your repo needs a README that says what the project is, how it works, and shows at least two photos of it,
					with at least 200 characters of text over at least 3 lines once images are removed.{" "}
					<a
						className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
						href={README_GUIDE_URL}
						rel="noopener noreferrer"
						target="_blank"
					>
						See how to write one
					</a>
					.
				</p>
			</div>

			{showStarterPicker && (
				<DetailsStarterPicker
					goal={goal}
					hotGoal={hotGoal}
					project={project}
					selectedStarter={selectedStarter}
					setStarterId={setStarterId}
					setTier={setTier}
					starterId={starterId}
					starters={starters}
					takeStarter={takeStarter}
					takingStarter={takingStarter}
				/>
			)}

			<DetailsTierPicker
				goal={goal}
				hours={hours}
				pacingToPrinter={pacingToPrinter}
				project={project}
				readyToSubmit={readyToSubmit}
				setTier={setTier}
				takingStarter={takingStarter}
				tier={tier}
				tierEditable={tierEditable}
			/>

			{error && (
				<p className="text-[0.84rem] font-semibold text-coral-deep" role="alert">
					{error.message}
				</p>
			)}

			<div className="flex flex-wrap gap-2">
				<Button disabled={saving} size="sm" type="submit" variant="solid">
					{saving ? "Saving…" : "Save details"}
				</Button>
				<Button disabled={saving} onClick={onDone} size="sm" type="button" variant="ghost">
					Cancel
				</Button>
			</div>
		</form>
	)
}
