import { ProcessStacked } from "@/components/site/process-stacked"
import { ProcessStage } from "@/components/site/process-stage"
import { ASIDES, STEPS } from "@/lib/site/content"

/**
 * "How does it work?": the four plates and their welds, drawn twice – as the comp's stage at 1180px and up,
 * and as one flow column below it. The geometry lives in `process-geometry`, the shared pieces in
 * `process-parts`, and each layout in its own file; this is only the section that chooses between them by
 * width, as it always has.
 */
export default function Process() {
	const [design, funding, build, printer] = STEPS
	const [viral, community] = ASIDES

	return (
		<section aria-label="How Half Life works" className="relative z-0 isolate min-[1180px]:pb-[10vh]" id="how-it-works">
			<ProcessStage
				build={build}
				community={community}
				design={design}
				funding={funding}
				printer={printer}
				viral={viral}
			/>
			<ProcessStacked
				build={build}
				community={community}
				design={design}
				funding={funding}
				printer={printer}
				viral={viral}
			/>
		</section>
	)
}
