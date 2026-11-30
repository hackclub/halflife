import { ok, parseBody } from "@/lib/api"
import { AuditAction, logAudit } from "@/lib/audit"
import { HttpError } from "@/lib/errors"
import { createPost } from "@/lib/feed"
import { withWriteSession } from "@/lib/guards"
import { hasPermission, Permission } from "@/lib/permissions"
import { assertNoOwedReel } from "@/lib/reel-gate"
import { createPostSchema } from "@/lib/schemas/feed"

export const dynamic = "force-dynamic"

export const POST = withWriteSession(async (req: Request, { gate }) => {
	// A refusal is recorded before it is returned. `withRoute` turns an HttpError into a response and keeps it to itself, so before this a maker blocked by an owed reel, or by an upload-ownership check, left no row anywhere: the client was told why and the server forgot. This is the only place the number of people stuck this way can be seen.
	const parsed = await parseBody(req, createPostSchema)
	if (parsed.error) {
		await logPostRefusal(gate.user.id, gate.user.email, null, parsed.error)
		return parsed.error
	}

	try {
		// A checkpoint reel is checkpoint work, so a deleted reel that is still owed holds it – unless this is that reel coming back. Freeform posts are not a checkpoint and are never held.
		if (parsed.data.checkpointKey) await assertNoOwedReel(gate.user.id, parsed.data.checkpointKey)

		const post = await createPost({
			byteSize: parsed.data.byteSize ?? null,
			canManageFeed: hasPermission(gate.roles, Permission.MANAGE_FEED),
			caption: parsed.data.caption,
			checkpointKey: parsed.data.checkpointKey ?? null,
			contentType: parsed.data.contentType ?? null,
			durationSeconds: parsed.data.durationSeconds ?? null,
			height: parsed.data.height ?? null,
			kind: parsed.data.kind,
			objectKey: parsed.data.objectKey,
			themeProjectId: parsed.data.themeProjectId ?? null,
			thumbnailKey: parsed.data.thumbnailKey ?? null,
			userId: gate.user.id,
			width: parsed.data.width ?? null,
		})

		await logAudit({
			action: AuditAction.USER_CREATE_POST,
			actorEmail: gate.user.email,
			actorId: gate.user.id,
			metadata: { kind: post.kind, themeProjectId: post.project?.id ?? null },
			targetId: post.id,
			targetType: "Post",
		})

		return ok({ post }, { status: 201 })
	} catch (err) {
		await logPostRefusal(gate.user.id, gate.user.email, parsed.data.checkpointKey ?? null, err)
		throw err
	}
})

/**
 * Record a refused post.
 *
 * Deliberately not carrying the caption: the reason is the diagnostic, and a maker's own words are not needed to find it. The checkpoint key comes from the body already parsed by `parseBody`, because that read is one-way: a second `clone().json()` on the disturbed request would always throw, so the key would never be recorded.
 */
async function logPostRefusal(
	userId: string,
	actorEmail: string,
	checkpointKey: string | null,
	err: unknown,
): Promise<void> {
	const code = err instanceof HttpError ? err.code : "INTERNAL"
	await logAudit({
		action: AuditAction.USER_CREATE_POST_FAILED,
		actorEmail,
		actorId: userId,
		metadata: {
			code,
			reason: err instanceof Error ? err.message : String(err),
			...(checkpointKey ? { checkpointKey } : {}),
		},
		targetId: userId,
		targetType: "User",
	})
}
