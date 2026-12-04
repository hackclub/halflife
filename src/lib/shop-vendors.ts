/** The stable key a vendor is looked up by: its name, lowercased, with runs of anything else as a hyphen. It is fixed when the vendor is created, so renaming a vendor never breaks a link to it. */
export function vendorSlug(name: string): string {
	const slug = name
		.normalize("NFKD")
		.replaceAll(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-+|-+$/g, "")
	return slug || "vendor"
}

/** Whether a vendor's archive timestamp is set. Read by truthiness, because an unset column may come back as undefined as well as null. */
export const isVendorArchived: (archivedAt: string | null | undefined) => boolean = Boolean
