import { expect, test } from "bun:test"
import { createParser } from "@tracespace/parser"
import { plot } from "@tracespace/plotter"
import { readGerbers } from "@/components/review/hurt/pcb/formats/gerber"
import { repeatSteps } from "@/components/review/hurt/pcb/formats/stepRepeat"
import { shapeBounds } from "@/components/review/hurt/pcb/model"

const HEAD = "%FSLAX24Y24*%%MOIN*%%ADD10C,0.1*%%ADD11C,0.2*%%LPD*%"

function drawn(body: string): ReturnType<typeof plot> {
	const parser = createParser()
	parser.feed(`${HEAD}${body}M02*`)
	const tree = parser.result()
	repeatSteps(tree)
	return plot(tree)
}

function circles(body: string): number[][] {
	return drawn(body).children.map((child) => {
		if (child.type !== "imageShape" || child.shape.type !== "circle") throw new Error("not a circle")
		return [child.shape.cx, child.shape.cy, child.shape.r]
	})
}

test("draws every step of a panel", () => {
	const panel = circles("%SRX3Y2I1.0J2.0*%D10*X5000Y-5000D03*%SR*%")
	expect(panel).toHaveLength(6)
	expect(drawn("%SRX3Y2I1.0J2.0*%D10*X5000Y-5000D03*%SR*%").size).toEqual([0.45, -0.55, 2.55, 1.55])
})

test("draws what follows a panel once", () => {
	expect(circles("%SRX2Y1I1.0J0*%D10*X0Y0D03*%SR*%X50000Y0D03*")).toHaveLength(3)
})

test("starts each step with the aperture and position the first one had", () => {
	expect(circles("D10*%SRX2Y1I1.0J0*%X0Y5000D03*X1000D03*D11*X2000D03*%SR*%")).toEqual([
		[0, 0.5, 0.05],
		[0.1, 0.5, 0.05],
		[0.2, 0.5, 0.1],
		[1, 0.5, 0.05],
		[1.1, 0.5, 0.05],
		[1.2, 0.5, 0.1],
	])
})

test("leaves a layer with no panel alone", () => {
	expect(circles("D10*X0Y0D03*X10000D03*")).toHaveLength(2)
})

test("refuses a panel that repeats without end", () => {
	expect(() => drawn("%SRX100000Y100000I1.0J1.0*%D10*X0Y0D03*%SR*%")).toThrow("too many times")
})

test("the board reader draws every step of a panel, and clears inside each", () => {
	const text = `${HEAD}%SRX3Y1I1.0J0*%%LPD*%D11*X0Y0D03*%LPC*%D10*X0Y0D03*%LPD*%%SR*%M02*`
	const board = readGerbers([{ bytes: new TextEncoder().encode(text).buffer, name: "board.gtl" }], "Panel")
	const boxes = board.items.map((item) => shapeBounds(item.shape))
	expect(boxes.map((box) => Math.round((box.minX + box.maxX) / 2 / 25.4))).toEqual([0, 1, 2])
	expect(board.items.every((item) => item.shape.t === "poly" && item.shape.rings.length === 2)).toBe(true)
})
