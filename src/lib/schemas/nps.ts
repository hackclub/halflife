import { z } from "zod"
import { boundedText } from "@/lib/schemas/common"

/** The fewest characters a text answer may have once trimmed. A one-word answer tells us little the score does not, so a text that is filled in has to reach this; a blank one is simply not given. */
export const NPS_TEXT_MIN_LENGTH = 10

const npsText = boundedText(2000)
	.refine(
		text => text === "" || text.length >= NPS_TEXT_MIN_LENGTH,
		`Write at least ${NPS_TEXT_MIN_LENGTH} characters, or leave it blank`,
	)
	.optional()
	.nullable()

/**
 * The dashboard NPS score, asked first and blocking. The three text answers ride along optionally and are also asked again later, optionally, from the follow-up.
 */
export const npsSubmitSchema = z
	.object({
		howDoingWell: npsText,
		howHear: npsText,
		howImprove: npsText,
		howLikelyRecommend: z.number().int().min(0).max(10),
	})
	.strict()

/**
 * The optional follow-up texts, asked after the score. The form sends at least one text, though this schema still accepts an empty body; the score may be revised alongside them.
 */
export const npsTextsSubmitSchema = z
	.object({
		howDoingWell: npsText,
		howHear: npsText,
		howImprove: npsText,
		howLikelyRecommend: z.number().int().min(0).max(10).optional(),
	})
	.strict()

export type NpsTextsSubmit = z.output<typeof npsTextsSubmitSchema>
