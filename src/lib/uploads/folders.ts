/** The bucket folders this app uploads into. Kept out of `r2` so pure key helpers can be tested without the server-only module. */
export const UPLOAD_FOLDERS = ["sessions", "covers", "timelapses", "posts", "shop"] as const
export type UploadFolder = (typeof UPLOAD_FOLDERS)[number]

/** Whether a string names one of the folders this app uploads into. */
export function isUploadFolder(value: string): value is UploadFolder {
	return (UPLOAD_FOLDERS as readonly string[]).includes(value)
}
