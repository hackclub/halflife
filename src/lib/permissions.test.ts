import { expect, test } from "bun:test"
import { canReadDisputes, Role } from "@/lib/permissions"

test("dispute threads are for the people who judge or oversee them, not for shipping", () => {
	expect(canReadDisputes([Role.FULFILLER])).toBe(false)
	expect(canReadDisputes([])).toBe(false)
	for (const role of [Role.ADMIN, Role.AUDITOR, Role.REVIEWER]) expect(canReadDisputes([role])).toBe(true)
})
