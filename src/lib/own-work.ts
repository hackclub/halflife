import { HttpError } from "@/lib/errors"

/**
 * Refuse staff acting on their own order, card, award or project. Holding the permission is not enough: whoever owns the thing gains from the decision, so another member of staff has to make it.
 */
export function assertNotOwn(ownerId: string, actorId: string | null, message: string): void {
	if (ownerId === actorId) throw new HttpError("FORBIDDEN", message)
}
