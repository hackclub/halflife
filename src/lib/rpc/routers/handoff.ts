import QRCode from "qrcode"
import { z } from "zod"
import { rateLimitedInMemory } from "@/lib/api"
import { requireAppBaseUrl } from "@/lib/app-url"
import { HttpError } from "@/lib/errors"
import { claimHandoff, createHandoff, getHandoffStatus, HANDOFF_TTL_MINUTES } from "@/lib/handoff"
import { sessionProcedure, writeProcedure } from "@/lib/rpc/server"
import { cuid } from "@/lib/schemas/common"

/**
 * The desktop half of the phone handoff: mint a code, poll for the phone's upload, claim the result.
 *
 * These three are the session-authenticated JSON calls that used to live at `POST /api/handoff` and `GET|POST /api/handoff/[id]`; the move is verbatim – same guards (mint and claim need an active session, poll only a signed-in one, so a suspended maker can still watch a handoff they already started), same rate limit, same ordering. The phone's token-authenticated calls stay REST on purpose: presign and confirm are public endpoints reached with the handoff token as the only credential, they sit outside the proxy's basic-auth gate, and presign's missing-route fallback to the multipart upload is HTTP-shaped. `POST /api/handoff/upload` (multipart) likewise stays.
 *
 * Dates leave as ISO strings, as they did over JSON: the client's `MintedHandoff` type has always read `expiresAt` as a string.
 */

const handoffId = z.object({ id: cuid }).strict()

export const handoffRouter = {
	/** Mark a handoff as picked up, so the desktop stops polling it. */
	claim: writeProcedure.input(handoffId).handler(async ({ context, input }) => {
		const claimed = await claimHandoff(input.id, context.gate.user.id)
		if (!claimed) throw new HttpError("NOT_FOUND", "No such handoff")
		return { claimed: true }
	}),

	/**
	 * Mint a phone-handoff code and render it as a QR.
	 *
	 * The QR is generated HERE, server-side, and returned as SVG. Sending the token to a third-party QR service would be handing an upload credential for this user's account to someone else's server. The plaintext token exists only in this response – it is stored as a hash and can never be read back.
	 */
	mint: writeProcedure.handler(async ({ context }) => {
		// Each call inserts an UploadHandoff row, so cap how many one account can mint in a window.
		if (rateLimitedInMemory(`handoff-mint:${context.gate.user.id}`))
			throw new HttpError("RATE_LIMITED", "Too many handoff codes at once. Wait a minute and try again")

		// The origin is resolved before the handoff is minted: minting one retires the user's other codes, and a deployment with no public URL has no use for a new one.
		const origin = requireAppBaseUrl()

		const handoff = await createHandoff(context.gate.user.id)
		const url = `${origin}/r/${handoff.token}`

		const qrSvg = await QRCode.toString(url, {
			errorCorrectionLevel: "M",
			margin: 1,
			type: "svg",
			width: 200,
		})

		return {
			expiresAt: handoff.expiresAt.toISOString(),
			id: handoff.id,
			qrSvg,
			ttlMinutes: HANDOFF_TTL_MINUTES,
			url,
		}
	}),

	/** Polled by the desktop while it waits for the phone. */
	poll: sessionProcedure.input(handoffId).handler(async ({ context, input }) => {
		const status = await getHandoffStatus(input.id, context.gate.user.id)
		if (!status) throw new HttpError("NOT_FOUND", "No such handoff")
		return status.state === "waiting" ? { ...status, expiresAt: status.expiresAt.toISOString() } : status
	}),
}
