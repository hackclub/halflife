import { plate } from "@/lib/site/stage"

/**
 * The header plate – "how does it work?".
 *
 * It used to live in the hero, in a `.stage` of its own that inherited the default 1728 cap while this one caps at `STAGE_CAP`. Both are `cqw`, so one comp unit was a different number of pixels in each, and the band that drops out of the header had to cross between them: it reached 179 of its own units below the hero's block while its landing plate had moved to 112px below the top of this one. Under about 1333px of viewport the arithmetic happened to clear. Above it the band ran through "spend 5 weeks designing 5 projects", in the plates' own colour, over the top of it – one drawing in two grids.
 *
 * The header is a part of this drawing, so it is a plate in this stage now, on one grid at one cap with the four plates it introduces. Its `918` is the comp's own, which is also the proportion the comp drew: narrower than step 1's 975, where uncapped it had grown to 1.38x the plate it introduces.
 *
 * It also puts the section's own heading inside the section the skip link targets, which it was not before.
 */
const HEADER_LEAD = 96
const HEADER = plate(474, HEADER_LEAD, 918, 201)

/**
 * The header's weld – comp node 275:181, and the first of the page's four.
 *
 * Its run and its two overlaps are named here rather than inside `WELDS` because `SHIFT` is derived from them: the room the header needs above step 1 is the header's own height plus this band's run, less the ends it buries in each. Change the run and the programme moves to suit it.
 */
const LEAD_WELD = { drop: 15, mean: 70.6, rise: 6, run: 106 } as const

/**
 * How much step 1 grew when its heading came back, and therefore how far everything under it moved.
 *
 * `allweeks.png` had been given the whole plate, which left nowhere for the step's own title to sit: its ink reaches all four edges, and the only band of bare canvas in the file – the top-left corner, 239 x 223 comp units once the picture is drawn at 975 – is a third of what a 40-unit line needs. The choice was to shrink the picture into the leftover or to lengthen the plate, and shrinking loses more than it saves: the week marks are drawn small, so at the 743 units a title would leave them the "WEEK n" caps land at 8px.
 *
 * So the plate grew instead, which is what the steps below it already did when their pictures did not fit the comp's slots. Growing upward was not available: the header's weld lands 15 units inside the plate's top edge, so that edge is pinned. Everything below moves down by this instead – steps 2-4, both asides, and the five extras that sit beside them – and the three welds between them now follow the plates rather than being re-counted.
 */
const STEP_ONE_GROWTH = 105

/**
 * How far the programme moved down when the header joined it.
 *
 * Step 1 used to start at 164 with the header in someone else's grid. It now starts wherever the header's weld lands, so this is derived rather than counted – nothing below can fall out of step with the header's height. It comes to 218, and every plate, aside and extra below carries it, so every clearance measured in here is still the number it was.
 */
export const SHIFT = HEADER.y + HEADER.h - LEAD_WELD.rise + LEAD_WELD.run - LEAD_WELD.drop - (59 + STEP_ONE_GROWTH)

/**
 * The plates, and the only place their geometry is written.
 *
 * Every number is the comp's own, and the two offsets that have moved the programme are added here rather than folded into the literals: `STEP_ONE_GROWTH` for the 105 units step 1 grew to hold its heading, which its own height takes and the three below it take as a shift, and `SHIFT` for the room the header and its weld now need above all four. Both were counted into these numbers by hand before, which is why the record of them lived in prose.
 */
export const PLATES = {
	build: plate(57, 1406 + STEP_ONE_GROWTH + SHIFT, 958, 582),
	design: plate(57, 59 + STEP_ONE_GROWTH + SHIFT, 975, 547 + STEP_ONE_GROWTH),
	funding: plate(812, 836 + STEP_ONE_GROWTH + SHIFT, 823, 445),
	header: HEADER,
	printer: plate(731, 2143 + STEP_ONE_GROWTH + SHIFT, 943, 458),
} as const

/**
 * The welds, derived from the plates they join.
 *
 * These were four sets of absolute centreline midpoints, which is to say four hand-kept copies of where the plates are. A plate could move – step 1 has, twice, for its heading and for its artwork – and its bands would not, so the page's joints were only ever as correct as the last time someone re-added the offset to all of them. `weld` takes the plates instead: `at` is how far across that plate's own edge the end sits, and `rise`/`drop` are how deep it reaches inside. Every number is still the comp's, written as the offset it measures over the width it measures across.
 *
 * 275:181  header      ->  step 1 top-right 275:132  step 1 bottom-right  ->  step 2 top-left 275:133  step 2 bottom-left   ->  step 3 top-right 275:148  step 3 bottom-right  ->  step 4 top-left
 */
export const WELDS = [
	{
		entry: {
			at: 763.75 / PLATES.design.w,
			drop: LEAD_WELD.drop,
			plate: PLATES.design,
		},
		exit: {
			at: 383.5 / PLATES.header.w,
			plate: PLATES.header,
			rise: LEAD_WELD.rise,
		},
		id: "how-to-one",
		mean: LEAD_WELD.mean,
	},
	{
		entry: { at: 155.25 / PLATES.funding.w, drop: 12.5, plate: PLATES.funding },
		exit: { at: 778.25 / PLATES.design.w, plate: PLATES.design, rise: 16.5 },
		id: "one-to-two",
		mean: 92.2,
	},
	{
		entry: { at: 803 / PLATES.build.w, drop: 26.5, plate: PLATES.build },
		exit: { at: 148.5 / PLATES.funding.w, plate: PLATES.funding, rise: 28.5 },
		id: "two-to-three",
		mean: 102.2,
	},
	{
		entry: { at: 178.5 / PLATES.printer.w, drop: 22, plate: PLATES.printer },
		exit: { at: 693.25 / PLATES.build.w, plate: PLATES.build, rise: 6.5 },
		id: "three-to-four",
		mean: 120.3,
	},
] as const

/**
 * Which corner each plate's decal goes in – PARKED, not yet applied.
 *
 * The placements below are commented out at their sites. This is the analysis they were derived from, kept so it does not have to be redone: the corner clearances, the one plate with only a single legal corner, and the reason the decals have to print under the content rather than over it.
 *
 * The rule is that a decal sits on a plate and never on a joint, so the choice is made against the bands rather than by taste. Measuring each corner's distance to the nearest band, at the y where that band actually crosses the plate's edge, rules three of them out: step 2's top-left (72 comp units of clearance) and bottom-left (83), and step 4's top-left (66). A decal's ink runs 12% of its plate – 99 units on step 2, 113 on step 4 – so all three would land on the weld. Step 3's top-right is tight too, at 72, and moot: the set has no top-right decal to put there.
 *
 * That leaves step 2 with exactly one corner, bottom-right, and step 4 with two. Everything else is clear by 130 units or more, and the asides are clear on all four – no band comes within 200 units of either.
 *
 * Given those constraints the order is chosen so no two marks down the section repeat and no two land on the same corner:
 *
 * header plate   top-left        (in Hero, with the plate) step 1         bottom-left     the band leaves the opposite corner step 2         bottom-right    forced – both left corners are welds step 3         top-left 2 aside, viral   bottom-right 2 step 4         bottom-left     its top-left is under the last band aside, community  top-left
 *
 * Both layouts carry the same seven, so the stacked page is the same drawing and not a reduction of it. The flow layout's own welds are siblings rather than overlays, so nothing is ruled out down there – the assignment is the stage's, kept for consistency rather than recomputed.
 *
 * The other constraint, and the one that decided the treatment: these plates are full, so text overprints a decal wherever one is big enough to read. Measured against the darkest opaque pixel in the set, rgb(63,73,38), AA holds up to 0.55 opacity for ink on lavender-pale and only 0.30 for the asides' indigo on lavender – so 0.30 is what `corner-decal.tsx` prints at, and the decals sit under the content, not over it. Shrinking them instead does not work: the decal is a share of the plate's width while the flow layout's padding is a flat 20px, so anything visible crosses it anyway.
 */
/**
 * How wide a step's artwork is actually painted.
 *
 * These files run 8439 to 11876 across and the widest any is ever drawn is 503px, so an undeclared `sizes` would pull a candidate ten times the box. Stage: 736 comp units at the 1180 cap is 502.6px. Stacked: the plate runs the full `max-w-2xl` column, the same 608px the lead week pairing gets.
 */
export const HOW_LABEL = "how does it work?"

export const STEP_ART_SIZES = {
	stacked: "(min-width: 640px) 610px, 100vw",
	stage: "510px",
	/** Step 1's picture runs its plate's full 975 units, 666px at the 1180 cap. */
	weeks: "670px",
} as const

/**
 * The width the composition stops scaling at – and with it, the one number that decides this section's height.
 *
 * Everything in the stage is a comp pixel expressed in `cqw`, so every length in here is a share of the stage's own width. That includes the height: 2706 comp units is 156.60cqw, which means widening the window made the section taller, 1:1.57. From 1180 to 1728 that added 858px of scroll – a page getting longer as it gets more room, which is backwards.
 *
 * `.stage` caps at 1728, so the section was constant above that and variable below it; the whole problem lived in the one band between the breakpoint and the cap. Capping here at the breakpoint itself removes the band: the stage is 1180 wide at 1180 and 1180 wide at 3840, so the height is a flat 1848px at every width this layout is ever shown at – which it now actually is; see the stage element below for the `cqw` fallback that was defeating this cap.
 *
 * Nothing is smaller than it already was, which is the part worth being clear about: 1180 was always the narrowest this layout renders at, so the type now sits everywhere at the size a 1180 screen has always shown it – the week labels at 13.7px, the step titles at 27.3px. The composition simply stops growing rather than shrinking. The section's ground and its wave stay full-bleed; only the plates are held to a centred column.
 *
 * Raising this trades exactness for scale. Any value above 1180 re-opens a band between the two where the height moves again – 1280 gives 16px week labels and 151px of travel, 1400 gives 16.2px and 331px.
 */
export const STAGE_CAP = 1180

/**
 * The bottom edge of the lowest plate, so the stage is exactly its own content and nothing more. Read off `PLATES` rather than restated: it was a literal that had already been re-counted twice by hand as the artwork moved things.
 */
export const STAGE_H = PLATES.printer.y + PLATES.printer.h
