import "server-only"
import { z } from "zod"

export const SPORK_VERDICTS = ["real", "false_flag"] as const
export type SporkVerdict = (typeof SPORK_VERDICTS)[number]

/** What Robert's own Spork check left on projects sent to it before December 2026. */
export const robertSporkSchema = z.looseObject({
	matches: z
		.array(
			z.looseObject({
				containment: z.number().nullish(),
				repo: z.string().nullish(),
				url: z.string().nullish(),
			}),
		)
		.nullish(),
	mode: z.string().nullish(),
	reason: z.string().nullish(),
	status: z.string().nullish(),
})

export const sporkResultSchema = z.looseObject({
	errors: z.array(z.looseObject({ message: z.string().nullish(), mode: z.string().nullish() })).nullish(),
	mode: z.string().nullish(),
	results: z
		.array(
			z.looseObject({
				matches: z
					.array(
						z.looseObject({
							containment: z.number().nullish(),
							repo: z.string().nullish(),
							url: z.string().nullish(),
						}),
					)
					.nullish(),
				mode: z.string().nullish(),
				verdict: z.string().nullish(),
			}),
		)
		.nullish(),
})

export const sporkVerdictSchema = z.object({
	at: z.string(),
	by: z.string().nullable(),
	repos: z.array(z.string()),
	verdict: z.enum(SPORK_VERDICTS),
})
