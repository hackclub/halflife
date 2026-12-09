"use client"

import type { ProjectManageFlags } from "@/app/components/admin/ProjectManagePanel"
import { useInfiniteRows } from "@/app/components/admin/useInfiniteRows"
import { Button, EmptyState, Table } from "@/app/components/ui"
import { rpc } from "@/lib/rpc/client"
import { ProjectRow, type ProjectRowData } from "./ProjectRow"

/**
 * The project rows, loading the next page as the bottom of the table comes into view. The filters are in `baseUrl`, so a new search remounts this list rather than appending to the old one.
 */
export function ProjectList({
	canReview,
	filters,
	flags,
	initialCursor,
	initialRows,
	limit,
}: Readonly<{
	/** The page size the server read the first page with, so later pages continue at the same size. */
	limit: number
	/** Whether the viewer may open the review platform, so a row offers its link only when it would not 404. */
	canReview: boolean
	/** The filters as a query string, so a row's theme, tier or status can link to the list filtered by it. */
	filters: string
	flags: ProjectManageFlags
	initialCursor: string | null
	initialRows: ProjectRowData[]
}>) {
	const filterParams = new URLSearchParams(filters)
	const { cursor, failed, loadMore, loading, rows, sentinel } = useInfiniteRows<ProjectRowData>({
		fetchPage: pageCursor =>
			rpc.admin.listAdminProjects({
				cursor: pageCursor,
				limit,
				...(filterParams.get("build") ? { build: filterParams.get("build") ?? undefined } : {}),
				...(filterParams.get("design") ? { design: filterParams.get("design") ?? undefined } : {}),
				...(filterParams.get("extended") ? { extended: filterParams.get("extended") ?? undefined } : {}),
				...(filterParams.get("q") ? { q: filterParams.get("q") ?? undefined } : {}),
				...(filterParams.get("theme") ? { theme: filterParams.get("theme") ?? undefined } : {}),
				...(filterParams.get("tier") ? { tier: filterParams.get("tier") ?? undefined } : {}),
				...(filterParams.get("unstarted") ? { unstarted: filterParams.get("unstarted") ?? undefined } : {}),
			}),
		initialCursor,
		initialRows,
		keyOf: data => data.id,
	})
	const canManage = Object.values(flags).some(Boolean)

	if (rows.length === 0) return <EmptyState>No projects match.</EmptyState>

	return (
		<>
			<Table
				className="hl-table--roomy hl-table--projects"
				head={["Project", "Owner", "Theme", "Tier", "Review", canManage ? "Actions" : "Extension"]}
			>
				{rows.map(data => (
					<ProjectRow canReview={canReview} data={data} filters={filters} flags={flags} key={data.id} />
				))}
			</Table>
			<div aria-live="polite" className="hl-directory-footer">
				{failed ? (
					<>
						<span className="hl-hint">Could not load more projects.</span>
						<Button onClick={loadMore} type="button">
							Try again
						</Button>
					</>
				) : null}
				{loading ? <span className="hl-hint">Loading more projects…</span> : null}
				{!loading && !failed && cursor === null ? (
					<span className="hl-hint">All {rows.length} projects are shown.</span>
				) : null}
			</div>
			<div aria-hidden="true" ref={sentinel} />
		</>
	)
}
