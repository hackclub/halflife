import { DESIGN_WEEKS } from "@/lib/config/program"
import type { StoreSnapshot } from "@/lib/queries/store"

/**
 * Who a draft kept in this browser belongs to.
 *
 * A browser can be shared and a week's project can be wiped and made again, so a draft is stored under its maker and its project as well as its checkpoint. A checkpoint id alone (`w6-submit`) is the same for everyone.
 */
type DraftOwner = Pick<StoreSnapshot, "projectIdByWeek"> & { viewer: Pick<StoreSnapshot["viewer"], "id"> }

const WARMUP_CHECKPOINT = /^wu-([A-Za-z0-9_]+)-/

function projectIdFor(owner: DraftOwner, checkpointId: string): string | undefined {
	const warmup = WARMUP_CHECKPOINT.exec(checkpointId)?.[1]
	if (warmup) return warmup
	const week = Number(/^w(\d+)-/.exec(checkpointId)?.[1])
	return owner.projectIdByWeek[week > DESIGN_WEEKS ? week - DESIGN_WEEKS : week]
}

/** The address a checkpoint's drafts are stored under. The colons keep it apart from the old addresses, which were a bare checkpoint id. */
export const draftIdFor = (owner: DraftOwner, checkpointId: string): string =>
	`${owner.viewer.id}:${projectIdFor(owner, checkpointId) ?? "none"}:${checkpointId}`

const OLD_KEY =
	/^(halflife\.(?:journal-draft|journal-autosave|reel-draft|submit-autosave)\.)((?:w\d+|wu-[A-Za-z0-9_]+)-[\w-]+)$/

/** Every account named by an uploaded file in a draft: each upload is stored under its owner's id. */
const uploadersIn = (draft: string): string[] => [
	...new Set([...draft.matchAll(/\b(?:sessions|posts|covers)\/([A-Za-z0-9_-]+)\//g)].flatMap(match => match[1] ?? [])),
]

/**
 * Settle the drafts saved before they were stored by maker, which say nothing about whose they are.
 *
 * One that proves itself this maker's, by an upload of theirs or by naming their own warm-up, moves to its new address. One that proves itself someone else's is left for them. The rest could be anybody's, so they are cleared rather than shown to the wrong person.
 */
export function settleOldDrafts(
	storage: Pick<Storage, "getItem" | "key" | "length" | "removeItem" | "setItem">,
	owner: DraftOwner & Pick<StoreSnapshot, "warmups">,
): void {
	const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i))
	for (const key of keys) {
		const [, prefix, checkpointId] = (key && OLD_KEY.exec(key)) || []
		if (!key || !prefix || !checkpointId) continue
		const draft = storage.getItem(key)
		if (draft === null) continue

		const uploaders = uploadersIn(draft)
		const warmup = WARMUP_CHECKPOINT.exec(checkpointId)?.[1]
		const ownUpload = uploaders.length === 1 && uploaders[0] === owner.viewer.id
		const ownWarmup = warmup !== undefined && owner.warmups[warmup] !== undefined
		if (ownUpload || (ownWarmup && uploaders.length === 0)) {
			const address = prefix + draftIdFor(owner, checkpointId)
			if (storage.getItem(address) === null) storage.setItem(address, draft)
			storage.removeItem(key)
			continue
		}
		const othersUpload = uploaders.length === 1 && !ownUpload
		if (!othersUpload && (warmup === undefined || ownWarmup)) storage.removeItem(key)
	}
}
