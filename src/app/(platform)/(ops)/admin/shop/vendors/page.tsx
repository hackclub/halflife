import type { Metadata, Route } from "next"
import Link from "next/link"
import { ShopVendorsPanel } from "@/app/components/forms/ShopVendorsPanel"
import { PageHeader } from "@/app/components/ui"
import { requirePermissionPage } from "@/lib/page-guards"
import { Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { listShopVendors } from "@/lib/shop-vendor-admin"
import { isVendorArchived } from "@/lib/shop-vendors"

export const metadata: Metadata = {
	title: "Shop vendors",
}

export const dynamic = "force-dynamic"

const TABS = [
	{ archived: false, href: "/admin/shop/vendors", label: "Active" },
	{ archived: true, href: "/admin/shop/vendors?tab=archived", label: "Archived" },
] as const

/** The vendors prizes are bought from, kept as a list like grant card merchants. Archived ones keep their history but can't be picked for a new purchase. */
export default async function AdminShopVendorsPage({
	searchParams,
}: {
	searchParams: Promise<{ tab?: string | string[] }>
}) {
	await requirePermissionPage(Permission.MANAGE_SHOP)
	const { tab } = await searchParams
	const archived = tab === "archived"
	const [vendors, purchases] = await Promise.all([
		listShopVendors(),
		db.orm.public.ShopOrderPurchase.select("vendorId").all(),
	])
	const counts = new Map<string, number>()
	for (const purchase of purchases) counts.set(purchase.vendorId, (counts.get(purchase.vendorId) ?? 0) + 1)

	return (
		<div className="hl-stack">
			<p>
				<Link href="/admin/shop">← Shop items</Link>
			</p>
			<PageHeader compact title="Shop vendors" />
			<div className="hl-chips">
				{TABS.map(item => (
					<Link
						aria-current={item.archived === archived || undefined}
						className="hl-chip"
						href={item.href as Route}
						key={item.label}
					>
						{item.label}
					</Link>
				))}
			</div>
			<ShopVendorsPanel
				archived={archived}
				vendors={vendors
					.filter(vendor => isVendorArchived(vendor.archivedAt) === archived)
					.map(vendor => ({
						archived: isVendorArchived(vendor.archivedAt),
						id: vendor.id,
						name: vendor.name,
						purchaseCount: counts.get(vendor.id) ?? 0,
						sourceNote: vendor.sourceNote,
					}))}
			/>
		</div>
	)
}
