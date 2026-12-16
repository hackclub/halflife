"use client"

import Link from "next/link"
import { ProjectControls } from "@/app/components/admin/ProjectControls"
import { ManageSection } from "@/app/components/admin/ProjectManage"
import { ActionButton } from "@/app/components/forms/ActionButton"
import { BomSyncForm } from "@/app/components/forms/BomSyncForm"
import { JournalHoursEditor, type JournalHoursEntry } from "@/app/components/forms/JournalHoursEditor"
import { DisputeThread } from "@/components/disputes/DisputeThread"
import { CREDIT_NAME_PLURAL } from "@/lib/config/program"
import { Phase, type Theme } from "@/lib/enums"
import type { PhaseDispute } from "@/lib/queries/project-page"
import { rpc } from "@/lib/rpc/client"

/** A maker's dispute on one of a project's hand-ins, with the phase it was raised in. */
export interface ProjectManageDispute {
	dispute: PhaseDispute
	phase: Phase
	/** The hand-in the dispute is on, whose id the dispute page is addressed by. */
	submissionId: string
}

/** What a project's manage panel acts on. Both the projects list and a user's themed projects hand this to the same panel. */
export interface ProjectManageData {
	buildStatus: string
	/** Whether the maker declined parts funding on the newest design hand-in. Null until a design has been handed in, when the panel leaves its section out. */
	designFundingDeclined: boolean | null
	designStatus: string
	/** Every dispute on the project, oldest first. The panel leaves the section out when it is absent. */
	disputes?: ProjectManageDispute[]
	/** ISO string, so the extension form edits the same instant the server holds. */
	extension: string | null
	/** Whether the design's funding has already been issued, so its funding choice can no longer change. */
	fundingIssued: boolean
	grantSent: boolean
	grantUsd: number | null
	id: string
	/** The project's live journal entries, so an admin can correct a claim that was submitted wrong. */
	journal: JournalHoursEntry[]
	starterProjectId: string | null
	theme: Theme
	/** The owner-wide extension, already formatted, when one is running. */
	userExtension?: string | null
}

/** Which controls this viewer may use. The server checks every action again; these only decide what is offered. */
export interface ProjectManageFlags {
	canEditHours: boolean
	canExtend: boolean
	canMoveTheme: boolean
	canOverride: boolean
	/** Pull the parts list from the repo, and put a pull back. */
	canSyncBom: boolean
}

/** Whether a phase is one the maker can hand in from here: not yet handed in, or sent back to fix. */
function canHandIn(status: string): boolean {
	return status === "draft" || status === "update_requested"
}

/** Which sections a project's panel would draw. A manage button is only offered when this is true. */
export function hasProjectActions(data: ProjectManageData, flags: ProjectManageFlags): boolean {
	return (
		(data.disputes?.length ?? 0) > 0
		|| flags.canExtend
		|| flags.canMoveTheme
		|| flags.canSyncBom
		|| (flags.canEditHours && data.journal.length > 0)
		|| (flags.canOverride && data.designFundingDeclined !== null)
		|| (flags.canOverride && overrideAvailable(data))
	)
}

/** Any phase an admin can un-approve, withdraw or force in. */
function overrideAvailable(data: ProjectManageData): boolean {
	return [data.designStatus, data.buildStatus].some(
		status => status === "approved" || status === "in_review" || canHandIn(status),
	)
}

/**
 * Every section a project's manage panel can show, in one order. The panel is drawn inside a manage row by whichever table the project sits in, so the controls an admin finds are the same wherever a project appears.
 */
export function ProjectManageSections({
	canReview,
	data,
	flags,
}: Readonly<{
	/** Whether the viewer may open a dispute page (REVIEW_SUBMISSIONS): only then does a dispute heading link there, rather than to a 404. */
	canReview: boolean
	data: ProjectManageData
	flags: ProjectManageFlags
}>) {
	const designOverride = flags.canOverride && data.designStatus === "approved"
	const buildOverride = flags.canOverride && data.buildStatus === "approved"
	const hoursAction = flags.canEditHours && data.journal.length > 0
	const designWithdraw = flags.canOverride && data.designStatus === "in_review"
	const buildWithdraw = flags.canOverride && data.buildStatus === "in_review"
	// Once a phase is in review, the withdraw section is the route; before that, force submit hands it in.
	const designForce = flags.canOverride && canHandIn(data.designStatus)
	const buildForce = flags.canOverride && canHandIn(data.buildStatus)
	// The funding choice lives on the newest design hand-in, so it is only there to correct once one exists.
	const fundingChoice = flags.canOverride && data.designFundingDeclined !== null

	return (
		<>
			{data.disputes && data.disputes.length > 0 ? (
				<ManageSection title="Disputes">
					<div className="hl-stack">
						{data.disputes.map(({ dispute, phase, submissionId }) => {
							const label = `${phase === Phase.DESIGN ? "Design" : "Build"} dispute`
							return (
								<div className="hl-stack hl-stack--tight" key={dispute.id}>
									<p className="hl-hint" style={{ marginTop: 0 }}>
										{canReview ? <Link href={`/admin/disputes/${submissionId}`}>{label}</Link> : label}
									</p>
									<DisputeThread dispute={dispute} surface="console" viewer="reviewer" />
								</div>
							)
						})}
					</div>
				</ManageSection>
			) : null}
			<ProjectControls
				canExtend={flags.canExtend}
				canMoveTheme={flags.canMoveTheme}
				extension={data.extension}
				projectId={data.id}
				starterProjectId={data.starterProjectId}
				theme={data.theme}
				userExtension={data.userExtension}
			/>
			{flags.canSyncBom ? (
				<ManageSection title="Parts list">
					<BomSyncForm projectId={data.id} />
				</ManageSection>
			) : null}
			{hoursAction ? (
				<ManageSection title="Journal hours">
					<JournalHoursEditor entries={data.journal} />
				</ManageSection>
			) : null}
			{fundingChoice ? (
				<ManageSection title="Parts funding">
					<div className="hl-stack hl-stack--tight">
						<p className="hl-hint" style={{ marginTop: 0 }}>
							{data.designFundingDeclined
								? "The maker declined parts funding on this design hand-in."
								: "The maker requested parts funding on this design hand-in."}{" "}
							{data.fundingIssued
								? "Funding has already been issued for this design, so this choice can no longer change."
								: "Correcting it before the design is decided changes the grant an approval mints. Once a decision has frozen the grant, this changes the record only: un-approve and review again to move the money."}
						</p>
						{data.fundingIssued ? null : (
							<ActionButton
								action={(body: { reason: string }) =>
									rpc.admin.setDesignFundingDeclined({
										fundingDeclined: !data.designFundingDeclined,
										id: data.id,
										reason: body.reason,
									})
								}
								confirm={
									data.designFundingDeclined
										? "Record the maker as requesting parts funding on this design hand-in? Recorded in the audit log."
										: "Record the maker as having declined parts funding on this design hand-in? Approval then mints no grant. Recorded in the audit log."
								}
								label={data.designFundingDeclined ? "Record funding as requested" : "Record funding as declined"}
								reasonPrompt="Why is the maker's funding choice being changed?"
							/>
						)}
					</div>
				</ManageSection>
			) : null}
			{designOverride || buildOverride ? (
				<ManageSection title="Override a decision">
					<div className="hl-stack hl-stack--tight">
						{designOverride ? (
							<ActionButton
								action={body => rpc.review.overrideDecision({ ...body, id: data.id })}
								body={
									{
										action: "unapprove",
										phase: "DESIGN",
										reason: "Un-approved by an admin",
									} as const
								}
								confirm="Un-approve the design? This clears the tier and grant."
								label="Un-approve design"
							/>
						) : null}
						{designOverride ? (
							<ActionButton
								action={body => rpc.review.overrideDecision({ ...body, id: data.id })}
								body={{ action: "unapprove", grant: "keep", phase: "DESIGN", reason: "" } as const}
								confirm={`Un-approve the design but leave its grant with the maker? Only their ${CREDIT_NAME_PLURAL} are taken back, and it can only be re-approved at the same tier and grant unless the grant is cancelled first.`}
								label="Un-approve, keep grant"
								reasonPrompt="Why is this design being un-approved?"
							/>
						) : null}
						{designOverride ? (
							<ActionButton
								action={body => rpc.review.overrideDecision({ ...body, id: data.id })}
								body={{ action: "unapprove", grant: "cancel", phase: "DESIGN", reason: "" } as const}
								confirm={`Un-approve the design and cancel its card grant on HCB? Their ${CREDIT_NAME_PLURAL} are taken back and the card's unspent balance returns to the org.`}
								label="Un-approve, cancel grant"
								reasonPrompt="Why is this design being un-approved?"
								refreshOnError
								variant="danger"
							/>
						) : null}
						{buildOverride ? (
							<ActionButton
								action={body => rpc.review.overrideDecision({ ...body, id: data.id })}
								body={
									{
										action: "unapprove",
										phase: "BUILD",
										reason: "Un-approved by an admin",
									} as const
								}
								confirm={`Un-approve the build? This reconciles their ${CREDIT_NAME_PLURAL} back down.`}
								label="Un-approve build"
							/>
						) : null}
					</div>
				</ManageSection>
			) : null}
			{designWithdraw || buildWithdraw ? (
				<ManageSection title="Withdraw from review">
					<p className="hl-hint" style={{ marginTop: 0 }}>
						Takes the hand-in back, so the maker can edit it. A reviewer who holds it right now blocks this until their
						claim expires.
					</p>
					<div className="hl-stack hl-stack--tight">
						{designWithdraw ? (
							<ActionButton
								action={(body: { reason: string }) =>
									rpc.admin.forceUnsubmitPhase({ id: data.id, phase: Phase.DESIGN, reason: body.reason })
								}
								confirm="Withdraw the design from review? The reviewer's place in the queue is lost."
								label="Withdraw design"
								reasonPrompt="Why is this design being withdrawn from review?"
							/>
						) : null}
						{buildWithdraw ? (
							<ActionButton
								action={(body: { reason: string }) =>
									rpc.admin.forceUnsubmitPhase({ id: data.id, phase: Phase.BUILD, reason: body.reason })
								}
								confirm="Withdraw the build from review? The reviewer's place in the queue is lost."
								label="Withdraw build"
								reasonPrompt="Why is this build being withdrawn from review?"
							/>
						) : null}
					</div>
				</ManageSection>
			) : null}
			{designForce || buildForce ? (
				<ManageSection title="Force submit">
					<p className="hl-hint" style={{ marginTop: 0 }}>
						Hands the phase in for the maker, past the submissions window, the opening date of the week, the repo checks
						and the maker&apos;s submission limit. Any parts shortfall still needs the maker to agree to it themselves.
					</p>
					<div className="hl-stack hl-stack--tight">
						{designForce ? (
							<ActionButton
								action={(body: { reason: string }) =>
									rpc.admin.forceSubmitPhase({ id: data.id, phase: Phase.DESIGN, reason: body.reason })
								}
								confirm="Hand the design in for the maker, past the timing gates?"
								label="Force submit design"
								reasonPrompt="Why is this design being handed in for the maker?"
							/>
						) : null}
						{buildForce ? (
							<ActionButton
								action={(body: { reason: string }) =>
									rpc.admin.forceSubmitPhase({ id: data.id, phase: Phase.BUILD, reason: body.reason })
								}
								confirm="Hand the build in for the maker, past the timing gates?"
								label="Force submit build"
								reasonPrompt="Why is this build being handed in for the maker?"
							/>
						) : null}
					</div>
				</ManageSection>
			) : null}
		</>
	)
}
