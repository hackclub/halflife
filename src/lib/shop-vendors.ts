import { slugify } from "@/lib/text"

/** The stable key a vendor is looked up by. It is fixed when the vendor is created, so renaming a vendor never breaks a link to it. */
export function vendorSlug(name: string): string {
	return slugify(name, "vendor")
}

/** Whether a vendor's archive timestamp is set. Read by truthiness, because an unset column may come back as undefined as well as null. */
export const isVendorArchived: (archivedAt: string | null | undefined) => boolean = Boolean
