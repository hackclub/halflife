import { formatDollars } from "@/components/review/format"
import { SafeLink } from "@/components/review/ui"
import type { BomLine } from "@/lib/bom-schema"

/**
 * The design's parts list, in Fabricate's review BOM table. Frozen while the phase is in review, so it is what the grant is priced from.
 *
 * Fabricate's cart-screenshot matching column is gone with the AI cart check that filled it. As in Fabricate, the link column only shows when a part has one, and the total sits under the table.
 */
export function BomSnapshot({ lines, taxShippingUsd }: { lines: BomLine[]; taxShippingUsd: number }) {
	const parts = lines.reduce((sum, line) => sum + line.quantity * line.unitCostUsd, 0)
	const showLink = lines.some(line => line.link || line.vendor)
	return (
		<div className="field__hint">
			<div className="table-wrap">
				<table className="table bom-table bom-table--review">
					<thead>
						<tr>
							<th>Part</th>
							<th className="num">Qty</th>
							<th className="num">Cost</th>
							{showLink ? <th>Link</th> : null}
						</tr>
					</thead>
					<tbody>
						{lines.map(line => (
							<tr key={line.id}>
								<td>
									{line.name}
									{line.purpose ? <span className="field__hint"> · {line.purpose}</span> : null}
								</td>
								<td className="num">{line.quantity}</td>
								<td className="num">{formatDollars(line.quantity * line.unitCostUsd)}</td>
								{showLink ? (
									<td className="bom-table__link">
										{line.link ? (
											<SafeLink href={line.link}>{line.vendor ?? undefined}</SafeLink>
										) : (
											(line.vendor ?? "—")
										)}
									</td>
								) : null}
							</tr>
						))}
					</tbody>
					<tfoot>
						{taxShippingUsd > 0 ? (
							<tr className="bom-table__total">
								<th>Tax and shipping</th>
								<td />
								<td className="num">{formatDollars(taxShippingUsd)}</td>
								{showLink ? <td /> : null}
							</tr>
						) : null}
						<tr className="bom-table__total">
							<th>BOM total</th>
							<td />
							<td className="num">{formatDollars(parts + taxShippingUsd)}</td>
							{showLink ? <td /> : null}
						</tr>
					</tfoot>
				</table>
			</div>
		</div>
	)
}
