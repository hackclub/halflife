import "server-only"
import { z } from "zod"

export const SPORK_VERDICTS = ["real", "false_flag"] as const
export type SporkVerdict = (typeof SPORK_VERDICTS)[number]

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

export const robertProjectSchema = z.looseObject({
	conflicts: z.array(z.string()).nullish(),
	creditedSeconds: z.number().nullish(),
	id: z.string(),
	outcome: z
		.looseObject({ at: z.string().nullish(), reason: z.string().nullish(), status: z.string().nullish() })
		.nullish(),
	review: z
		.looseObject({
			at: z.string().nullish(),
			fields: z.record(z.string(), z.unknown()).nullish(),
			note: z.string().nullish(),
			reviewer: z.looseObject({ name: z.string().nullish() }).nullish(),
		})
		.nullish(),
	spork: robertSporkSchema.nullish(),
	state: z.string().nullish(),
	trustScore: z.number().nullish(),
})

export type RobertProject = z.infer<typeof robertProjectSchema>

const robertOutcomeSchema = z.looseObject({
	reason: z.string().nullish(),
	reviewedAt: z.string().nullish(),
	reviewFields: z.record(z.string(), z.unknown()).nullish(),
	status: z.string().nullish(),
	trustScore: z.number().nullish(),
})

export const webhookSchema = z.looseObject({
	event: z.string(),
	outcome: robertOutcomeSchema.nullish(),
	projectId: z.string().nullish(),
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
