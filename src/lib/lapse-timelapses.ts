import { z } from "zod"

/**
 * One timelapse as the picker sends it.
 *
 * Kept apart from the components so the journal draft schema can parse a stored draft's picked clips without a browser.
 */
export const LapseTimelapseSchema = z.object({
	attached: z.boolean(),
	createdAt: z.number(),
	durationSeconds: z.number(),
	hackatimeProject: z.string().nullable(),
	id: z.string(),
	processing: z.boolean(),
	thumbnailUrl: z.string().nullable(),
	title: z.string(),
	visibility: z.enum(["PUBLIC", "UNLISTED", "FAILED_PROCESSING"]),
})
export type LapseTimelapse = z.infer<typeof LapseTimelapseSchema>
