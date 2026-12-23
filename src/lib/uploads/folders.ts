/** The bucket folders this app uploads into. Kept out of `r2` so pure key helpers can be tested without the server-only module. */
export const UPLOAD_FOLDERS = ["sessions", "covers", "timelapses", "posts", "shop"] as const
export type UploadFolder = (typeof UPLOAD_FOLDERS)[number]

/** Whether a string names one of the folders this app uploads into. */
export function isUploadFolder(value: string): value is UploadFolder {
	return (UPLOAD_FOLDERS as readonly string[]).includes(value)
}

/** Where a direct upload lands until `/confirm` has checked it. Not an upload folder: nothing under it may be named by a row, and the sweep empties it. */
export const PENDING_PREFIX = "pending/"

/** Where the bytes for a key wait to be checked. */
export const pendingKey = (key: string): string => `${PENDING_PREFIX}${key}`
