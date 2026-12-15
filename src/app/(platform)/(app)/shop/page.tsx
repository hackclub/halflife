import type { Metadata } from "next"
import { PageSign } from "@/components/platform/PageSign"
import { Panel } from "@/components/platform/ui"
import { PRINTER_GRANT_NOTICE, printerComesAsGrant } from "@/lib/config/printers"
import { ledgerKindLabel } from "@/lib/ledger-filters"
import { requireSessionPage } from "@/lib/page-guards"
import { fmtDate } from "@/lib/projects"
import { listOwnCoinHistory } from "@/lib/queries/coin-history"
import { getShopItemsFor } from "@/lib/shop"
import { ShopGrid } from "./ShopGrid"

export const metadata: Metadata = {
	description:
		"Spend the coins you earned (5 per approved hour, once the funding for your tier has been achieved) on grants, tools, parts and swag.",
	title: "Shop",
}

export const dynamic = "force-dynamic"

export default async function ShopPage() {
	const { user } = await requireSessionPage()
	const { items, regions, regionId, country } = await getShopItemsFor(user.id)
	const history = await listOwnCoinHistory(user.id)

	return (
		<div className="mx-auto w-full max-w-260 px-4 pt-2 sm:px-8">
			<PageSign
				color="var(--color-orange)"
				label="SHOP"
				sub={
					<>
						Don&rsquo;t see what you&rsquo;re looking for? Suggest it on the{" "}
						<a
							className="font-semibold text-navy underline decoration-dashed underline-offset-4 hover:text-coral-deep"
							href="https://hackclub.enterprise.slack.com/docs/T0266FRGM/F0C4MAYPK4H"
							rel="noopener noreferrer"
							target="_blank"
						>
							shop items canvas on Slack
						</a>
						.
					</>
				}
			/>
			{/* Where a printer is paid out as a grant rather than shipped, said here because the shop is where a maker comes to spend coins and asks what happened to the machine. Rendered on the server so it costs the page no client work, and keyed off the same country the notice names. */}
			{printerComesAsGrant(country) ? (
				<div className="mb-5 rounded-2xl border-2 border-dashed border-gold-deep/40 bg-gold-pale/50 px-4 py-3">
					<p className="label mb-1 text-gold-ink">Printers in {country}</p>
					<p className="text-[0.88rem] leading-relaxed text-navy-soft">{PRINTER_GRANT_NOTICE}</p>
				</div>
			) : null}
			<ShopGrid items={items} regionId={regionId} regions={regions} />

			{/* The movements behind the balance, newest first: a mint at approval, a purchase, returned-card coins landing later – each explained where the balance is spent, instead of the balance changing unexplained. */}
			{history.length > 0 && (
				<section className="mt-12">
					<h2 className="label mb-3 text-navy-faint">Coin history</h2>
					<Panel className="overflow-x-auto bg-paper px-5 py-4 sm:px-6" radius={20} tone="line">
						<table className="w-full border-collapse text-left">
							<thead>
								<tr>
									<th className="pb-1.5 pr-3 text-[0.78rem] font-bold text-navy-soft" scope="col">
										Movement
									</th>
									<th className="pb-1.5 pr-3 text-[0.78rem] font-bold text-navy-soft" scope="col">
										Project
									</th>
									<th className="pb-1.5 pr-3 text-right text-[0.78rem] font-bold text-navy-soft" scope="col">
										Coins
									</th>
									<th className="pb-1.5 text-right text-[0.78rem] font-bold text-navy-soft" scope="col">
										Date
									</th>
								</tr>
							</thead>
							<tbody>
								{history.map(row => (
									<tr className="border-t border-dashed border-line" key={row.id}>
										<th className="py-2 pr-3 align-top text-[0.88rem] font-bold text-navy" scope="row">
											{ledgerKindLabel(row.kind)}
										</th>
										<td className="py-2 pr-3 align-top text-[0.88rem] leading-snug text-navy-soft">
											{row.projectTitle ?? row.note ?? "—"}
										</td>
										<td
											className={`py-2 pr-3 text-right align-top font-bold tabular-nums ${row.amount >= 0 ? "text-teal-ink" : "text-navy"}`}
										>
											{row.amount > 0 ? `+${row.amount}` : row.amount}
										</td>
										<td className="py-2 text-right align-top whitespace-nowrap tabular-nums text-navy-soft">
											{fmtDate(row.createdAt.getTime())}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</Panel>
				</section>
			)}
		</div>
	)
}
