import type { Metadata, Route } from "next"
import Link from "next/link"
import { AdminTabs, tabHrefs } from "@/app/components/admin/AdminTabs"
import { ExcludedGrantList } from "@/app/components/admin/ExcludedGrantList"
import { TabKeys } from "@/app/components/admin/TabKeys"
import { UserGrantCards } from "@/app/components/admin/UserGrantCards"
import { ExportGrantCardsCsvForm } from "@/app/components/forms/ExportGrantCardsCsvForm"
import { HcbConnectForm } from "@/app/components/forms/HcbConnectForm"
import { IssueGrantCardsForm } from "@/app/components/forms/IssueGrantCardsForm"
import {
	Badge,
	Button,
	EmptyState,
	Field,
	FilterBar,
	PageHeader,
	Panel,
	Select,
	Stat,
	Table,
	TextInput,
} from "@/app/components/ui"
import { IconSearch } from "@/app/components/ui/icons"
import { themeLabel } from "@/lib/config/program"
import { formatUtcDateTime } from "@/lib/deadline"
import { HcbGrantCardBatchStatus } from "@/lib/enums"
import { listGrantCardExports } from "@/lib/grant-card-export"
import { issuedDesignApprovedFrom } from "@/lib/grant-card-filters"
import { findMakerGrantCards } from "@/lib/grant-card-lookup"
import { previewCardGrants } from "@/lib/grant-card-preview"
import {
	countIncompleteGrantCardBatches,
	ISSUED_CARDS_LIMIT,
	type IssuedGrantCardBatchOption,
	type IssuedGrantCardFilters,
	type IssuedGrantCardRow,
	issuedGrantCardCounts,
	listGrantCardBatches,
	listIssuedGrantCardBatches,
	listIssuedGrantCards,
} from "@/lib/grant-card-queries"
import { readStoredRefreshToken } from "@/lib/hcb-credential"
import { hcbGrantUrl } from "@/lib/hcb-grant-url"
import { utcDay } from "@/lib/ledger-filters"
import { formatUsd } from "@/lib/money"
import { fmtInt } from "@/lib/numbers"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { DAY_MS } from "@/lib/time"

export const metadata: Metadata = {
	title: "Grant cards",
}

export const dynamic = "force-dynamic"

const BATCH_TONE: { [_: string]: "success" | "warning" | "danger" | "muted" } = {
	COMPLETED: "success",
	FAILED: "danger",
	PARTIAL: "warning",
	PROCESSING: "warning",
}

/** The tabs in the order the chips and the [ and ] keys step through them. */
const TABS = [
	{ id: "issue", label: "Issue" },
	{ id: "ready", label: "Ready" },
	{ id: "excluded", label: "Excluded" },
	{ id: "batches", label: "Batches" },
	{ id: "issued", label: "Issued" },
	{ id: "maker", label: "Maker" },
] as const

type GrantTab = (typeof TABS)[number]["id"]

const tabHref = (id: GrantTab): Route => (id === "issue" ? "/admin/grants" : `/admin/grants?tab=${id}`)

/** The issued tab narrowed to the cards the "Live on un-approved designs" stat counts. */
const UNAPPROVED_ISSUED_HREF: Route = "/admin/grants?tab=issued&design=unapproved"

interface Search {
	batch?: SearchParamValue
	design?: SearchParamValue
	from?: SearchParamValue
	maker?: SearchParamValue
	q?: SearchParamValue
	tab?: SearchParamValue
	to?: SearchParamValue
}
interface Props {
	searchParams: Promise<Search>
}

export default async function AdminGrantsPage({ searchParams }: Props) {
	await requirePermissionPage(Permission.MANAGE_CREDIT)
	// The tab and every filter, taken as the single value the URL named: a repeated parameter arrives as an array, which is not a value this page can read.
	const {
		batch: batchParam,
		design: designParam,
		from,
		maker: makerParam,
		q,
		tab: requestedTab,
		to,
	} = firstValues(await searchParams)
	const tab: GrantTab = TABS.find(item => item.id === requestedTab)?.id ?? "issue"

	// The issued tab's filters, as the query reads them: anything unrecognised in the query string is dropped, not trusted.
	const designApproved = issuedDesignApprovedFrom(designParam)
	const fromDay = utcDay(from)
	const toDay = utcDay(to)
	const issuedFilters: IssuedGrantCardFilters = {
		batchId: batchParam?.trim() || undefined,
		designApproved,
		from: fromDay,
		q: q?.trim() || undefined,
		// The "to" day is inclusive, so the bound is the midnight after it.
		to: toDay ? new Date(toDay.getTime() + DAY_MS) : undefined,
	}
	const filtersActive =
		issuedFilters.q !== undefined
		|| issuedFilters.batchId !== undefined
		|| designApproved !== undefined
		|| fromDay !== undefined
		|| toDay !== undefined
	const [preview, batches, csvExports, hcbConnected, cardCounts, issuedBatches, incompleteBatches, issued] =
		await Promise.all([
			previewCardGrants(),
			listGrantCardBatches(20),
			listGrantCardExports(20),
			readStoredRefreshToken(),
			issuedGrantCardCounts(),
			tab === "issued" ? listIssuedGrantCardBatches() : Promise.resolve<IssuedGrantCardBatchOption[]>([]),
			countIncompleteGrantCardBatches(),
			tab === "issued"
				? listIssuedGrantCards(issuedFilters)
				: Promise.resolve<{ cards: IssuedGrantCardRow[]; truncated: boolean }>({ cards: [], truncated: false }),
		])
	// The Maker tab's lookup, from whatever was pasted: an email, a link, or an id of a project, order or card.
	const makerQuery = tab === "maker" ? makerParam?.trim() : undefined
	const maker = makerQuery ? await findMakerGrantCards(makerQuery) : null
	// A batch the URL names that no live card sits in still filters the list, so the menu carries it as a choice rather than showing "Any batch" over a filtered list.
	const batchChoiceMissing =
		issuedFilters.batchId !== undefined && !issuedBatches.some(option => option.id === issuedFilters.batchId)

	// Cards an admin's un-approval left with the maker. Nothing else reminds anyone they are out.
	const keptCount = cardCounts.unapproved
	const counts: { [_ in GrantTab]?: number } = {
		batches: incompleteBatches,
		excluded: preview.excluded.length,
		issued: cardCounts.total,
		ready: preview.eligible.length,
	}

	return (
		<div className="hl-stack hl-page-wide">
			<PageHeader
				actions={
					<AdminTabs countFor={item => counts[item.id]} current={tab} hrefFor={item => tabHref(item.id)} items={TABS} />
				}
				compact
				subtitle="Issue HCB card grants for approved designs. The amount is each project's BOM total."
				title="Grant cards"
			/>
			<TabKeys current={tabHref(tab)} hrefs={tabHrefs(TABS, item => tabHref(item.id))} />

			<div className="hl-row">
				<Stat label="Ready to issue" value={preview.eligible.length} />
				<Stat label="Batch total" value={formatUsd(preview.totalCents / 100)} />
				<Stat label="HCB balance" value={preview.balanceCents === null ? "-" : formatUsd(preview.balanceCents / 100)} />
				{keptCount > 0 ? (
					<Link href={UNAPPROVED_ISSUED_HREF}>
						<Stat label="Live on un-approved designs" value={keptCount} />
					</Link>
				) : null}
			</div>

			{tab === "issue" ? (
				<>
					<Panel title="HCB connection">
						<p className="hl-hint">
							Half Life pays from the HCB organisation through an OAuth application. Connecting stores a rotating
							refresh token on this deployment; HCB must be connected before cards can be issued.
						</p>
						<HcbConnectForm connected={hcbConnected !== null} />
					</Panel>

					<div className="hl-grant-pair">
						<Panel title="Issue card grants">
							<IssueGrantCardsForm initial={preview} />
						</Panel>

						<Panel title="HCB CSV import">
							<p className="hl-hint">
								No HCB API token? Generate an import file instead: it carries the same ready projects and amounts, and
								uploading it on HCB creates the cards there.
							</p>
							<ExportGrantCardsCsvForm
								initial={{
									eligibleCount: preview.eligible.length,
									fingerprint: preview.fingerprint,
									totalCents: preview.totalCents,
								}}
							/>
						</Panel>
					</div>
				</>
			) : null}

			{tab === "ready" ? (
				<Panel title="Ready projects" wide>
					{preview.eligible.length === 0 ? (
						<EmptyState>No approved project is ready for a card grant.</EmptyState>
					) : (
						<Table head={["Project", "Maker", "Theme", "BOM", "Lines", "Tier grant"]}>
							{preview.eligible.map(row => (
								<tr key={row.projectId}>
									<td>
										<Link href={`/admin/users/${row.ownerId}?tab=projects#project-${row.projectId}`}>
											{row.title || "Untitled"}
										</Link>
										<div className="hl-hint hl-mono">{row.projectId}</div>
									</td>
									<td>{row.ownerName}</td>
									<td>{themeLabel(row.theme)}</td>
									<td className="hl-mono">{formatUsd(row.amountCents / 100)}</td>
									<td className="hl-mono">{row.bomLineCount}</td>
									<td className="hl-mono">{row.grantUsd === null ? "-" : formatUsd(row.grantUsd)}</td>
								</tr>
							))}
						</Table>
					)}
				</Panel>
			) : null}

			{tab === "excluded" ? (
				<Panel title="Excluded" wide>
					{preview.excluded.length === 0 ? (
						<EmptyState>No project was left out of the batch.</EmptyState>
					) : (
						<ExcludedGrantList rows={preview.excluded} />
					)}
				</Panel>
			) : null}

			{tab === "batches" ? (
				<>
					<Panel title="Generated CSV files" wide>
						{csvExports.length === 0 ? (
							<EmptyState>No import file has been generated yet.</EmptyState>
						) : (
							<Table head={["File", "Generated", "Cards", "Total", ""]}>
								{csvExports.map(csvExport => (
									<tr key={csvExport.batchId}>
										<td className="hl-mono">{csvExport.batchId}</td>
										<td>{formatUtcDateTime(csvExport.createdAt)}</td>
										<td className="hl-mono">{csvExport.count}</td>
										<td className="hl-mono">{formatUsd(csvExport.totalCents / 100)}</td>
										<td>
											<a href={`/api/admin/grant-cards/exports/${csvExport.batchId}/download`}>Download CSV</a>
										</td>
									</tr>
								))}
							</Table>
						)}
					</Panel>

					<Panel title="Recent batches" wide>
						{batches.length === 0 ? (
							<EmptyState>No card grants have been issued yet.</EmptyState>
						) : (
							<Table head={["Batch", "Created", "Status", "Total", "Issued", "Failed", "Ambiguous", "Skipped"]}>
								{batches.map(batch => (
									<tr key={batch.id}>
										<td>
											<Link className="hl-mono" href={`/admin/grants/${batch.id}`}>
												{batch.id}
											</Link>
										</td>
										<td>{formatUtcDateTime(batch.createdAt)}</td>
										<td>
											<Badge tone={BATCH_TONE[batch.status] ?? "muted"}>
												{batch.status === HcbGrantCardBatchStatus.PROCESSING
													? "processing"
													: batch.status.toLowerCase()}
											</Badge>
										</td>
										<td className="hl-mono">{formatUsd(batch.totalCents / 100)}</td>
										<td className="hl-mono">{batch.issuedCount}</td>
										<td className="hl-mono">{batch.failedCount}</td>
										<td className="hl-mono">{batch.ambiguousCount}</td>
										<td className="hl-mono">{batch.skippedCount}</td>
									</tr>
								))}
							</Table>
						)}
					</Panel>
				</>
			) : null}

			{tab === "issued" ? (
				<>
					<Panel>
						<FilterBar
							footer={<span className="hl-hint">Dates and times are UTC.</span>}
							leading={
								/* The search is the one thing most lookups start with, so it gets its own row and the only primary button. The hidden tab keeps the bar on this tab: a form that named none would land back on Issue. */
								<div className="hl-filters__search">
									<input name="tab" type="hidden" value="issued" />
									<TextInput
										aria-label="Search issued cards"
										defaultValue={q ?? ""}
										name="q"
										placeholder="Search by project title, maker, or project, batch or HCB grant ID"
									/>
									<Button type="submit">
										<IconSearch /> Search
									</Button>
								</div>
							}
							resetHref={tabHref("issued")}
						>
							<Field label="Design">
								{/* The select is uncontrolled, so it keeps whatever it was first given: the key remounts it when the un-approved stat sets the filter, or the bar would say "Any design" over a filtered list. */}
								<Select defaultValue={designParam ?? ""} key={designParam ?? ""} name="design">
									<option value="">Any design</option>
									<option value="approved">Approved only</option>
									<option value="unapproved">Design not approved</option>
								</Select>
							</Field>
							<Field label="Batch">
								<Select defaultValue={issuedFilters.batchId ?? ""} key={issuedFilters.batchId ?? ""} name="batch">
									<option value="">Any batch</option>
									{batchChoiceMissing ? <option value={issuedFilters.batchId}>{issuedFilters.batchId}</option> : null}
									{issuedBatches.map(option => (
										<option key={option.id} value={option.id}>
											{option.id}
										</option>
									))}
								</Select>
							</Field>
							<Field label="Issued from">
								<TextInput defaultValue={from ?? ""} name="from" type="date" />
							</Field>
							<Field label="Issued to">
								<TextInput defaultValue={to ?? ""} name="to" type="date" />
							</Field>
						</FilterBar>
					</Panel>

					<Panel title="Issued cards" wide>
						{cardCounts.total === 0 ? (
							<EmptyState>No card grant has been issued yet.</EmptyState>
						) : issued.cards.length === 0 ? (
							<EmptyState>No issued cards match those filters.</EmptyState>
						) : (
							<>
								{filtersActive || issued.truncated ? (
									<p className="hl-hint">
										Showing {fmtInt(issued.cards.length)} of {fmtInt(cardCounts.total)} issued cards.
										{issued.truncated
											? ` Only the newest ${fmtInt(ISSUED_CARDS_LIMIT)} are listed – narrow the filters to see older ones.`
											: null}
									</p>
								) : null}
								<Table head={["Project", "Maker", "Amount", "Issued", "HCB grant", "Batch"]}>
									{issued.cards.map(card => (
										<tr id={`card-${card.id}`} key={card.id}>
											<td>
												{card.title || "Untitled"}{" "}
												{card.designApproved ? null : (
													<Badge
														title="Kept by an admin's un-approval: the maker still holds this grant. Cancel it from its batch if the design isn't coming back"
														tone="warning"
													>
														design not approved
													</Badge>
												)}
												<div className="hl-hint hl-mono">{card.projectId}</div>
											</td>
											<td>{card.makerName}</td>
											<td className="hl-mono">{formatUsd(card.amountCents / 100)}</td>
											<td>{card.issuedAt ? formatUtcDateTime(card.issuedAt) : "-"}</td>
											<td className="hl-mono">
												{card.hcbCardGrantId ? (
													<a href={hcbGrantUrl(card.hcbCardGrantId)}>{card.hcbCardGrantId}</a>
												) : (
													"-"
												)}
											</td>
											<td>
												<Link className="hl-mono" href={`/admin/grants/${card.batchId}`}>
													{card.batchId}
												</Link>
											</td>
										</tr>
									))}
								</Table>
							</>
						)}
					</Panel>
				</>
			) : null}

			{tab === "maker" ? (
				<>
					<Panel>
						<FilterBar
							leading={
								/* Any one value is enough, so there is a single field: the resolver works out what it is. */
								<div className="hl-filters__search">
									<input name="tab" type="hidden" value="maker" />
									<TextInput
										aria-label="Find a maker's grant cards"
										defaultValue={makerParam ?? ""}
										name="maker"
										placeholder="Email, HCB grant link, or a project, order or card id"
									/>
									<Button type="submit">
										<IconSearch /> Find
									</Button>
								</div>
							}
							resetHref={tabHref("maker")}
						>
							{null}
						</FilterBar>
					</Panel>

					{makerQuery && !maker ? (
						<Panel title="Maker">
							<EmptyState>No maker matches “{makerQuery}”.</EmptyState>
						</Panel>
					) : null}

					{maker ? (
						<>
							<Panel
								actions={
									<Link href={`/admin/users/${maker.maker.id}?tab=grant-cards`}>Open the maker&apos;s page</Link>
								}
								title={`Grant cards for ${maker.maker.name}`}
							>
								<p className="hl-hint">
									Matched by {maker.matchedBy}. Every card the account holds is listed, whichever one the query named.
								</p>
							</Panel>
							<UserGrantCards canSettle cards={maker.cards} userId={maker.maker.id} />
						</>
					) : null}
				</>
			) : null}
		</div>
	)
}
