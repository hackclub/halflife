import type { LapseTimelapse } from "@/lib/lapse-timelapses"
import { round2 } from "@/lib/money"
import type { JournalDraft } from "./checkpoint-shared"

/** Hours the picked timelapses cover. */
export const clipHours = (picked: readonly Pick<LapseTimelapse, "durationSeconds">[]): number =>
	round2(picked.reduce((sum, t) => sum + t.durationSeconds, 0) / 3600)

/**
 * What the hours box should hold for a saved entry: the part of its total its timelapses do not cover. An entry whose timelapses cover more than its total reads zero.
 */
export const hoursBesideClips = (minutes: number, picked: readonly Pick<LapseTimelapse, "durationSeconds">[]): string =>
	String(Math.max(0, round2(round2(minutes / 60) - clipHours(picked))))

/**
 * Whether a restored draft's clips are the entry's working set, so the saved clips must not be put back over them.
 *
 * An empty set can be the maker's own choice. A draft without `clipsSettled` was saved before that was recorded, so only one that holds clips can be trusted to mean them.
 */
export function draftClipsSettled(draft: JournalDraft | null): boolean {
	if (!draft) return false
	return (
		draft.clipsSettled ?? (draft.picked.length > 0 || Boolean(draft.pinned?.length) || Boolean(draft.legacy?.length))
	)
}

/** The day a restored draft goes back to: the one the maker picked, unless an entry can no longer be dated to it. */
export function draftDay(
	draft: Pick<JournalDraft, "workedOn"> | null,
	ownDay: string,
	window: { earliest: string; today: string },
): string {
	const picked = draft?.workedOn
	if (picked === undefined || picked < window.earliest || picked > window.today) return ownDay
	return picked
}
