import { redirect } from "next/navigation"

/** The disputes queue moved back into the admin panel. Links and bookmarks from the review console land there. */
export default function ReviewDisputesRedirect() {
	redirect("/admin/disputes")
}
