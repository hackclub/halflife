"use client"

import { useState } from "react"
import type { DecisionBody } from "@/components/review/api"
import { ClaimTimer } from "@/components/review/ClaimTimer"
import { useDraft } from "@/components/review/hooks"
import { MarkdownEditor } from "@/components/review/MarkdownEditor"
import { useReviewRuntime } from "@/components/review/runtime"
import { Field, FormErrors, Paper } from "@/components/review/ui"
import { useDecisionDraft } from "@/components/review/useDecisionDraft"
import { useReviewConfirm } from "@/components/review/useReviewConfirm"
import { formatUsd } from "@/lib/money"
import { fmtHours } from "@/lib/numbers"
import type { ReviewDetail, ReviewViewer } from "@/lib/review-platform/types"
import { rpcErrorMessage } from "@/lib/rpc/client"

/** The moment an approval is sent, which its justification is stamped with. A call rather than `new Date()` inline, which reads as impure render to the linter even inside a handler. */
const approvalTime = (): Date => new Date()

type Action = "approve" | "return" | "reject"

/** A build approval kept until its design is approved: the server answers `{ deferred: true }` instead of a decision. */
function isDeferredDecision(response: unknown): boolean {
	return typeof response === "object" && response !== null && "deferred" in response && response.deferred === true
}

/** A whole-project deflation, recorded with an approval or a return so a resubmission with no new entries starts from it. */
const projectFields = (
	on: boolean,
	hours: number | null,
	note: string,
): { deflationReason?: string; projectHours?: number } =>
	on && hours !== null ? { deflationReason: note.trim(), projectHours: hours } : {}

/** Why the decision route refuses to approve on the computed Hackatime figure without an override (see `assertHackatimeCurrent`), or null when it doesn't. */
function hackatimeUnsettledReason(breakdown: ReviewDetail["breakdown"]): string | null {
	if (breakdown.hackatimeStale) return "Hackatime is stale"
	if (breakdown.hackatimeOverlapUnknown) return "Hackatime's overlap with Lapse recordings couldn't be checked"
	if (breakdown.hackatimePairOverlapUnknown)
		return "Hackatime time the design phase also counts couldn't be measured apart"
	return null
}

/** What the hours justification is for, and whether approving needs it. */
function hoursJustificationHint(
	project: boolean,
	hours: number | null,
	hackatimeCut: boolean,
	deflated: boolean,
): string {
	if (project)
		return `Required to approve. What was deflated and why, for the whole project${hours === null ? "" : ` (counting ${fmtHours(hours)})`}. Also on the Journal & hours tab.`
	if (hackatimeCut)
		return "Required to approve, since Hackatime was counted for less than it tracks. Why, added to the justification below."
	return deflated
		? "Optional. Why the approved hours are what they are, added to the justification below."
		: "Required to approve, since no journal was deflated. Why the approved hours are what they are, added to the justification below."
}

/** The hours an approval freezes, with the Hackatime share, for the Approve button. A whole-project deflation sets one figure, so there is no share to show. */
const approveHours = (hours: number, hackatime: number, project: boolean): string =>
	`${fmtHours(hours)}${hackatime > 0 && !project ? ` (${fmtHours(hackatime)} Hackatime)` : ""}`

/** Why Approve is off while a cut journal entry has no note of its own. */
function UnjustifiedNotice({ onShow }: { onShow(): void }) {
	return (
		<div aria-live="polite" className="form__actions" style={{ flexWrap: "nowrap", whiteSpace: "nowrap" }}>
			<span className="field__error" role="alert">
				A deflated entry has no note saying why.
			</span>
			<button className="btn btn--ghost btn--sm" onClick={onShow} type="button">
				Show entry
			</button>
		</div>
	)
}

export function DecisionPanel({
	busy,
	detail,
	errors,
	failedEntry,
	mine,
	nextHref,
	onActing,
	onCancelReplace,
	onErrors,
	onShowEntry,
	replacing = false,
	savingEntries,
	takenBy,
	viewer,
}: {
	busy: boolean
	detail: ReviewDetail
	errors: string[]
	failedEntry: string | null
	mine: boolean
	nextHref: string
	onActing(acting: boolean): void
	onCancelReplace?(): void
	onErrors(errors: string[]): void
	onShowEntry(id: string): void
	/** Replacing the viewer's own standing decision: sent with `takeBack`, which undoes the old one in the same request. */
	replacing?: boolean
	savingEntries: number
	takenBy: string | null
	viewer: ReviewViewer
}) {
	const runtime = useReviewRuntime()
	const { project, ship, tiers } = detail
	const design = ship.kind === "design"
	const open = ship.reviewable || replacing
	const {
		approvedHours,
		awardUsd,
		clearFeedback,
		clearHoursJustification,
		clearTechnicalFeatures,
		deflated,
		editJustification,
		feedback,
		funded,
		grant,
		grantInvalid,
		grantUsd,
		hackatimeCut,
		hoursInvalid,
		hoursJustification,
		hoursOverride,
		hoursValue,
		justificationAt,
		justificationBase,
		picked,
		projectDeflation,
		reason,
		revertJustification,
		setFeedback,
		setGrant,
		setHoursJustification,
		setHoursOverride,
		setTechnicalFeatures,
		setTier,
		shownAt,
		signOff,
		technicalFeatures,
		tier,
		unjustified,
	} = useDecisionDraft(detail, viewer)
	// A pasted picture is a placeholder in the message until it lands, so nothing is sent while one is on its way.
	const [uploadingImage, setUploadingImage] = useState(false)
	const [savedNote, setSavedNote] = useState<string | null>(null)
	const { confirm: confirmReject, dialog: rejectDialog } = useReviewConfirm()
	// With no journal cut, the reviewer has to say why the hours stand as claimed; a whole-project deflation always has to say what it cut and why.
	const hoursJustificationMissing = (projectDeflation.on || !deflated || hackatimeCut) && !hoursJustification.trim()
	// The decision the reviewer took back on this hand-in before deciding it again, when the maker was told about it (see DecidedPanel): the new one says what it replaces.
	const [replaces, , clearReplaces] = useDraft(`submission:${ship.id}:replaces`)
	const replacesLabel = replaces === "RETURNED" ? "return" : replaces === "REJECTED" ? "rejection" : null
	// A changed decision tells the maker why, approval included: the message is all they get to explain it.
	const messageMissing = (replacing || replacesLabel !== null) && !feedback.trim()
	const hackatimeUnsettled = hackatimeUnsettledReason(detail.breakdown)

	// A reviewer may lower a tier or keep it; raising it past what the maker asked for mints parts money, which is MANAGE_CREDIT's call. The decision route enforces this; the select only stops offering what would be refused.
	const tierCap = viewer.canSetGrant ? null : project.requestedTier
	async function act(action: Action): Promise<void> {
		const justification =
			action === "reject"
				? await confirmReject({
						confirmLabel: "Reject",
						input: { label: "Justification", placeholder: "Why is this being rejected?" },
						message: "A quick justification for other reviewers. The maker doesn't see this.",
						title: "Reject this ship?",
						tone: "danger",
					})
				: null
		if (action === "reject" && !justification) return
		onErrors([])
		setSavedNote(null)
		onActing(true)
		const deflation =
			action === "reject"
				? {}
				: projectFields(projectDeflation.on, hoursInvalid ? null : hoursValue, hoursJustification)
		const decision: DecisionBody =
			action === "approve"
				? {
						feedback: feedback.trim(),
						...(grantUsd !== null && viewer.canSetGrant ? { grantUsdOverride: grantUsd } : {}),
						...(hoursValue === null ? {} : { hoursOverride: hoursValue }),
						justification: justificationAt(approvalTime()),
						...(reason.trim() ? { reason: reason.trim() } : {}),
						result: "APPROVED",
						...(design && technicalFeatures.trim() ? { technicalFeatures: technicalFeatures.trim() } : {}),
						...(design && picked ? { tier: picked.id } : {}),
						...deflation,
					}
				: action === "return"
					? {
							feedback: feedback.trim(),
							result: "RETURNED",
							...(reason.trim() ? { reason: reason.trim() } : {}),
							...deflation,
						}
					: { feedback: feedback.trim(), reason: justification ?? "", result: "REJECTED" }
		const body: DecisionBody = replacing
			? { ...decision, takeBack: true }
			: replacesLabel
				? { ...decision, replaced: true }
				: decision
		try {
			const response = await runtime.decide(ship.id, body)
			// Kept until the design is approved, so the hand-in stays where it is and nothing is navigated away from.
			if (isDeferredDecision(response)) {
				setSavedNote("Saved. It applies when the design is approved.")
				return
			}
			clearFeedback()
			clearReplaces()
			clearTechnicalFeatures()
			clearHoursJustification()
			projectDeflation.clear()
			revertJustification()
			runtime.push(nextHref)
			runtime.refresh()
		} catch (err) {
			onErrors([rpcErrorMessage(err, "Couldn't record this decision")])
			// The old decision may have been taken back before the new one was refused, which leaves the ship in review and claimed by this reviewer: show that state rather than the decided one.
			if (replacing) runtime.refresh()
		} finally {
			onActing(false)
		}
	}

	const meta = replacing
		? `Replacing your ${ship.status === "returned" ? "return" : ship.status === "rejected" ? "rejection" : "approval"}. Nothing changes until you send the new decision. The maker is told what it replaces, and your message is their reason.`
		: ship.reviewable
			? mine && replacesLabel
				? `You took back your ${replacesLabel}. The maker is told this decision replaces it, and your message is their reason.`
				: mine
					? design
						? ship.fundingDeclined
							? "The maker declined funding. Approving sets the tier with no grant."
							: undefined
						: "Approving a build credits the build and checks whether this project reaches a printer."
					: takenBy
						? `${takenBy} is reviewing this ship.`
						: "Claim this review to start deciding."
			: "This phase isn't in review on the project, so it can't be decided."
	// Fabricate shows the claim's countdown where the decision is made, so it is in view while the reviewer writes.
	const claimTimer =
		mine && !replacing && !runtime.offline && ship.claimExpiresAt ? (
			<span className="review-claim">
				Yours · <ClaimTimer expiresAt={ship.claimExpiresAt} />
			</span>
		) : null

	return (
		<Paper
			meta={
				claimTimer ? (
					<>
						{claimTimer} {meta}
					</>
				) : (
					meta
				)
			}
			title="Decision"
		>
			{rejectDialog}
			<FormErrors errors={errors} />
			{savedNote ? <p className="field__hint">{savedNote}</p> : null}
			<div className="form">
				<fieldset className="review-lock review-lock--contents" disabled={!mine || !open}>
					{design ? (
						<div className="form__row">
							<Field
								hint={
									picked
										? `${picked.estimate} · ${formatUsd(picked.grantUsd)} grant`
										: "Pick the tier that matches the scope."
								}
								id="tier"
								label="Tier"
							>
								<select className="field__select" id="tier" onChange={e => setTier(e.target.value)} value={tier}>
									<option value="">—</option>
									{tiers.map(t => (
										<option disabled={tierCap !== null && t.id > tierCap} key={t.id} value={t.id}>
											{t.name} · {formatUsd(t.grantUsd)}
											{t.id === project.requestedTier ? " (requested)" : ""}
										</option>
									))}
								</select>
							</Field>
							{viewer.canSetGrant && funded ? (
								<Field
									error={grantInvalid ? "A whole number of dollars, 0 to 500" : null}
									hint="Optional. Overrides the tier's grant."
									id="grant"
									label="Grant amount (USD)"
								>
									<input
										className="field__input field__input--no-spin"
										id="grant"
										inputMode="numeric"
										min={0}
										onChange={e => setGrant(e.target.value)}
										placeholder={picked ? String(picked.grantUsd) : ""}
										step="1"
										type="number"
										value={grant}
									/>
								</Field>
							) : null}
						</div>
					) : null}
					{hackatimeUnsettled && !projectDeflation.on ? (
						<Field
							error={hoursInvalid ? "Hours must be 0 or more" : null}
							hint={`${hackatimeUnsettled}, so the total has to be set by hand. Computed: ${fmtHours(detail.breakdown.computedTotal)}.`}
							id="hours_override"
							label="Hours override"
						>
							<input
								className="field__input"
								id="hours_override"
								min={0}
								onChange={e => setHoursOverride(e.target.value)}
								step="0.1"
								type="number"
								value={hoursOverride}
							/>
						</Field>
					) : null}
					<Field
						hint={
							replacing || replacesLabel
								? "Required. Why you're changing your decision. Shown on the project page and sent to the maker."
								: "Required to return or reject. Shown on the project page and sent to the maker."
						}
						id="reason_md"
						label="Message to the maker"
					>
						<MarkdownEditor
							id="reason_md"
							onChange={setFeedback}
							onUploadingChange={setUploadingImage}
							value={feedback}
						/>
					</Field>
					{design ? <FeaturesField onChange={setTechnicalFeatures} value={technicalFeatures} /> : null}
					<Field
						hint={hoursJustificationHint(projectDeflation.on, hoursValue, hackatimeCut, deflated)}
						id="hours_justification"
						label="Hours justification"
					>
						<textarea
							className="field__textarea field__textarea--line"
							id="hours_justification"
							onChange={e => setHoursJustification(e.target.value)}
							value={hoursJustification}
						/>
					</Field>
				</fieldset>
				<div className="form__actions review-actions">
					<button
						className="btn btn--ink btn--approve"
						disabled={
							!mine
							|| !open
							|| busy
							|| uploadingImage
							|| messageMissing
							|| (design && !picked)
							|| grantInvalid
							|| hoursInvalid
							|| (hackatimeUnsettled !== null && hoursValue === null)
							|| hoursJustificationMissing
							|| unjustified !== undefined
						}
						onClick={() => void act("approve")}
						type="button"
					>
						Approve · {approveHours(approvedHours, detail.breakdown.hackatimeHours, projectDeflation.on)}
						{design && picked ? ` · Tier ${picked.id}` : ""}
						{funded && awardUsd !== null ? ` · ${formatUsd(awardUsd)} grant` : ""}
					</button>
					<button
						className="btn btn--ghost btn--return"
						disabled={!mine || !open || busy || uploadingImage || !feedback.trim()}
						onClick={() => void act("return")}
						type="button"
					>
						Return for changes
					</button>
					<button
						className="btn btn--ghost btn--reject"
						disabled={!mine || !open || busy || uploadingImage || !feedback.trim()}
						onClick={() => void act("reject")}
						type="button"
					>
						Reject
					</button>
					{replacing ? (
						<button className="btn btn--ghost" disabled={busy} onClick={onCancelReplace} type="button">
							Cancel
						</button>
					) : null}
				</div>
				{failedEntry !== null || savingEntries > 0 ? (
					<div aria-live="polite" className="form__actions" style={{ flexWrap: "nowrap", whiteSpace: "nowrap" }}>
						{failedEntry === null ? (
							<span className="field__hint">Waiting for deflation to save…</span>
						) : (
							<>
								<span className="field__error" role="alert">
									A deflation didn&rsquo;t save.
								</span>
								<button className="btn btn--ghost btn--sm" onClick={() => onShowEntry(failedEntry)} type="button">
									Show entry
								</button>
							</>
						)}
					</div>
				) : unjustified ? (
					<UnjustifiedNotice onShow={() => onShowEntry(unjustified.id)} />
				) : null}
				<fieldset className="review-lock review-lock--contents" disabled={!mine || !open}>
					<Field
						className="field--grow"
						hint={
							<>
								Sent to the unified database if you approve.{" "}
								{justificationBase ? (
									<button className="btn btn--ghost btn--sm" onClick={revertJustification} type="button">
										Revert to generated
									</button>
								) : (
									"Each entry's deflation note is quoted, so say why on the Journal & hours tab."
								)}
							</>
						}
						id="justification"
						label="Justification for the YSWS record"
					>
						<textarea
							className="field__textarea"
							id="justification"
							onChange={e => editJustification(e.target)}
							value={`${justificationAt(shownAt)}${signOff}`}
						/>
					</Field>
				</fieldset>
			</div>
		</Paper>
	)
}

/** What the maker designed, in the reviewer's words. Only a design is asked for it: a build is judged on its demo. */
function FeaturesField({ onChange, value }: { onChange(value: string): void; value: string }) {
	return (
		<Field
			hint="A quick summary of what the maker actually designed: board, chips, sensors, mechanics. A list or a short sentence both work."
			id="technical_features"
			label="Technical features"
		>
			<input className="field__input" id="technical_features" onChange={e => onChange(e.target.value)} value={value} />
		</Field>
	)
}
