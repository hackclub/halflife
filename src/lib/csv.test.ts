import { describe, expect, test } from "bun:test"
import { csvCell, csvRow, parseCsvRecords, parseCsvRows } from "@/lib/csv"

describe("parseCsvRecords", () => {
	test("parses a simple sheet with 1-based line numbers", () => {
		expect(parseCsvRecords("a,b\nc,d")).toEqual([
			{ fields: ["a", "b"], line: 1 },
			{ fields: ["c", "d"], line: 2 },
		])
	})

	test("handles quoted commas, quotes and line breaks", () => {
		expect(parseCsvRecords('"a,b","c""d"\n"e\nf",g')).toEqual([
			{ fields: ["a,b", 'c"d'], line: 1 },
			{ fields: ["e\nf", "g"], line: 2 },
		])
	})

	test("keeps a quote in the middle of an unquoted field literal", () => {
		// An inch mark in a part name is not the start of a quoted field; treating it as one ate the rest of the file.
		expect(parseCsvRecords('slug,name,description\nk,Kit,12" screen\nk2,Kit2,Plain\n')).toEqual([
			{ fields: ["slug", "name", "description"], line: 1 },
			{ fields: ["k", "Kit", '12" screen'], line: 2 },
			{ fields: ["k2", "Kit2", "Plain"], line: 3 },
		])
	})

	test("handles Windows line breaks inside and outside cells", () => {
		expect(parseCsvRecords("a,b\r\nc,d")).toEqual([
			{ fields: ["a", "b"], line: 1 },
			{ fields: ["c", "d"], line: 2 },
		])
	})

	test("strips a BOM and drops blank rows", () => {
		expect(parseCsvRecords("﻿a,b\n\n   \nc,d\n")).toEqual([
			{ fields: ["a", "b"], line: 1 },
			{ fields: ["c", "d"], line: 4 },
		])
	})
})

describe("parseCsvRows", () => {
	test("returns fields without line bookkeeping", () => {
		expect(parseCsvRows("a,b\nc,d")).toEqual([
			["a", "b"],
			["c", "d"],
		])
	})
})

describe("csvCell / csvRow", () => {
	test("leaves plain cells alone", () => {
		expect(csvCell("abc")).toBe("abc")
		expect(csvCell(40)).toBe("40")
	})

	test("neutralises a leading formula character in a string cell", () => {
		expect(csvCell("=HYPERLINK('x','y')")).toBe(`"'=HYPERLINK('x','y')"`)
		expect(csvCell("+SUM(A1:A9)")).toBe("'+SUM(A1:A9)")
		expect(csvCell("  @cmd")).toBe("'  @cmd")
		expect(csvCell(-5)).toBe("-5")
	})

	test("quotes cells with commas, quotes or line breaks", () => {
		expect(csvCell("a,b")).toBe('"a,b"')
		expect(csvCell('say "hi"')).toBe('"say ""hi"""')
		expect(csvRow(["a", "b,c", 3])).toBe('a,"b,c",3')
	})
})
