"use client"

import Link from "next/link"
import { useState } from "react"
import { ManageButton, ManageRow } from "@/app/components/admin/ProjectManage"
import {
	hasProjectActions,
	type ProjectManageData,
	type ProjectManageFlags,
	ProjectManageSections,
} from "@/app/components/admin/ProjectManagePanel"
import { ReviewStages } from "@/app/components/admin/ReviewStages"
import { HardLink } from "@/components/site/HardLink"
import { HcbGrantCardStatus } from "@/lib/enums"
import type { FundingState } from "@/lib/funding-state"
import { hcbGrantUrl } from "@/lib/hcb-grant-url"

/** One themed project on a participant's admin page. */
export interface ThemedProjectRowData extends ProjectManageData {
	/** The project's rows in the Airtable submission table, by phase. Empty unless the caller may see contact details. */
	airtableLinks: { BUILD?: string; DESIGN?: string }
	approvedHours: number | null
	/**
	 * The project's design card grant, when there is one: linked to its row on the grant cards page, and to its HCB grant.
	 * A returned card is shown too, so a funded project whose maker handed the card back does not read as unfunded.
	 */
	card: { hcbCardGrantId: string | null; id: string; status: string } | null
	/** Where an approved design's money stands, when it has a grant to wait on. */
	designFunding: FundingState | null
	/** The newest hand-in, whose review page is what "Review platform" opens. Null until a phase has been handed in. */
	latestSubmissionId: string | null
	themeLabel: string
	tier: number | null
	title: string
}

export function ThemedProjectRow({
	canReview,
	flags,
	data,
}: Readonly<{
	canReview: boolean
	flags: ProjectManageFlags
	data: ThemedProjectRowData
}>) {
	const [open, setOpen] = useState(false)
	const panelId = `manage-${data.id}`
	const hasActions = hasProjectActions(data, flags)

	return (
		<>
			<tr id={`project-${data.id}`}>
				<td className="hl-cell-project">
					<span className="hl-entity-name">{data.themeLabel}</span>
					<div className="hl-hint">{data.title}</div>
					<div className="hl-entity-links">
						<Link href={`/projects/${data.id}`}>Public project</Link>
						{canReview && data.latestSubmissionId ? (
							<HardLink href={`/reviews/${data.latestSubmissionId}`}>Review platform</HardLink>
						) : null}
						{data.airtableLinks.DESIGN ? (
							<a href={data.airtableLinks.DESIGN} rel="noopener noreferrer" target="_blank">
								Airtable design
							</a>
						) : null}
						{data.airtableLinks.BUILD ? (
							<a href={data.airtableLinks.BUILD} rel="noopener noreferrer" target="_blank">
								Airtable build
							</a>
						) : null}
					</div>
				</td>
				<td className="hl-cell-review">
					<ReviewStages
						buildStatus={data.buildStatus}
						designFunding={data.designFunding}
						designStatus={data.designStatus}
					/>
				</td>
				<td>{data.tier ?? "-"}</td>
				<td>
					{data.grantUsd === null ? "-" : `$${data.grantUsd}`}
					{data.card ? (
						<div className="hl-hint">
							<Link href={`/admin/grants?tab=issued#card-${data.card.id}`}>
								card grant {data.card.status === HcbGrantCardStatus.RETURNED ? "returned" : "issued"}
							</Link>
							{data.card.hcbCardGrantId ? (
								<>
									{" · "}
									<a href={hcbGrantUrl(data.card.hcbCardGrantId)}>view on HCB</a>
								</>
							) : null}
						</div>
					) : null}
					{data.grantSent ? <div className="hl-hint">top-up sent</div> : null}
				</td>
				<td className="hl-mono">{data.approvedHours ?? "-"}</td>
				<td className="hl-cell-actions">
					{hasActions ? (
						<ManageButton onToggle={() => setOpen(value => !value)} open={open} panelId={panelId} />
					) : (
						<span className="hl-muted">-</span>
					)}
				</td>
			</tr>
			<ManageRow id={panelId} open={open && hasActions}>
				<ProjectManageSections canReview={canReview} data={data} flags={flags} />
			</ManageRow>
		</>
	)
}
