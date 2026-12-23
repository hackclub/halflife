import { describe, expect, test } from "bun:test"
import contract from "@/app/generated/prisma8/contract.json" with { type: "json" }
import { parseShopCsv } from "@/lib/shop-csv"
import { shopItemRowFromCsv } from "@/lib/shop-csv-row"

function row(): ReturnType<typeof shopItemRowFromCsv> {
	const [item] = parseShopCsv("slug,name,description,price,cost\nkit,<b>Kit</b>,Desc,40,18.5\n").items
	if (!item) throw new Error("the line did not parse")
	return shopItemRowFromCsv(item)
}

describe("shopItemRowFromCsv", () => {
	test("names only columns the shop item table has", () => {
		const columns = Object.keys(contract.domain.namespaces.public.models.ShopItem.fields)
		expect(Object.keys(row()).filter(key => !columns.includes(key))).toEqual([])
	})

	test("keeps the line's values and strips markup", () => {
		expect(row()).toMatchObject({ costUsd: 18.5, id: "kit", imageUrl: null, name: "Kit", priceCredits: 40 })
	})
})
