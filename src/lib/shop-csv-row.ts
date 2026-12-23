import { dollars } from "@/lib/money"
import { sanitize } from "@/lib/sanitize"
import type { ShopCsvItem } from "@/lib/shop-csv"

/**
 * The `shop_item` row one imported line inserts.
 *
 * The item schema carries `grantCardMerchants`, which is a relation and not a column, so it is left out: an insert that names it is refused. The CSV has no column for it.
 */
export function shopItemRowFromCsv({ grantCardMerchants: _links, ...item }: ShopCsvItem) {
	return {
		...item,
		costUsd: dollars(item.costUsd ?? null),
		description: sanitize(item.description),
		imageUrl: item.imageUrl ?? null,
		name: sanitize(item.name),
	}
}
