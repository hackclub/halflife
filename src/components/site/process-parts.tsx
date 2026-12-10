import Image from "next/image"
import type { CSSProperties, ReactNode } from "react"
import ImageSlot from "@/components/site/image-slot"
import { type ASIDES, DESIGN_WEEKS, type Step } from "@/lib/site/content"
import { at, STACK_VIEW, stackWeld, u } from "@/lib/site/stage"

/**
 * A step's artwork: the picture where there is one, the drawn footprint where there is not – the same optional-path-with-slot-fallback the week backdrops and the carousel cards already use.
 *
 * Unlike a week backdrop this is a picture on show rather than a ground, so nothing is screened, blended or thrown away: the comp's boxes were refitted to the artwork's own proportions instead. `getfunding.png` is 3.133:1 into a slot the comp drew at 4.748:1, `build.png` is 2.242:1 into one drawn at 2.736:1, and `prizes.png` is 2.863:1 into that same 2.736:1 – so every box took its picture's shape and the plates below moved to make room. Step 4 is the only one that moved *up*: its picture is wider than the slot the comp drew, so the plate lost 12 units rather than gaining them, and being the last plate it took the section's height down with it.
 *
 * `cover` rather than `contain` after all that, and only because the refitted boxes are whole comp units: 736x235 is 3.1319:1 against the file's 3.1333:1. Cover answers that 0.05% with 0.05% of the picture; contain would answer it with a hairline of bare plate down one edge, which is the visible one.
 */
export function StepArt({
	step,
	className = "",
	style,
	scale,
	sizes,
}: {
	step: Step
	className?: string
	style?: CSSProperties
	/** Only reaches the drawn fallback; a photograph has no fittings to scale. */
	scale?: number
	sizes: string
}) {
	if (!step.slot) return null

	if (!step.art)
		return (
			<ImageSlot className={className} label={step.slot.label} ratio={step.slot.ratio} scale={scale} style={style} />
		)

	return (
		<div
			className={`overflow-hidden ${className}`}
			// `position` lives in `style` for the same reason it does on ImageSlot and the week backdrops: the stage passes `absolute` here, where it has to be able to beat the component's own `relative`.
			style={{ position: "relative", ...style }}
		>
			{/* Decorative: each of these sits directly under the heading that says what the step is, and the drawn slot it replaces carried only its own footprint label. If either picture turns out to carry information the heading does not – an order-flow diagram would – it wants real alt text rather than this. */}
			<Image alt="" className="object-cover" fill quality={90} sizes={sizes} src={step.art} />
		</div>
	)
}

/**
 * The five design weeks, for anything that cannot see the picture.
 *
 * `allweeks.png` carries the subjects and their week numbers as drawing, so this is where that content still lives as text – for a screen reader, for find-in-page, and for anything indexing the page. It is the same `DESIGN_WEEKS` the five pairings were built from, so the two cannot drift.
 */
export function WeekList() {
	return (
		<ul className="sr-only">
			{[DESIGN_WEEKS.lead, ...DESIGN_WEEKS.rest].map(week => (
				<li key={week.subject}>{`${week.week}: ${week.subject}`}</li>
			))}
		</ul>
	)
}

export function Plate({ children }: { children: ReactNode }) {
	return (
		// Parked, with the decals. Bringing them back needs `relative isolate` here and a `decal` prop threaded in: the decal is absolutely positioned at `z-index: -1`, so it needs this plate both as its containing block and as the stacking context that keeps it from escaping behind it. Step 1's plate is a full-bleed picture and takes `over` instead. The stage plates are absolute already, so they are containing blocks already.
		<div className="rounded-xl bg-hl-lavender-pale px-5 py-7 text-hl-ink sm:px-8 sm:py-9">
			{children}
			{/* Parked: corner decals, to be placed later. <CornerDecal decal={decal} /> */}
		</div>
	)
}

/**
 * The stacked layout's weld.
 *
 * Both paths were hardcoded – the one thing in either layout that really was a drawn shape rather than a derived one – and the left-leaning one missed its own anchor pair by 5 units, so the zigzag jogged sideways at every second plate. `stackWeld` builds both from the stage's `BAND_TAPER` and one anchor pair, taken in whichever order the band leans, so one weld's exit is the last one's entry and the line down the column is continuous.
 *
 * The fill was `--color-hl-cyan`, left over from before the stage's bands became the plates' own material. A weld in a second metal is exactly what DESIGN.md rules out, and it is the same drift as the `#EDEDED` the hero's band used to carry: `lavender-pale` is what the plates either side of it are, so the band reads as the material running on between them.
 *
 * The box is wider than it is tall by the same ratio at both sizes, which puts the run at 51-53° – inside the 49-71° the stage's four bands sit at, and the reason the ends are near the middle of the column rather than at its edges: a 672px column joined edge to edge across a 64px gap would lie almost flat and read as a shelf rather than as a joint.
 */
export function StackWeld({
	lean,
	anchor = false,
}: {
	lean: "left" | "right"
	/**
	 * Leave the *parent's* own width at the stage's own 383.5/918 instead of centring in the column – for the header plate, which is only as wide as its line. Also renders a `div` rather than an `li`, since that weld sits above the list rather than inside it.
	 */
	anchor?: boolean
}) {
	const Tag = anchor ? "div" : "li"
	return (
		<Tag aria-hidden className={anchor ? "flex" : "flex justify-center"} role="presentation">
			<svg
				aria-hidden
				className={`h-16 w-40 sm:h-24 sm:w-56${
					// 41.78% is the fraction of its plate the stage's own header weld leaves at, so the margin puts this box's left edge there and the translate walks it back by the 35% of its own width that the run's exit sits at – landing the exit itself on 41.78%.
					//
					// The translate is what makes this one pair of values rather than one per breakpoint: it is a share of whatever width the box currently has, so `w-40` and `sm:w-56` both come out anchored with nothing to keep in step. The `calc()` this replaces needed the box's width spelled out, and Tailwind generated the base rule but not the `sm:` one, so the weld would have jumped off the plate at 640px.
					anchor ? " ml-[41.78%] -translate-x-[35%]" : ""
				}`}
				fill="none"
				preserveAspectRatio="none"
				viewBox={`0 0 ${STACK_VIEW.w} ${STACK_VIEW.h}`}
			>
				<path d={stackWeld(lean)} fill="var(--color-hl-lavender-pale)" />
			</svg>
		</Tag>
	)
}

/**
 * The aside plate.
 *
 * Its two pieces used to be absolute boxes at fixed y inside the plate, which is what made the spacing read as an accident: the title's height depends on whether it wraps, but the body's top did not move with it. "earn more prizes by going viral!" takes two lines and left a 5-unit gap; "100,000 more of you" takes one and left 39. The plate's own padding was uneven too – 33 over the title, 43 under the body – and the body box sat 21.4 from the left against 19.7 from the right, so it was a fraction off centre.
 *
 * It is a flow box now: one padding value on each axis, one gap, and the title and body both centred, so the two plates space themselves identically whatever their copy does. The comp's own type sizes are kept; only the spacing is re-derived.
 */
const ASIDE = {
	bodySize: 22.269,
	gap: 18,
	minH: 261.227,
	padX: 34,
	padY: 30,
	titleSize: 30.833,
	/** The comp's plate. Height is a floor, not a fixed size, so a title that
	 *
	 * *  wraps lengthens the plate instead of crushing the gap below it.
	 */
	w: 555,
} as const

/**
 * Stacked takes no origin and the stage plate cannot do without one, so the two are separate shapes rather than one with everything optional.
 *
 * A type alias rather than an interface on purpose: an interface can only extend an object type, and the arms here are a union. The correlation between `stacked` and `origin` is what the union buys, and an interface would flatten it back into one shape with everything optional.
 */
type AsideProps = { aside: (typeof ASIDES)[number] } & (
	| { stacked: true; origin?: never }
	/** Where the plate sits on the stage, in comp pixels. */
	| { stacked?: false; origin: readonly [number, number] }
)

export function Aside(props: AsideProps) {
	const { aside } = props

	if (props.stacked)
		return (
			<div className="rounded-xl bg-hl-lavender px-5 py-7 text-center text-hl-indigo sm:px-7">
				<h3 className="font-site-display text-xl font-bold sm:text-2xl">{aside.title}</h3>
				<p className="mt-4 text-[0.975rem] leading-relaxed sm:text-base">{aside.body}</p>
				{/* Parked: corner decals, to be placed later. <CornerDecal decal={decal} /> */}
			</div>
		)

	return (
		<div
			className="absolute flex flex-col justify-center rounded-xl bg-hl-lavender text-center text-hl-indigo"
			style={{
				...at(props.origin[0], props.origin[1]),
				minHeight: u(ASIDE.minH),
				padding: `${u(ASIDE.padY)} ${u(ASIDE.padX)}`,
				width: u(ASIDE.w),
			}}
		>
			<h3 className="font-site-display font-bold" style={{ fontSize: u(ASIDE.titleSize), lineHeight: 1.15 }}>
				{aside.title}
			</h3>
			<p className="leading-[1.5]" style={{ fontSize: u(ASIDE.bodySize), marginTop: u(ASIDE.gap) }}>
				{aside.body}
			</p>
			{/* Parked: corner decals, to be placed later. <CornerDecal decal={decal} /> */}
		</div>
	)
}
