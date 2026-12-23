import { type NextRequest, NextResponse } from "next/server"
import { type AuthedContext, withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"
import { submissionRepo } from "@/lib/review-platform/files-route"

export const dynamic = "force-dynamic"

interface Params {
	params: Promise<{ id: string }>
}

/** When each file and folder directly inside `dir` was last committed to, by name. Empty when FART can't say, and the viewer then leaves the column out. */
export const GET = withPermission(
	Permission.REVIEW_SUBMISSIONS,
	async (req: NextRequest, { params, gate }: Params & AuthedContext) => {
		const found = await submissionRepo((await params).id, gate.user)
		if (found instanceof NextResponse) return found
		return NextResponse.json({
			dates: (await found.files.commitDates(req.nextUrl.searchParams.get("dir") ?? "")) ?? {},
		})
	},
)
