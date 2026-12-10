import type { Metadata, Route } from "next"
import Link from "next/link"
import { TabHotkey } from "@/app/components/admin/TabHotkey"
import { TabKeys } from "@/app/components/admin/TabKeys"
import { tabHotkeyShortcut } from "@/app/components/admin/tab-hotkey"
import { PageHeader } from "@/app/components/ui"
import { requireAnyPermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { ActivityTab } from "./ActivityTab"
import { JobsTab } from "./JobsTab"
import { PeopleTab } from "./PeopleTab"
import { ReviewsTab } from "./ReviewsTab"
import { SummaryTab } from "./SummaryTab"

export const metadata: Metadata = {
	title: "Overview",
}

export const dynamic = "force-dynamic"

/** The tabs in the order the chips and the [ and ] keys step through them. */
const TABS = [
	{ id: "summary", label: "Summary" },
	{ id: "people", label: "People" },
	{ id: "reviews", label: "Reviews" },
	{ id: "activity", label: "Activity" },
	{ id: "jobs", label: "Jobs" },
] as const

type OverviewTab = (typeof TABS)[number]["id"]

const tabHref = (id: OverviewTab): Route => (id === "summary" ? "/admin" : `/admin?tab=${id}`)

interface Props {
	searchParams: Promise<{ tab?: SearchParamValue }>
}

export default async function AdminOverviewPage({ searchParams }: Props) {
	await requireAnyPermissionPage(
		Permission.VIEW_USERS,
		Permission.MANAGE_SHOP,
		Permission.FULFILL_ORDERS,
		Permission.VIEW_AUDIT_LOG,
		Permission.MANAGE_PROGRAM,
	)
	// The tab, taken as the single value the URL named: a repeated parameter arrives as an array, which is not a tab.
	const { tab: requestedTab } = firstValues(await searchParams)
	const tab: OverviewTab = TABS.find(item => item.id === requestedTab)?.id ?? "summary"

	return (
		<div className="hl-stack">
			<PageHeader
				actions={
					<div className="hl-tabs">
						{TABS.map((item, index) => (
							<Link
								aria-current={item.id === tab || undefined}
								aria-keyshortcuts={tabHotkeyShortcut(index)}
								className="hl-chip"
								href={tabHref(item.id)}
								key={item.id}
							>
								{item.label}
								<TabHotkey index={index} />
							</Link>
						))}
					</div>
				}
				compact
				title="Overview"
			/>
			<TabKeys current={tabHref(tab)} hrefs={TABS.map(item => tabHref(item.id))} />

			{tab === "summary" ? <SummaryTab /> : null}
			{tab === "people" ? <PeopleTab /> : null}
			{tab === "reviews" ? <ReviewsTab /> : null}
			{tab === "activity" ? <ActivityTab /> : null}
			{tab === "jobs" ? <JobsTab /> : null}
		</div>
	)
}
