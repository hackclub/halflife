import { type NextRequest, NextResponse } from "next/server"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { fartAvailable, fartJson, isCheckable } from "@/lib/review-platform/fart"
import { filesError, snapshotFile, submissionRepo } from "@/lib/review-platform/files-route"

export const dynamic = "force-dynamic"

interface Params {
	params: Promise<{ id: string }>
}

/** Run KiCad's DRC and ERC on a design, or say how far along that is. FART queues the check on its KiCad worker and keeps the report, so each of the viewer's polls is passed straight through. */
export const POST = withWritePermission(
	Permission.REVIEW_SUBMISSIONS,
	async (req: NextRequest, { params, gate }: Params & AuthedContext) => {
		if (!fartAvailable()) return filesError("Checking KiCad designs on the server isn't set up here.", 503)
		const found = await submissionRepo((await params).id, gate.user)
		if (found instanceof NextResponse) return found
		const file = await snapshotFile(found.files, req.nextUrl.searchParams, {
			accepts: isCheckable,
			refusal: "That file isn't a KiCad design.",
			verb: "check",
		})
		if (file instanceof NextResponse) return file
		const answer = await fartJson(file.repo, "check", { path: file.path, sha: file.sha }, "POST")
		if (!answer) return filesError("The KiCad check server isn't answering. Try again in a few minutes.", 503)
		return NextResponse.json(answer.body, { status: answer.status })
	},
)
