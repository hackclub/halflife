import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { CopyEmail } from "@/app/components/admin/CopyEmail"
import { TabHotkey } from "@/app/components/admin/TabHotkey"
import { TabKeys } from "@/app/components/admin/TabKeys"
import { tabHotkeyShortcut } from "@/app/components/admin/tab-hotkey"
import { UserTimeline } from "@/app/components/admin/UserTimeline"
import { CreditGrantForm } from "@/app/components/forms/CreditGrantForm"
import { EmailForm } from "@/app/components/forms/EmailForm"
import { PenaltyCard } from "@/app/components/forms/PenaltyCard"
import { RoleEditor } from "@/app/components/forms/RoleEditor"
import { Badge, EmptyState, PageHeader, Panel, Stat, statusLabel, statusTone } from "@/app/components/ui"
import { type ProjectAirtableLinks, projectAirtableLinks } from "@/lib/airtable/links"
import { CREDIT_NAME_PLURAL, scheduledWeekFor } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import { Phase } from "@/lib/enums"
import { designFundingStates } from "@/lib/funding-state-queries"
import { verificationStatusFromHca } from "@/lib/hca-profile"
import { penaltyFor } from "@/lib/moderation"
import { requirePermissionPage } from "@/lib/page-guards"
import { hasPermission, hasRole, Permission, permissionSummary, Role, readablePermission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { toManageDisputes } from "@/lib/project-directory"
import { getUserDetail } from "@/lib/queries/admin-users"
import { requestTime } from "@/lib/request-time"
import { firstValues, type SearchParamValue } from "@/lib/search-params"
import { parseDbTimestamp } from "@/lib/time"
import { getUserGrantCards } from "@/lib/user-grant-cards"
import { UserExtensionPanels, UserModerationPanel } from "./UserAccountPanels"
import { UserDisputesPanel } from "./UserDisputesPanel"
import { UserGrantCards } from "./UserGrantCards"
import { UserLedgerPanel, UserOrdersPanel } from "./UserLedgerPanels"
import { UserProjectsPanel } from "./UserProjectsPanel"
import { historyEventsOf, weekExtensionOptionsOf } from "./user-page-model"

export const metadata: Metadata = {
	title: "User",
}

export const dynamic = "force-dynamic"

type Tab =
	| "disputes"
	| "email"
	| "extensions"
	| "grant-cards"
	| "history"
	| "ledger"
	| "moderation"
	| "orders"
	| "projects"
	| "roles"

/** The account's panels, in the order the page shows them. A tab is the only panel on the page, so switching one changes what is read rather than where the reader has scrolled to. */
const TABS: { id: Tab; label: string }[] = [
	{ id: "history", label: "History" },
	{ id: "email", label: "Email" },
	{ id: "moderation", label: "Moderation" },
	{ id: "extensions", label: "Extensions" },
	{ id: "roles", label: "Roles" },
	{ id: "projects", label: "Projects" },
	{ id: "disputes", label: "Disputes" },
	{ id: "ledger", label: "Ledger" },
	{ id: "orders", label: "Orders" },
	{ id: "grant-cards", label: "Grant cards" },
]

/** The tab the URL names, or null when it names none this page has. */
function tabFrom(value: string | undefined): Tab | null {
	return TABS.find(tab => tab.id === value)?.id ?? null
}

interface Props {
	params: Promise<{ id: string }>
	searchParams: Promise<{ tab?: SearchParamValue }>
}

export default async function AdminUserPage({ params, searchParams }: Props) {
	const { roles } = await requirePermissionPage(Permission.VIEW_USERS)
	const { id } = await params
	// The tab and any other parameter, each taken as the single value the URL named: a repeated parameter arrives as an array, which is not a tab.
	const { tab: requestedTab } = firstValues(await searchParams)
	const canManageCredit = hasPermission(roles, Permission.MANAGE_CREDIT)
	const includePii = hasRole(roles, Role.ADMIN) || hasRole(roles, Role.AUDITOR)
	// Fresh from HCA, not the status stored at the last sign-in: a maker who verified since then must not be shown a locked payout, and the routes check the same answer. Always asked rather than only when the stored answer is not yes, so a status HCA has since withdrawn stops reading as verified. Only asked when this page can issue something, because it may call HCA.
	const freshIdentityStatus = canManageCredit ? await verificationStatusFromHca(id) : null

	const detail = await getUserDetail(id, {
		includeSensitive: includePii,
	})
	if (!detail) notFound()

	const { user, balances, ledger, orders, printer } = detail
	// The word the stat shows: HCA's answer when this page asked for one, otherwise the stored column. A null is "unknown" rather than "unverified": it is no answer at all – a staff import, or a caller the field is hidden from – not a refusal.
	const identityStatus = freshIdentityStatus ?? user.verificationStatus
	// The Airtable rows are contact-bearing, so they are read only for the callers who see the rest of the contact details.
	const airtableLinks = includePii
		? await projectAirtableLinks(user.themeProjects.map(project => project.id))
		: new Map<string, ProjectAirtableLinks>()
	const summary = permissionSummary(user.roles.map(r => r.role))
	const canManageRoles = hasPermission(roles, Permission.MANAGE_ROLES)
	const canManageUsers = hasPermission(roles, Permission.MANAGE_USERS)
	const canOverride = hasPermission(roles, Permission.OVERRIDE_DECISIONS)
	const canMoveTheme = hasPermission(roles, Permission.MANAGE_PROGRAM)
	const canReview = hasPermission(roles, Permission.REVIEW_SUBMISSIONS)
	// Where each approved design's money stands (queued, awaiting funding, funded), read the same way the maker's own pages read it.
	const fundingByProject = await designFundingStates(user.themeProjects)
	// A theme's design and build share one row, so ordering the rows by the design week reads 1 & 6, 2 & 7, … with a warm-up (week 0) first.
	const projectsByWeek = user.themeProjects.toSorted(
		(a, b) => scheduledWeekFor(a.theme, Phase.DESIGN) - scheduledWeekFor(b.theme, Phase.DESIGN),
	)
	// Banning and suspending are the ADMIN seat specifically: the same blast radius as reversing a role grant, reached through the same panel.
	const isAdmin = hasRole(roles, Role.ADMIN)
	const penalties = isAdmin
		? await db.orm.public.User.whereUnique({ id })
				.select("bannedAt", "bannedById", "banReason", "suspendedById", "suspendedUntil", "suspensionReason")
				.first()
		: null
	// How much of the ban's own hide is still on record, so unban can offer restore. Two counts, taken when only admins reach this branch and rarely: a member with penalties.
	const rollbackContentHidden = isAdmin
		? (
				await Promise.all([
					db.orm.public.Post.where({ userId: id })
						.where(post => post.hiddenByBanAt.isNotNull())
						.aggregate(a => ({ count: a.count() })),
					db.orm.public.PostComment.where({ userId: id })
						.where(comment => comment.hiddenByBanAt.isNotNull())
						.aggregate(a => ({ count: a.count() })),
				])
			).some(r => r.count > 0)
		: false
	// Which penalty is on right now. An expired suspension still has its end timestamp on the row, so the timestamps alone cannot decide whether to show a badge.
	const penalty = penalties ? penaltyFor(penalties.bannedAt, penalties.suspendedUntil) : "none"

	// A tab exists only when its panel would draw something: an empty Email tab is a dead end, and a role editor nobody may use is not a place to send someone.
	const tabs = TABS.filter(item => {
		if (item.id === "email" || item.id === "extensions") return canManageUsers
		if (item.id === "moderation") return canManageUsers || (isAdmin && penalties !== null)
		return true
	})
	const requested = tabFrom(requestedTab)
	const tab = requested && tabs.some(item => item.id === requested) ? requested : "history"
	const grantCards = tab === "grant-cards" ? await getUserGrantCards(id) : null
	// Every dispute across the maker's projects, flattened: the thread for each sits in its project's manage panel on the Projects tab, and this tab is where they are read together.
	const disputeEntries =
		tab === "disputes"
			? projectsByWeek.flatMap(project => toManageDisputes(project.disputes).map(dispute => ({ dispute, project })))
			: []

	const now = await requestTime()
	const weekExtensionOptions = weekExtensionOptionsOf(user.weekExtensions, now)
	const timeline = historyEventsOf(user, ledger)

	return (
		<div className="hl-stack">
			<PageHeader
				actions={
					<div className="hl-row">
						{user.fraudFlagged ? <Badge tone="danger">flagged</Badge> : null}
						<div className="hl-tabs">
							{tabs.map((item, index) => (
								<Link
									aria-current={item.id === tab || undefined}
									aria-keyshortcuts={tabHotkeyShortcut(index)}
									className="hl-chip"
									href={item.id === "history" ? `/admin/users/${id}` : `/admin/users/${id}?tab=${item.id}`}
									key={item.id}
								>
									{item.label}
									<TabHotkey index={index} />
								</Link>
							))}
						</div>
					</div>
				}
				compact
				subtitle={
					<div className="hl-row">
						<CopyEmail email={user.email} />
						<a
							className="hl-hint"
							href={`https://hcb.hackclub.com/ysws-half-life/card_grants/card_overview?q=${encodeURIComponent(user.email)}`}
							rel="noopener noreferrer"
							target="_blank"
						>
							Grant cards on HCB
						</a>
					</div>
				}
				title={displayName(user, user.email)}
			/>
			<TabKeys
				current={tab === "history" ? `/admin/users/${id}` : `/admin/users/${id}?tab=${tab}`}
				hrefs={tabs.map(item => (item.id === "history" ? `/admin/users/${id}` : `/admin/users/${id}?tab=${item.id}`))}
			/>

			{/* The nickname is what every surface shows; this is the one place staff need the whole name, because the payout and shipping rows split it. */}
			{user.name && user.name !== displayName(user) ? <p className="hl-hint">Full name on file: {user.name}</p> : null}

			<div className="hl-row">
				<Stat label={`${CREDIT_NAME_PLURAL} to spend`} value={balances.spendable} />
				<Stat label="Printer fund" value={balances.banked} />
				<Stat label="Projects shipped" value={`${printer.shippedCount} / ${printer.required}`} />
				<Stat
					label="Verified"
					value={
						<span className={`hl-ink--${statusTone(identityStatus ?? "unknown")}`} style={{ fontSize: "1.1rem" }}>
							{statusLabel(identityStatus ?? "unknown")}
						</span>
					}
				/>
			</div>

			{tab === "history" ? (
				<Panel title="History">
					{timeline.length === 0 ? <EmptyState>Nothing recorded yet.</EmptyState> : <UserTimeline events={timeline} />}
				</Panel>
			) : null}

			{tab === "email" && canManageUsers ? (
				<Panel title="Email">
					<EmailForm current={user.email} userId={id} />
				</Panel>
			) : null}

			{tab === "moderation" && canManageUsers ? (
				<UserModerationPanel fraudFlagged={user.fraudFlagged} userId={id} />
			) : null}

			{tab === "extensions" && canManageUsers ? (
				<UserExtensionPanels
					extensionUntil={user.submissionExtensionUntil}
					options={weekExtensionOptions}
					userId={id}
				/>
			) : null}

			{tab === "moderation" && isAdmin && penalties ? (
				<Panel title="Penalties">
					{penalty === "none" ? null : (
						<div className="hl-row">
							<Badge tone={penalty === "banned" ? "danger" : "warning"}>{penalty}</Badge>
						</div>
					)}
					<PenaltyCard
						banned={penalties.bannedAt !== null}
						bannedAt={penalties.bannedAt ? parseDbTimestamp(penalties.bannedAt).toISOString() : null}
						banReason={penalties.banReason}
						rollbackContentHidden={rollbackContentHidden}
						suspended={penalty === "suspended"}
						suspendedUntil={penalties.suspendedUntil ? parseDbTimestamp(penalties.suspendedUntil).toISOString() : null}
						suspensionReason={penalties.suspensionReason}
						userId={id}
					/>
				</Panel>
			) : null}

			{tab === "roles" && canManageRoles ? (
				<Panel title="Roles">
					<RoleEditor current={user.roles.map(r => r.role)} userId={id} />
				</Panel>
			) : null}

			{/* What the roles above actually amount to, which is the question a person granting one is really asking. A seat is a name; the level is the reach. */}
			{tab === "roles" ? (
				<Panel title="Access">
					<p className="hl-hint" style={{ marginTop: 0 }}>
						{summary.permissions.length > 0
							? `Can ${summary.permissions.map(readablePermission).join(", ")}.`
							: "Holds no staff permissions, so this account cannot reach the staff console."}
					</p>
				</Panel>
			) : null}

			{tab === "projects" ? (
				<UserProjectsPanel
					airtableLinks={airtableLinks}
					canManageCredit={canManageCredit}
					canManageUsers={canManageUsers}
					canMoveTheme={canMoveTheme}
					canOverride={canOverride}
					canReview={canReview}
					fundingByProject={fundingByProject}
					projects={projectsByWeek}
				/>
			) : null}

			{tab === "disputes" ? <UserDisputesPanel canReview={canReview} entries={disputeEntries} /> : null}

			{tab === "ledger" && canManageCredit ? (
				<Panel title="Adjust credit">
					<CreditGrantForm canGrant={identityStatus === "verified"} userId={id} />
				</Panel>
			) : null}

			{tab === "ledger" ? <UserLedgerPanel ledger={ledger} /> : null}

			{grantCards ? <UserGrantCards cards={grantCards} userId={id} /> : null}

			{tab === "orders" ? <UserOrdersPanel orders={orders} /> : null}
		</div>
	)
}
