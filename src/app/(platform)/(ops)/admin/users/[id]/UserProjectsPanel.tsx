import { Panel, Table } from "@/app/components/ui"
import type { ProjectAirtableLinks } from "@/lib/airtable/links"
import { themeLabel } from "@/lib/config/program"
import { projectTierId } from "@/lib/config/tiers"
import { HcbGrantCardStatus, PhaseStatus } from "@/lib/enums"
import type { FundingState } from "@/lib/funding-state"
import { isHcbConfigured } from "@/lib/hcb"
import { statusFor } from "@/lib/phase"
import { isPhaseDecided } from "@/lib/program"
import { toManageDisputes } from "@/lib/project-directory"
import type { UserDetail } from "@/lib/queries/admin-users"
import { ThemedProjectRow } from "./ThemedProjectRow"

export function UserProjectsPanel({
	airtableLinks,
	canManageCredit,
	canManageUsers,
	canMoveTheme,
	canOverride,
	canReview,
	fundingByProject,
	projects,
}: {
	airtableLinks: Map<string, ProjectAirtableLinks>
	canManageCredit: boolean
	canManageUsers: boolean
	canMoveTheme: boolean
	canOverride: boolean
	/** Whether the viewer may open the review platform, so a row offers its link only when it would not 404. */
	canReview: boolean
	fundingByProject: Map<string, FundingState>
	projects: UserDetail["themeProjects"]
}) {
	return (
		<Panel title="Themed projects" wide>
			{canManageCredit && isHcbConfigured() && (
				<p className="hl-hint" style={{ marginTop: 0 }}>
					HCB card grants are issued in bulk from the Grant cards page. A project shows its card grant here once it has
					been issued.
				</p>
			)}
			<Table
				className="hl-table--roomy"
				head={[
					"Project",
					"Review",
					"Tier",
					"Grant",
					"Hours",
					canMoveTheme || canManageUsers || canOverride ? "Actions" : null,
				].filter(Boolean)}
			>
				{projects.map(project => (
					<ThemedProjectRow
						canReview={canReview}
						data={{
							airtableLinks: airtableLinks.get(project.id) ?? {},
							approvedHours: project.approvedHours,
							buildStatus: project.buildStatus,
							// A returned card still links here: the money was paid and handed back, so the funded chip is not a card the maker holds.
							card:
								project.hcbGrantCards.find(card => card.status === HcbGrantCardStatus.ISSUED)
								?? project.hcbGrantCards.find(card => card.status === HcbGrantCardStatus.RETURNED)
								?? null,
							designFunding: fundingByProject.get(project.id) ?? null,
							designFundingDeclined: project.designFundingDeclined,
							designStatus: project.designStatus,
							disputes: toManageDisputes(project.disputes),
							extension: project.submissionExtensionUntil?.toISOString() ?? null,
							fundingIssued: project.fundingIssued,
							grantSent: project.hcbGrantTopUps.length > 0,
							// A grant is decided with the design, so one on an undecided project is an artefact of an import rather than money owed.
							grantUsd: project.designStatus === PhaseStatus.approved ? project.grantUsd : null,
							id: project.id,
							journal: project.workSessions.map(session => {
								const status = statusFor(project, session.phase)
								return {
									decided: isPhaseDecided(status),
									effectiveDate: session.effectiveDate,
									hoursApproved: session.hoursApproved,
									hoursClaimed: session.hoursClaimed,
									id: session.id,
									locked: status === PhaseStatus.in_review,
									phase: session.phase,
									title: session.title,
								}
							}),
							latestSubmissionId: project.latestSubmissionId,
							starterProjectId: project.starterProjectId,
							theme: project.theme,
							themeLabel: themeLabel(project.theme),
							tier: projectTierId(project),
							title: project.title,
						}}
						flags={{
							canEditHours: canOverride,
							canExtend: canManageUsers,
							canMoveTheme,
							canOverride,
							canSyncBom: canMoveTheme,
						}}
						key={project.id}
					/>
				))}
			</Table>
		</Panel>
	)
}
