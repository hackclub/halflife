import { expect, test } from "bun:test"
import { readTessellatedStep } from "@/components/review/hurt/viewers/model/stepMesh"

const INCH = "#10=(CONVERSION_BASED_UNIT('INCH',#11) LENGTH_UNIT() NAMED_UNIT(#13));"
const MILLIMETRE = "#12=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));"
const FACE =
	"#1=COORDINATES_LIST('',3,((0.,0.,0.),(1.,0.,0.),(0.,1.,0.)));#2=TRIANGULATED_FACE('',#1,3,(),$,(),((1,2,3)));"

const context = (length: number): string =>
	`#20=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((#${length},#21,#22)) REPRESENTATION_CONTEXT('',''));`

/** How long a one-unit edge comes out, in millimetres. */
function edge(units: string): number {
	const [part] = readTessellatedStep(`DATA;${FACE}${units}ENDSEC;`)
	return Math.max(...part.position)
}

test("measures an inch file in inches wherever its base millimetre is declared", () => {
	for (const units of [INCH + MILLIMETRE, MILLIMETRE + INCH]) {
		expect(edge(units)).toBeCloseTo(25.4, 4)
		expect(edge(context(10) + units)).toBeCloseTo(25.4, 4)
	}
})

test("uses the unit the shape is assigned over one that is only declared", () => {
	expect(edge(INCH + MILLIMETRE + context(12))).toBe(1)
	expect(edge(MILLIMETRE + INCH + context(12))).toBe(1)
})
