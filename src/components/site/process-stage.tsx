import Image from "next/image"
import { HOW_LABEL, PLATES, SHIFT, STAGE_CAP, STAGE_H, STEP_ART_SIZES, WELDS } from "@/components/site/process-geometry"
import { Aside, StepArt, WeekList } from "@/components/site/process-parts"
import type { ASIDES, Step } from "@/lib/site/content"
import { at, box, COMP_WIDTH, plateBox, u, weld } from "@/lib/site/stage"
import gatoandspirit from "../../../public/art/extras/gatoandspirit.png"
import gatohead from "../../../public/art/extras/gatohead.png"
import gatointube from "../../../public/art/extras/gatointube.png"
import gatoycaja from "../../../public/art/extras/gatoycaja.png"
import hammer from "../../../public/art/extras/hammer.png"
import spiritguy from "../../../public/art/extras/spiritguy.png"

/**
 * Loose artwork in the air around the programme.
 *
 * Every box here is placed against the comp grid the plates are on, in the gaps they leave: right of step 1, left of step 2, either side of the belt of asides, and left of step 4. The hammer is the one with a brief – it sits 105 to the right of "then spend 5 weeks building your projects!", overlapping its lower half by 156, so it reads as belonging to that step rather than floating between two.
 *
 * Nothing here is eyeballed. Each box clears every plate, aside and weld by at least 38 comp units, which is why the sizes are not round numbers: width is chosen for the pocket and height is the artwork's own ratio, so a picture is never squeezed to fit a gap.
 *
 * The files were trimmed to their ink first. They arrived as 3000-squares filling 33-74% of their canvas, and an untrimmed square would have reserved a box of transparent air that collided with things the picture never reached.
 *
 * Stage only. Below 1180 the layout is a single column of plates with no gaps to put anything in, and scattering art down its margins would be decoration competing with the one thing a phone has room for.
 *
 * Their y is the comp's own; `SHIFT` is added where they are drawn, with everything else that sits below the header.
 *
 * The five below step 1 carry `STEP_ONE_GROWTH` on their y, which is what keeps those clearances the numbers they were: the hammer still sits 105 to the right of step 3 and overlaps its lower half by 156, and the tightest of the six is still gatohead's 38 under step 3. Only gatoandspirit stays put – it is beside step 1 rather than below it, clear of the taller plate by 258 across, and the plate grew downward.
 */
const EXTRAS = [
	{ h: 255, src: gatoandspirit, w: 300, x: 1290, y: 300 },
	{ h: 293 / 2, src: spiritguy, w: 190 / 2, x: 120, y: 955 },
	{ h: 272, src: gatointube, w: 230, x: 400, y: 1155 },
	{ h: 172, src: gatoycaja, w: 170, x: 1180, y: 1425 },
	{ h: 271, src: hammer, w: 310, x: 1120, y: 1937 },
	{ h: 198, src: gatohead, w: 230, x: 180, y: 2131 },
] as const

/** The widest of them is 310 comp units, 212px at the 1180 cap. */
const EXTRA_SIZES = "220px"

/** The 1180-and-up stage: every plate absolutely placed on the comp grid, welds drawn over the joints. */
export function ProcessStage({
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
		<div
			className="stage hidden min-[1180px]:block"
			style={{
				aspectRatio: `${COMP_WIDTH} / ${STAGE_H}`,
				maxWidth: STAGE_CAP,
			}}
		>
			{/* ── Comp reproduction, 1180px and up ───────────────────────────── */}
			{/* Every child here is absolutely positioned, so the stage has no intrinsic height and has to be told one – as a ratio of its own width, never as a `cqw` length.

			  `height: u(2474)` looked equivalent and was not. A container query unit resolves against the nearest *ancestor* container, and an element is never its own: `.stage` is the container here, so its own `cqw` height found no eligible ancestor and fell back to the viewport, the spec's last resort. The children, being descendants, did resolve against `.stage` and stopped at its 1180 cap. So the content ended at a flat 1689px while the box claimed 143.17vw, and every pixel past the cap became dead air under step 4 – 372 at 1440, 1060 at 1920, 1976 at 2560, growing without limit. (Those are the numbers as they stood; `STAGE_H` has moved twice since, with the artwork.)

			  `aspect-ratio` is self-referential by definition and needs no container, which is why this is written as a ratio and not a length. Height is now `STAGE_H`/1728 of the used width at every size, so it is the flat pixel count the cap was introduced to deliver.

			  The trailing air below it is the section's `pb-[10vh]`. Viewport height, not the comp grid: this gap is the beat between two sections and what makes it feel long or short is how much screen is left to look at, not how wide the window is.
			 */}
			{/* The section's own heading, and the plate the first weld leaves. First in the stage because it reads first; nothing else is drawn in the 297 units it occupies, so it has no paint order to lose.

				  `grid place-items-center` rather than the comp's own offset: the line is a label for the plate, so it is centred by the box and stays centred if the copy changes.
				 */}
			<h2 className="absolute grid place-items-center rounded-xl bg-hl-lavender-pale" style={plateBox(PLATES.header)}>
				<span
					className="whitespace-nowrap font-site-display font-bold text-hl-ink"
					style={{
						// The comp's own 100, which is now 68px at every width this layout runs at – the same trade `STAGE_CAP` already makes for the four step titles below, and the size a 1180 screen has always shown this line at.
						fontSize: u(100),
						letterSpacing: "-0.03em",
						lineHeight: 1,
					}}
				>
					{HOW_LABEL}
				</span>
				{/* Parked: corner decals, to be placed later. <CornerDecal decal="topLeft" /> */}
			</h2>

			{/* Decorative, and drawn before the plates so that if a plate is ever resized past one of them the plate wins the overlap. */}
			{EXTRAS.map(extra => (
				<div
					aria-hidden
					className="absolute"
					key={extra.src.src}
					style={box(extra.x, extra.y + SHIFT, extra.w, extra.h)}
				>
					<Image alt="" className="object-contain" fill quality={90} sizes={EXTRA_SIZES} src={extra.src} />
				</div>
			))}

			{/* Step 1 – design weeks: a title over one piece of artwork.

				  `allweeks.png` is 1920x1080 and gets 975x548 here, 1.7778 against 1.7792 – a 0.08% match, which is why it is still `cover`. The five hand-placed pairings, their five screened backdrops and the comp's own week marks are all inside it.

				  The picture had the whole plate for a while and the title was sr-only, and that is the one thing that made this step read as a different object from the three below it: they say what you do and then show it, and this one only showed. The plate is `STEP_ONE_GROWTH` taller so the title can sit where theirs do – top of the plate, 40 units, on the plate's own ground – and the picture keeps every unit of width it had.

				  The title is centred where the other three are ranged left, and that is the picture's doing rather than a whim: the five pairings are hand-placed across the full 975 with no left edge to range against, so a left-ranged line would hang off a composition that has no margin. The box is still the family's 68 gutter, taken on both sides – 68 + 839/2 lands on 487.5, the plate's own centre – so the line is centred by the box rather than by an offset that has to be re-derived if the copy changes. 38 from the top is step 2's.

				  The picture starts at 92 instead of the family's ~109 because it brings 30 units of its own transparent margin with it, so first ink lands 40 below the title either way.

				  The five weeks stay in the document under it. A picture that replaces text has to hand that text back or the page has quietly lost it, and `WeekList` carries the subjects and their numbers.
				 */}
			<div
				className="absolute overflow-hidden rounded-xl bg-hl-lavender-pale text-hl-ink"
				style={plateBox(PLATES.design)}
			>
				<h3
					className="absolute text-center font-site-display font-bold text-balance"
					style={{
						...at(68, 38),
						fontSize: u(40),
						lineHeight: 1.1,
						width: u(839),
					}}
				>
					{design.title}
				</h3>
				{design.art ? (
					<div className="absolute" style={box(0, 92, 975, 548)}>
						<Image alt="" className="object-cover" fill quality={90} sizes={STEP_ART_SIZES.weeks} src={design.art} />
					</div>
				) : null}
				<WeekList />
				{/* Parked: corner decals, to be placed later. <CornerDecal decal="bottomLeft" over /> */}
			</div>

			{/* Step 2 – funding */}
			<div className="absolute rounded-xl bg-hl-lavender-pale text-hl-ink" style={plateBox(PLATES.funding)}>
				<h3
					className="absolute font-site-display font-bold"
					style={{
						...at(94, 38),
						fontSize: u(40),
						lineHeight: 1.1,
						width: u(690),
					}}
				>
					{funding.title}
				</h3>
				<StepArt
					scale={1.05}
					sizes={STEP_ART_SIZES.stage}
					step={funding}
					style={{ ...box(53, 109, 736, 235), position: "absolute" }}
				/>
				<p
					className="absolute whitespace-nowrap font-semibold opacity-60"
					style={{ ...at(323, 353), fontSize: u(20), lineHeight: 1 }}
				>
					{funding.caption}
				</p>
				{/* Bottom-right is the only corner free of a band here. */}
				{/* Parked: corner decals, to be placed later. <CornerDecal decal="bottomRight" /> */}
			</div>

			{/* Step 3 – build */}
			<div className="absolute rounded-xl bg-hl-lavender-pale text-hl-ink" style={plateBox(PLATES.build)}>
				<h3
					className="absolute font-site-display font-bold"
					style={{
						...at(68, 42),
						fontSize: u(40),
						lineHeight: 1.1,
						width: u(821),
					}}
				>
					{build.title}
				</h3>
				<StepArt
					scale={1.35}
					sizes={STEP_ART_SIZES.stage}
					step={build}
					style={{ ...box(111, 158, 736, 328), position: "absolute" }}
				/>
				{/* Parked: corner decals, to be placed later. <CornerDecal decal="topLeft2" /> */}
			</div>

			{/* Step 4 – the printer */}
			<div className="absolute rounded-xl bg-hl-lavender-pale text-hl-ink" style={plateBox(PLATES.printer)}>
				<h3
					className="absolute font-site-display font-bold"
					style={{
						...at(69, 52),
						fontSize: u(40),
						lineHeight: 1.1,
						width: u(700),
					}}
				>
					{printer.title}
				</h3>
				<StepArt
					scale={1.35}
					sizes={STEP_ART_SIZES.stage}
					step={printer}
					style={{ ...box(106, 140, 736, 257), position: "absolute" }}
				/>
				{/* Parked: corner decals, to be placed later. <CornerDecal decal="bottomLeft" /> */}
			</div>

			{/* Asides – small plates orbiting the band. Only where they sit differs; the plate itself is the same object twice. */}
			<Aside aside={viral} origin={[1114, 1636 + SHIFT]} />
			<Aside aside={community} origin={[59, 2367 + SHIFT]} />

			{/* The welds, drawn last so they ride over the plates they join */}
			{WELDS.map(w => {
				const b = weld(w.exit, w.entry, w.mean)
				return (
					<svg
						aria-hidden
						className="absolute"
						fill="none"
						key={w.id}
						preserveAspectRatio="none"
						style={box(b.x, b.y, b.w, b.h)}
						viewBox={`0 0 ${b.w} ${b.h}`}
					>
						{/* The bands are the plates' own material, not a rule drawn between them – they ride over the plates they join, so a band in any other colour reads as a weld in a second metal. */}
						<path d={b.d} fill="var(--color-hl-lavender-pale)" />
					</svg>
				)
			})}
		</div>
	)
}
