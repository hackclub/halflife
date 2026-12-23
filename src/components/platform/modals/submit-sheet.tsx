"use client"

import { type Dispatch, type ReactNode, type SetStateAction, useState } from "react"
import { fundingAgreementMissing, partsFunding } from "@/lib/bom-policy"
import type { BomLine } from "@/lib/bom-schema"
import { usesStarterDefaultDescription } from "@/lib/config/onboarding"
import { type PrinterGoal, paceTarget, printerById, submitFloorFor } from "@/lib/config/printers"
import { MIN_PROJECT_DESCRIPTION_CHARS, WARMUP_WEEK_ID } from "@/lib/config/program"
import { ENTRY_TIER, getTier, type Tier } from "@/lib/config/tiers"
import { draftIdFor } from "@/lib/draft-scope"
import { PhaseStatus } from "@/lib/enums"
import type { RepoCheckResult } from "@/lib/repo-checks"
import { SUBMISSION_LIMIT } from "@/lib/resubmissions"
import { useStore, useStoreUi } from "@/lib/store"
import type { Checkpoint, Project, Week } from "@/lib/types"
import { isWeeksProject, weekName } from "./checkpoint-shared"
import { useClosingReel } from "./closing-reel"
import { useFundingDecline } from "./funding-decline"
import type { UploadedImage } from "./ImageUploads"
import type { SubmissionReel } from "./SubmissionReelPicker"
import { useSubmitBom } from "./submit-bom"
import { useSubmitDraft } from "./submit-draft"
import { canAdvance as canAdvanceFrom, nextBlocker as nextBlockerFor, type SubmitGates } from "./submit-gates"

export interface SubmitSheet {
	acknowledgedAll: boolean
	acknowledgedLimit: boolean
	acknowledgedNoMore: boolean
	bom: { items: BomLine[]; taxShippingUsd: number } | null
	bomEmpty: boolean
	bomError: string | null
	bomOverCap: boolean
	bomTotal: number
	canAdvance: boolean
	carts: UploadedImage[]
	changesSinceLast: string
	clip: string | null
	closeSheet(): void
	closingPostId: string | null
	/** The box that asks before declining funding. Rendered by the sheet, so it sits inside the modal. */
	confirmDialog: ReactNode
	declinedFunding: boolean
	descriptionLength: number
	descriptionReady: boolean
	discardDraft(): void
	draftRestored: boolean
	extraNotes: string
	failureHowToFix: string
	failureWhatBroke: string
	firmwareMissing: boolean
	funding: { shortfallUsd: number; totalUsd: number }
	fundingDeclined: boolean
	goal: PrinterGoal
	hasCover: boolean
	hasDraft: boolean
	hours: number
	isBuild: boolean
	nextBlocker(): string | null
	noMicrocontroller: boolean
	otherRepoBlocker: boolean
	outOfSubmissions: boolean
	owed: number
	partialFunding: boolean
	project: Project | undefined
	reelCheckpointId: string
	repoReady: boolean
	repoResult: RepoCheckResult | null
	resubmitting: boolean
	reuseClosingReel(reel: SubmissionReel | null): void
	selectedTier: Tier
	setAcceptsPartialFunding: Dispatch<SetStateAction<boolean>>
	setAcknowledgedAll: Dispatch<SetStateAction<boolean>>
	setAcknowledgedLimit: Dispatch<SetStateAction<boolean>>
	setAcknowledgedNoMore: Dispatch<SetStateAction<boolean>>
	setCarts: Dispatch<SetStateAction<UploadedImage[]>>
	setChangesSinceLast: Dispatch<SetStateAction<string>>
	setClip: Dispatch<SetStateAction<string | null>>
	setClipUrl: Dispatch<SetStateAction<string | null>>
	setClosingPostId: Dispatch<SetStateAction<string | null>>
	setDeclinedFunding: Dispatch<SetStateAction<boolean>>
	setExtraNotes: Dispatch<SetStateAction<string>>
	setFailureHowToFix: Dispatch<SetStateAction<string>>
	setFailureWhatBroke: Dispatch<SetStateAction<string>>
	setNoMicrocontroller: Dispatch<SetStateAction<boolean>>
	setRepoResult: Dispatch<SetStateAction<RepoCheckResult | null>>
	setStep: Dispatch<SetStateAction<number>>
	setTier: Dispatch<SetStateAction<1 | 2 | 3>>
	setWorks: Dispatch<SetStateAction<"yes" | "no" | null>>
	starterDescriptionReady: boolean
	step: number
	submissionsLeft: number
	submissionsUsed: number
	submit(): Promise<void>
	submitError: string | null
	submitting: boolean
	tier: 1 | 2 | 3
	tierFloor(fundingHours: number): number
	tierShort(fundingHours: number): number
	toggleDeclinedFunding(): void
	total: number
	week: Week
	works: "yes" | "no" | null
}

/**
 * The submit sheet's state, derived gates and hand-in sequence, kept apart from its markup.
 *
 * Everything that decides whether the next button is live lives here, so the steps and the footer read one answer instead of recomputing it three ways.
 */
export function useSubmitSheet(checkpoint: Checkpoint): SubmitSheet {
	const {
		submitPhase,
		postReel,
		projects,
		setProjectTier,
		weekOfCheckpoint,
		hoursOf,
		printerFund,
		pendingCoins,
		goalId,
		statusOf,
		projectIdByWeek,
		viewer,
	} = useStore()
	const { setOpenCheckpoint, setSharePost, setSubmittedReceipt } = useStoreUi()
	// Pinned for as long as the sheet is open, so a refresh cannot move a draft being typed.
	// oxlint-disable-next-line react/hook-use-state
	const [draftId] = useState(() => draftIdFor({ projectIdByWeek, viewer }, checkpoint.id))
	const week = weekOfCheckpoint(checkpoint)
	const isBuild = week.phase === "build"

	// The week is long enough to hand in – that gate is the trail's, and this node would be locked otherwise. What is left to say is whether it was long enough for the machine actually on the wall. A surplus earned in an earlier week pays for a thin one, so this reads the running total against the pace rather than this week against its target.
	//
	// The running total is the fund plus what unreviewed weeks will earn. Coins are minted at approval, so the fund alone reads this very week – the one being handed in, which nobody can have reviewed yet – as earning nothing, and warned everyone on every submit.
	const goal = printerById(goalId)
	const owed = Math.max(0, Math.ceil(paceTarget(goal, week.id) - printerFund - pendingCoins(week.id)))

	// The fallback is for a season sheet opened before its project row landed; it must never pick the warm-up project, which has no season week.
	const project =
		projects.find(p => isWeeksProject(week, p)) ?? projects.find(p => p.weekId !== WARMUP_WEEK_ID) ?? projects[0]
	// Handing a returned phase in again is a resubmission, and the budget rides on the project from the store. It is said here before the sheet is filled in, because the server refuses it either way and a maker deserves to know at the start rather than at the button.
	const resubmitting = statusOf(week) === "update_requested"
	const submissionsUsed = project?.submissions?.[week.phase] ?? 0
	const submissionsLeft = Math.max(0, SUBMISSION_LIMIT - submissionsUsed)
	const outOfSubmissions = resubmitting && submissionsLeft === 0

	const [step, setStep] = useState(1)
	// R2 object keys, not flags: what these ask for is evidence, and a boolean was letting the form take a file and drop it on the floor. Several screenshots, because one order is often split across vendors and one checkout page is not always one screen tall.
	const [carts, setCarts] = useState<UploadedImage[]>([])
	const [tier, setTier] = useState<1 | 2 | 3>(project?.tier ?? 1)
	// Makers who want nothing from the parts fund can hand in an empty BOM: the box states it, a confirm makes sure, and the flag is what lets the sheet past step 2 without carts.
	const [declinedFunding, setDeclinedFunding] = useState(false)
	// A cart past the tier's funding: the maker ticks this to say they will cover the shortfall themselves. Held in local state like the decline above, because it is a statement about this hand-in and the server re-reads the numbers before it believes it.
	const [acceptsPartialFunding, setAcceptsPartialFunding] = useState(false)
	// A Displays project can have no microcontroller, and so no firmware to hand in. This is the maker's confirmation of that; the server honours it only when firmware is the one check missing.
	const [noMicrocontroller, setNoMicrocontroller] = useState(false)
	const { clip, clipUrl, closingPostId, reuseClosingReel, setClip, setClipUrl, setClosingPostId } = useClosingReel()
	// Handed in: the reel that closed the week is offered for posting online. The choice of working or not, the failure write-up's two halves (handed in instead of a demo video when the build does not work yet), and the reviewer notes are autosaved to this browser as they are typed.
	const {
		changesSinceLast,
		clearDraft,
		discardDraft,
		draftRestored,
		extraNotes,
		failureHowToFix,
		failureWhatBroke,
		hasDraft,
		setChangesSinceLast,
		setExtraNotes,
		setFailureHowToFix,
		setFailureWhatBroke,
		setWorks,
		works,
	} = useSubmitDraft(draftId, submissionsUsed)
	// Null while checking. The server runs the same checks at submit, so this only decides whether the sheet lets you get that far.
	const [repoResult, setRepoResult] = useState<RepoCheckResult | null>(null)
	const [submitting, setSubmitting] = useState(false)
	const [submitError, setSubmitError] = useState<string | null>(null)
	// The acknowledgements a maker makes before handing a phase in. They apply to every submission, the first included.
	const [acknowledgedLimit, setAcknowledgedLimit] = useState(false)
	const [acknowledgedNoMore, setAcknowledgedNoMore] = useState(false)
	const [acknowledgedAll, setAcknowledgedAll] = useState(false)
	const acknowledgementsComplete = acknowledgedLimit && acknowledgedNoMore && acknowledgedAll

	// A design's closing reel is a reel like any other and goes on the trail under its own key, so the week's timeline shows it where it happened rather than swallowing it inside the submission. A build posts no reel: its demo video is attached to the hand-in itself, and this key only names the older reels the picker can still offer back.
	const reelCheckpointId = week.projectId ? `wu-${week.projectId}-reel-submission` : `w${week.id}-reel-submission`
	const closingSubject =
		week.id === WARMUP_WEEK_ID ? `Warm-up: ${project?.name ?? "my project"}` : `Week ${week.id}: ${week.theme}`
	const closingCaption = `${closingSubject} ${isBuild ? "built" : "designed"}.`

	const total = isBuild ? 2 : 3
	const { bom, bomError, bomTotal } = useSubmitBom(isBuild, project?.id)

	/**
	 * A tier is a claim about hours as much as about money: its funded block has to be covered, and everything past it earns. Tier 2 funds thirteen hours, so thirteen hours pay for the project and the fourteenth already earns – which is why the tier cannot be raised at the last moment on hours that were only ever enough for a smaller one.
	 *
	 * Two asks come out of that, and they are different numbers. The floor is the funded block, and below it the week cannot be handed in at all, so it is a gate. The target is this maker's own goal, and it moves when they change what they are saving for – a P1S asks far more of a tier 2 week than an Ender does. Missing the target is a warning the sheet already gives; missing the floor is a refusal.
	 */
	const hours = hoursOf(week)
	const tierFloor = submitFloorFor
	const tierShort = (fundingHours: number) => Math.max(0, tierFloor(fundingHours) - hours)
	const selectedTier = getTier(tier) ?? ENTRY_TIER
	const tierBlocked = !isBuild && tierShort(selectedTier.fundingHours) > 0
	// Over the tier's funding warns; past the leeway the grant covers only part of the cart, which is allowed but has to be agreed to rather than discovered at review.
	const funding = partsFunding(bomTotal, selectedTier.grantUsd)
	const bomOverCap = !isBuild && funding.needsAgreement
	// No BOM, no carts, no order: declining funding is how an empty parts list hands in. Read off the loaded list every render rather than trusted from the toggle alone, so a stale flag can never unblock a week whose parts arrived after the box was ticked.
	const bomEmpty = !isBuild && bom !== null && bom.items.length === 0
	// Declining is a stated preference, not a reading of the list: it holds with parts or without, and only while the list has loaded – unticked until the box is actually on screen.
	const fundingDeclined = !isBuild && declinedFunding && bom !== null
	// Same reading for the partial-funding box: honoured only while the cart is actually over, so raising the tier or editing the parts list back under it retires the tick on its own. Declining wins over agreeing: no funding means nothing to agree to.
	const partialFunding = bomOverCap && acceptsPartialFunding && !fundingDeclined
	// The gate needs the agreement only when there is something to agree to: under budget there is nothing, and declined means no grant at all. The rule is shared with the route, so the sheet cannot offer a way out the server refuses.
	const fundingOk = !fundingAgreementMissing(funding, {
		fundingDeclined,
		partialFundingAccepted: acceptsPartialFunding,
	})

	// The Displays week requires firmware, but a project with no microcontroller has none to give. That check is waivable only when it is the one thing missing; every other blocking failure still holds the sheet.
	const firmwareMissing =
		week.theme === "Displays"
		&& (repoResult?.checks.some(check => check.key === "firmware" && check.blocking && check.status === "fail")
			?? false)
	const otherRepoBlocker =
		repoResult?.checks.some(check => check.blocking && check.status === "fail" && check.key !== "firmware") ?? false
	const repoReady = (repoResult?.canSubmit ?? false) || (firmwareMissing && !otherRepoBlocker && noMicrocontroller)

	const hasCover = Boolean(project?.coverImageKey)
	const descriptionLength = project?.description.trim().length ?? 0
	const descriptionReady = descriptionLength >= MIN_PROJECT_DESCRIPTION_CHARS
	const descriptionBlocker = `Write at least ${MIN_PROJECT_DESCRIPTION_CHARS} characters about your project before submitting. You have ${descriptionLength}.`
	// A starter's description is written into the project when it is taken. The server refuses it; the sheet says so before the button is pressed, so the maker fixes it where the field is.
	const starterDescriptionReady = !usesStarterDefaultDescription(
		project?.starterProjectId ?? null,
		project?.description ?? null,
	)
	const starterDescriptionBlocker =
		"Replace the starter project's default description with your own. Say what you changed, why you made it, and what makes it yours."

	const gates: SubmitGates = {
		acknowledgementsComplete,
		carts: carts.length,
		changesSinceLast,
		clip,
		descriptionBlocker,
		descriptionReady,
		failureHowToFix,
		failureWhatBroke,
		fundingDeclined,
		fundingOk,
		hasCover,
		isBuild,
		outOfSubmissions,
		repoReady,
		resubmitting,
		starterDescriptionBlocker,
		starterDescriptionReady,
		step,
		tierBlocked,
		tierShortHours: tierShort(selectedTier.fundingHours),
		total,
		works,
	}
	const canAdvance = canAdvanceFrom(gates)
	const nextBlocker = () => nextBlockerFor(gates)

	/**
	 * Handing a week in, in the order the pieces depend on each other.
	 *
	 * The tier first, awaited, because it is what the reviewer will be deciding against and what the server prices the parts list and gates the hours on. Fire-and-forget here used to let the hand-in reach the gate before the request had landed, so a tier picked in this sheet was still read at the previous one – a Tier 2 cart refused against Tier 1's grant. Then, for a design, the closing reel, awaited, so the submission a reviewer opens already has the video rather than one arriving behind it; it is posted once, and a retry after a refused hand-in reuses it. A build posts no reel: its demo video rides on the hand-in as `demoVideoKey`, or its failure write-up rides on it when the maker says it does not work yet. The submission last, and only once it has gone through is a design's reel offered for posting online.
	 */
	async function submit() {
		if (submitting) return
		setSubmitting(true)
		setSubmitError(null)
		// Once the design is decided, the tier on this sheet is the reviewer's, and the server refuses any change to it. Writing back an untouched tier would refuse the whole hand-in over nothing, so it is only sent when the maker has moved it.
		if (project && (project.designStatus !== PhaseStatus.approved || tier !== project.tier)) {
			const refusedTier = await setProjectTier(project.id, tier)
			if (refusedTier) {
				setSubmitting(false)
				setSubmitError(refusedTier)
				return
			}
		}
		let postId = closingPostId
		if (!isBuild && clip && !postId) {
			const posted = await postReel(reelCheckpointId, closingCaption, clip)
			// The button already refuses to submit without a clip, so a closing reel that did not land is the same situation and stops here too: handing the week in without it would leave a reviewer a submission with no video and the maker none the wiser.
			if (posted.error) {
				setSubmitting(false)
				setSubmitError(posted.error)
				return
			}
			postId = posted.postId ?? null
			setClosingPostId(postId)
		}
		const refused = await submitPhase(checkpoint.id, {
			attachmentKeys: carts.map(c => c.objectKey),
			changesSinceLast: resubmitting ? changesSinceLast.trim() || undefined : undefined,
			// A clip recorded under "yes" and then set aside for "not yet" stays in the sheet (switching back
			// restores it), but it is not sent with a failure write-up: the hand-in carries one story or the other.
			...(isBuild && clip && works !== "no" ? { demoVideoKey: clip } : {}),
			extraNotes: extraNotes.trim() || undefined,
			// The failure write-up's two halves ride along only on the not-yet path, like the demo video rides along only on the working one: the hand-in carries one story or the other.
			...(isBuild && works === "no"
				? { failureHowToFix: failureHowToFix.trim(), failureWhatBroke: failureWhatBroke.trim() }
				: {}),
			fundingDeclined,
			noMicrocontroller: firmwareMissing && noMicrocontroller,
			partialFundingAccepted: partialFunding,
		})
		setSubmitting(false)
		if (refused) {
			setSubmitError(refused)
			return
		}
		clearDraft()
		// Into the store rather than local state: the refresh this triggers flips the week to in_review, and the checkpoint router shows the celebration from there so it survives.
		if (postId && !isBuild)
			setSharePost({
				// The hours are the week's own total – the same basis the sheet's floor and target read – though a reviewer can still adjust them.
				celebration: { extraHours: Math.max(0, hours - week.earnFrom) },
				checkpointId: checkpoint.id,
				eyebrow: `${weekName(week)} · Submitted`,
				postId,
				videoUrl: clipUrl,
			})
		// A build posts no closing reel to celebrate over, so its hand-in used to close in silence. Leave this checkpoint open under its receipt instead, held in the store like the celebration above so the refresh flipping the week to in_review cannot swap it for the unsubmit sheet mid-read.
		else if (isBuild) {
			setSubmittedReceipt(checkpoint.id)
			setOpenCheckpoint(checkpoint.id)
		} else setOpenCheckpoint(null)
	}

	const { confirmDialog, toggleDeclinedFunding } = useFundingDecline(
		bomEmpty,
		declinedFunding,
		setAcceptsPartialFunding,
		setDeclinedFunding,
	)

	return {
		acknowledgedAll,
		acknowledgedLimit,
		acknowledgedNoMore,
		bom,
		bomEmpty,
		bomError,
		bomOverCap,
		bomTotal,
		canAdvance,
		carts,
		changesSinceLast,
		clip,
		closeSheet: () => setOpenCheckpoint(null),
		closingPostId,
		confirmDialog,
		declinedFunding,
		descriptionLength,
		descriptionReady,
		discardDraft,
		draftRestored,
		extraNotes,
		failureHowToFix,
		failureWhatBroke,
		firmwareMissing,
		funding,
		fundingDeclined,
		goal,
		hasCover,
		hasDraft,
		hours,
		isBuild,
		nextBlocker,
		noMicrocontroller,
		otherRepoBlocker,
		outOfSubmissions,
		owed,
		partialFunding,
		project,
		reelCheckpointId,
		repoReady,
		repoResult,
		resubmitting,
		reuseClosingReel,
		selectedTier,
		setAcceptsPartialFunding,
		setAcknowledgedAll,
		setAcknowledgedLimit,
		setAcknowledgedNoMore,
		setCarts,
		setChangesSinceLast,
		setClip,
		setClipUrl,
		setClosingPostId,
		setDeclinedFunding,
		setExtraNotes,
		setFailureHowToFix,
		setFailureWhatBroke,
		setNoMicrocontroller,
		setRepoResult,
		setStep,
		setTier,
		setWorks,
		starterDescriptionReady,
		step,
		submissionsLeft,
		submissionsUsed,
		submit,
		submitError,
		submitting,
		tier,
		tierFloor,
		tierShort,
		toggleDeclinedFunding,
		total,
		week,
		works,
	}
}
