import { describe, expect, test } from "bun:test"
import { metricPieSlices } from "@/app/components/admin/metric-slices"

const byUsers = (row: { label: string; users: number; hours: number }) => row.users
const byHours = (row: { label: string; users: number; hours: number }) => row.hours
const entry = (label: string, users: number, hours = 0) => ({ hours, label, users })

describe("metricPieSlices", () => {
	test("Unknown keeps the muted colour at any rank, and the other slices keep their palette colours", () => {
		// Largest here, fourth in the hours cut of the real panels: the colour must not follow the rank.
		expect(metricPieSlices([entry("Americas", 10), entry("Unknown", 30), entry("Europe", 5)], byUsers)).toEqual([
			{ color: "var(--color-ink-muted)", label: "Unknown", pct: (30 / 45) * 100, value: 30 },
			{ color: "var(--color-accent)", label: "Americas", pct: (10 / 45) * 100, value: 10 },
			{ color: "var(--color-teal)", label: "Europe", pct: (5 / 45) * 100, value: 5 },
		])
		expect(
			metricPieSlices([entry("Americas", 30), entry("Asia", 20), entry("Europe", 10), entry("Unknown", 5)], byUsers).at(
				3,
			),
		).toEqual({
			color: "var(--color-ink-muted)",
			label: "Unknown",
			pct: (5 / 65) * 100,
			value: 5,
		})
	})

	test("Unknown past sixth takes the last named slot instead of folding into Other", () => {
		const rows = [
			entry("Unknown", 5),
			entry("A", 60),
			entry("B", 50),
			entry("C", 40),
			entry("D", 30),
			entry("E", 20),
			entry("F", 10),
		]
		const slices = metricPieSlices(rows, byUsers)
		expect(slices.map(s => s.label)).toEqual(["A", "B", "C", "D", "E", "Unknown", "F"])
		expect(slices.at(-2)).toEqual({
			color: "var(--color-ink-muted)",
			label: "Unknown",
			pct: (5 / 215) * 100,
			value: 5,
		})
		// The displaced sixth slice is left alone in the tail, so it keeps its name and colour instead of reading Other (1).
		expect(slices.at(-1)).toEqual({
			color: "var(--color-ink-strong)",
			label: "F",
			pct: (10 / 215) * 100,
			value: 10,
		})
	})

	test("a lone seventh slice keeps its name instead of folding into Other (1)", () => {
		// The continent panels' seventh slice is the region itself called Other, with the same shape: six named slices and one left over.
		const rows = [
			entry("A", 70),
			entry("B", 60),
			entry("C", 50),
			entry("D", 40),
			entry("E", 30),
			entry("F", 20),
			entry("Other", 10),
		]
		const slices = metricPieSlices(rows, byUsers)
		expect(slices.map(s => s.label)).toEqual(["A", "B", "C", "D", "E", "F", "Other"])
		// Named Other takes the tail's grey, not a palette colour, so it matches a folded Other (n) in the other panel.
		expect(slices.at(-1)).toEqual({
			color: "var(--color-field-edge)",
			label: "Other",
			pct: (10 / 280) * 100,
			value: 10,
		})
	})

	test("Unknown smallest of a long tail folds nothing extra: Other counts the tail without it, plus the displaced slice", () => {
		const rows = [
			entry("Unknown", 1),
			entry("A", 80),
			entry("B", 70),
			entry("C", 60),
			entry("D", 50),
			entry("E", 40),
			entry("F", 30),
			entry("G", 20),
			entry("H", 10),
		]
		const slices = metricPieSlices(rows, byUsers)
		expect(slices.map(s => s.label)).toEqual(["A", "B", "C", "D", "E", "Unknown", "Other (3)"])
		expect(slices.at(-1)).toEqual({
			color: "var(--color-field-edge)",
			label: "Other (3)",
			pct: (60 / 361) * 100,
			value: 60,
		})
	})

	test("a label keeps its colour between the users and hours cuts, whichever ranks it first", () => {
		const rows = [entry("Alpha", 30, 10), entry("Beta", 10, 30), entry("Gamma", 20, 20)]
		const byUsersPie = metricPieSlices(rows, byUsers)
		const byHoursPie = metricPieSlices(rows, byHours)
		expect(byUsersPie.map(s => [s.label, s.color])).toEqual([
			["Alpha", "var(--color-accent)"],
			["Gamma", "var(--color-coin)"],
			["Beta", "var(--color-teal)"],
		])
		expect(byHoursPie.map(s => [s.label, s.color])).toEqual([
			["Beta", "var(--color-teal)"],
			["Gamma", "var(--color-coin)"],
			["Alpha", "var(--color-accent)"],
		])
	})

	test("with no Unknown, the largest slice takes the accent as before", () => {
		const slices = metricPieSlices([entry("Europe", 5), entry("Asia", 9)], byUsers)
		expect(slices.map(s => [s.label, s.color])).toEqual([
			["Asia", "var(--color-accent)"],
			["Europe", "var(--color-teal)"],
		])
	})

	test("a pie of only Unknown is one muted slice", () => {
		expect(metricPieSlices([entry("Unknown", 4), entry("Asia", 0)], byUsers)).toEqual([
			{ color: "var(--color-ink-muted)", label: "Unknown", pct: 100, value: 4 },
		])
	})

	test("nothing logged is no slices", () => {
		expect(metricPieSlices([entry("Asia", 0), entry("Unknown", 0)], byUsers)).toEqual([])
	})
})
