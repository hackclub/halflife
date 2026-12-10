import Image from "next/image"
import { HOW_LABEL, STEP_ART_SIZES } from "@/components/site/process-geometry"
import { Aside, Plate, StackWeld, StepArt, WeekList } from "@/components/site/process-parts"
import type { ASIDES, Step } from "@/lib/site/content"

/** Below 1180px: the same plates in one flow column, welds as siblings between them. */
export function ProcessStacked({
	build,
	community,
	design,
	funding,
	printer,
	viral,
}: {
	build: Step
	community: (typeof ASIDES)[number]
	design: Step
	funding: Step
	printer: Step
	viral: (typeof ASIDES)[number]
}) {
	return (
		<div className="px-4 pt-8 pb-24 sm:px-8 sm:pt-20 min-[1180px]:hidden">
			{/* ── Stacked layout, below 1180px ───────────────────────────────── */}
			{/* `pt-8` on a phone, where the hero above is content-sized and ends on its scroll cue: the full 80 on top of the cue's own room read as the two sections having nothing to do with each other. */}
			<div className="mx-auto flex max-w-2xl flex-col">
				{/* The header, and the weld that leaves it – the same two objects the stage opens with, and for the same reason: this is where the drawing starts, so this is where the line starts.

					  `w-fit` is load-bearing. The plate is as wide as its own line rather than the column, so the weld below it is offset by a share of *the plate* – `StackWeld`'s `anchor` – and cannot wander off the edge of it as the copy or the type size changes. The plate keeps its left rank; the four below it are full-width, which is what makes this one read as their heading rather than as a fifth step.
					 */}
				<div className="flex w-fit flex-col">
					<h2
						className="rounded-xl bg-hl-lavender-pale px-5 py-3 font-site-display font-bold text-balance text-hl-ink sm:px-8 sm:py-4"
						style={{
							// Both ends of this clamp are measured, not chosen. The line is 7.71em wide in Urbanist bold – the comp's own 100 ran it to 84% of a 918 plate – so its size and the width it needs are the same number, and the plate is that plus its padding.
							//
							// The floor was 1.75rem, held down by Masterpiece, which set this line wide enough to push past a 320px viewport. That left the section's heading at 28px over 24px step titles – 1.17x, where the stage runs 2.50x, so the thing introducing the programme read as another item in it. At 2.25rem it is 1.50x and still one line from 360px up; at 320 it takes two, which a heading plate can carry and `text-balance` splits.
							//
							// The ceiling was 3.25rem, which capped this at 52px right up to 1179px – and then the stage took over at 68.3px, a 31% jump at a breakpoint that is supposed to be a change of layout, not of scale. 4.25rem is 68px, so the two layouts now hand the line over at the same size, and the widest plate it makes is 556px inside a 672px column.
							fontSize: "clamp(2.25rem, 9vw, 4.25rem)",
							letterSpacing: "-0.03em",
							lineHeight: 1.05,
						}}
					>
						{HOW_LABEL}
					</h2>
					<StackWeld anchor lean="right" />
				</div>

				<ol className="flex flex-col">
					<li>
						<Plate>
							{/* Centred here for the same reason as on the stage: the picture below runs the plate's full width and places its five pairings across all of it, so the title belongs over the middle of it rather than ranged against an edge the drawing does not have. Steps 2-4 keep their left rank – their pictures are single objects sitting inside the plate. */}
							<h3 className="text-center font-site-display text-2xl font-bold text-balance sm:text-3xl">
								{design.title}
							</h3>
							{design.art ? (
								<div className="relative mt-6 aspect-[1920/1080] w-full overflow-hidden">
									<Image
										alt=""
										className="object-cover"
										fill
										quality={90}
										sizes={STEP_ART_SIZES.stacked}
										src={design.art}
									/>
								</div>
							) : null}
							<WeekList />
						</Plate>
					</li>

					<StackWeld lean="left" />

					<li>
						<Plate>
							<h3 className="font-site-display text-2xl font-bold sm:text-3xl">{funding.title}</h3>
							<StepArt className="mt-6 aspect-[11876/3790] w-full" sizes={STEP_ART_SIZES.stacked} step={funding} />
							<p className="mt-4 font-semibold opacity-40">{funding.caption}</p>
						</Plate>
					</li>

					<StackWeld lean="right" />

					<li>
						<Plate>
							<h3 className="font-site-display text-2xl font-bold sm:text-3xl">{build.title}</h3>
							<StepArt className="mt-6 aspect-[9673/4315] w-full" sizes={STEP_ART_SIZES.stacked} step={build} />
						</Plate>
					</li>

					<StackWeld lean="left" />

					<li>
						<Plate>
							<h3 className="font-site-display text-2xl font-bold sm:text-3xl">{printer.title}</h3>
							<StepArt className="mt-6 aspect-[8439/2948] w-full" sizes={STEP_ART_SIZES.stacked} step={printer} />
						</Plate>
					</li>
				</ol>

				{/* The asides, after the line rather than inside it.

					  `viral` used to sit between steps 3 and 4, which left the third weld running from *it* into step 4 – the one place either layout said an aside was part of the programme. On the stage they orbit the line and no weld touches them; down here they follow it.
					 */}
				{/* `gap-8` against the plates' own `py-7`: two plates of the same colour separated by less than their own padding read as one object with a seam. 32 outside, 28 inside. The `pt-10` above the pair is the generous break that takes them off the line. */}
				<div className="flex flex-col gap-8 pt-10">
					<Aside aside={viral} stacked />
					<Aside aside={community} stacked />
				</div>
			</div>
		</div>
	)
}
