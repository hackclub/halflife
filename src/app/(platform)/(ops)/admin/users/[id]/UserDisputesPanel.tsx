import Link from "next/link"
import type { ProjectManageDispute } from "@/app/components/admin/ProjectManagePanel"
import { Badge, type BadgeTone, EmptyState, Panel } from "@/app/components/ui"
import { DisputeThread } from "@/components/disputes/DisputeThread"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { formatUtcDateTime } from "@/lib/deadline"
import type { Phase } from "@/lib/enums"
import type { UserDetail } from "@/lib/queries/admin-users"

const PHASE_LABEL: { [_ in Phase]: string } = {
	BUILD: "Build",
	DESIGN: "Design",
}

/** One of the maker's disputes, with the project it is on. */
export interface UserDisputeEntry {
	dispute: ProjectManageDispute
	project: UserDetail["themeProjects"][number]
}

const lastActivityOf = (entry: UserDisputeEntry): number =>
	entry.dispute.dispute.messages.at(-1)?.at ?? entry.dispute.dispute.at

const awaitingStaffOf = (entry: UserDisputeEntry): boolean =>
	entry.dispute.dispute.resolvedAt === null && entry.dispute.dispute.messages.at(-1)?.fromReviewer !== true

/** The status a dispute's badge names, as the disputes queue names it. */
function statusOf(entry: UserDisputeEntry): { label: string; tone: BadgeTone } {
	const thread = entry.dispute.dispute
	if (thread.resolvedAt !== null)
		return {
			label: thread.outcome ? `Closed · ${thread.outcome.toLowerCase()}` : "Closed",
			tone: "muted",
		}
	if (awaitingStaffOf(entry)) return { label: "Awaiting you", tone: "warning" }
	return { label: "Awaiting maker", tone: "info" }
}

/** Open disputes first, the longest-waiting at the top; then closed ones, most recently closed first, as the queue orders them. */
function byQueue(a: UserDisputeEntry, b: UserDisputeEntry): number {
	const aOpen = a.dispute.dispute.resolvedAt === null
	const bOpen = b.dispute.dispute.resolvedAt === null
	if (aOpen && bOpen)
		return Number(awaitingStaffOf(b)) - Number(awaitingStaffOf(a)) || lastActivityOf(a) - lastActivityOf(b)
	if (aOpen !== bOpen) return aOpen ? -1 : 1
	return (b.dispute.dispute.resolvedAt ?? 0) - (a.dispute.dispute.resolvedAt ?? 0)
}

/**
 * Every dispute the maker has raised, across their projects, with its thread read-only: replying and closing happen on the
 * dispute page, which reviewers reach from here. The same threads sit in each project's manage panel on the Projects tab.
 */
export function UserDisputesPanel({
	canReview,
	entries,
}: Readonly<{ canReview: boolean; entries: UserDisputeEntry[] }>) {
	const ordered = entries.toSorted(byQueue)
	return (
		<Panel title="Disputes">
			{ordered.length === 0 ? (
				<EmptyState>No disputes yet.</EmptyState>
			) : (
				<div className="hl-stack">
					{ordered.map(entry => {
						const status = statusOf(entry)
						return (
							<div className="hl-stack hl-stack--tight" key={entry.dispute.dispute.id}>
								<div className="hl-row" style={{ alignItems: "center", gap: "0.75rem" }}>
									<span className="hl-entity-name">{projectDisplayTitle(entry.project)}</span>
									<Badge tone={status.tone}>{status.label}</Badge>
									<span className="hl-hint">
										{PHASE_LABEL[entry.dispute.phase]} · {themeLabel(entry.project.theme)} · Opened{" "}
										{formatUtcDateTime(new Date(entry.dispute.dispute.at))}
									</span>
									{canReview ? <Link href={`/admin/disputes/${entry.dispute.submissionId}`}>Open dispute</Link> : null}
								</div>
								<DisputeThread dispute={entry.dispute.dispute} surface="console" viewer="reviewer" />
							</div>
						)
					})}
				</div>
			)}
		</Panel>
	)
}
