import { BUILD_WRITEUP_SECTION_MIN_CHARS } from "@/lib/config/program"
import { fmtHours } from "@/lib/numbers"
import { SUBMISSION_LIMIT } from "@/lib/resubmissions"
import { HELP_CHANNEL_URL } from "@/lib/routes"

/** Everything the sheet's Next button and its explanation read. */
export interface SubmitGates {
	acknowledgementsComplete: boolean
	carts: number
	/** What the maker says changed since the last review. Only asked of a resubmission. */
	changesSinceLast: string
	clip: string | null
	descriptionBlocker: string
	descriptionReady: boolean
	/** How the maker would fix it: the failure write-up's second half. Only asked of a build that does not work yet. */
	failureHowToFix: string
	/** What broke: the failure write-up's first half. Only asked of a build that does not work yet. */
	failureWhatBroke: string
	fundingDeclined: boolean
	fundingOk: boolean
	hasCover: boolean
	isBuild: boolean
	outOfSubmissions: boolean
	repoReady: boolean
	resubmitting: boolean
	starterDescriptionBlocker: string
	starterDescriptionReady: boolean
	step: number
	tierBlocked: boolean
	/** How many more design hours the chosen tier needs. */
	tierShortHours: number
	total: number
	works: "yes" | "no" | null
}

/** Whether the foot button can move on from this step. */
export function canAdvance({
	acknowledgementsComplete,
	carts,
	changesSinceLast,
	clip,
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
	starterDescriptionReady,
	step,
	tierBlocked,
	works,
}: SubmitGates): boolean {
	const changesReady = !resubmitting || changesSinceLast.trim().length > 0
	return Boolean(
		step === 1
			? repoReady
			: isBuild
				? // A working build hands in its demo video; one that does not work yet hands in the failure write-up instead, both halves at length.
					(works === "yes"
						? clip !== null
						: works === "no"
							&& failureWhatBroke.trim().length >= BUILD_WRITEUP_SECTION_MIN_CHARS
							&& failureHowToFix.trim().length >= BUILD_WRITEUP_SECTION_MIN_CHARS)
					&& descriptionReady
					&& starterDescriptionReady
					&& !outOfSubmissions
					&& acknowledgementsComplete
					&& changesReady
				: step === 2
					? // No funding, no order, no carts to screenshot: a declined empty BOM carries no cart evidence.
						(carts > 0 || fundingDeclined) && !tierBlocked && fundingOk
					: clip
						&& !tierBlocked
						&& fundingOk
						&& hasCover
						&& descriptionReady
						&& starterDescriptionReady
						&& !outOfSubmissions
						&& acknowledgementsComplete
						&& changesReady,
	)
}

/** Why the foot button is greyed, in the maker's terms, or null when it is live. */
export function nextBlocker(gates: SubmitGates): string | null {
	const {
		acknowledgementsComplete,
		carts,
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
		resubmitting,
		starterDescriptionBlocker,
		starterDescriptionReady,
		step,
		tierBlocked,
		tierShortHours,
		total,
		works,
	} = gates
	if (step === 1) return null
	if (outOfSubmissions)
		return `All ${SUBMISSION_LIMIT} submissions for this phase are used. If you think this review is wrong, open a ticket in #half-life-help: ${HELP_CHANNEL_URL}`
	if (step === total && resubmitting && !changesSinceLast.trim())
		return "Say what you changed since the last submission before resubmitting."
	if (step === total && !acknowledgementsComplete) return "Tick every acknowledgement above before submitting."
	// These two block whichever of the later steps is showing.
	if (tierBlocked)
		return `Your tier needs ${fmtHours(tierShortHours)} more design time than you have logged this week. Pick a tier you have earned.`
	if (!fundingOk) return "Tick the box agreeing to cover the part of the cart the grant does not."
	if (isBuild) {
		if (!works) return "Say whether it works yet before submitting."
		if (works === "yes" && !clip) return "Record your demo video to carry on."
		if (works === "no" && failureWhatBroke.trim().length < BUILD_WRITEUP_SECTION_MIN_CHARS)
			return `Write at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters on what broke before submitting. You have ${failureWhatBroke.trim().length}.`
		if (works === "no" && failureHowToFix.trim().length < BUILD_WRITEUP_SECTION_MIN_CHARS)
			return `Write at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters on how you would fix it before submitting. You have ${failureHowToFix.trim().length}.`
		if (!descriptionReady) return descriptionBlocker
		if (!starterDescriptionReady) return starterDescriptionBlocker
		return null
	}
	if (step === 2) return carts === 0 && !fundingDeclined ? "Add a screenshot of your cart above to carry on." : null
	if (!clip) return "Record your closing reel to carry on."
	if (!hasCover) return "Add a cover image to your project before you can submit."
	if (!descriptionReady) return descriptionBlocker
	if (!starterDescriptionReady) return starterDescriptionBlocker
	return null
}
