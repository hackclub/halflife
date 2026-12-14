"use client"

import { type PrinterGoal, printerById } from "@/lib/config/printers"
import { ParticipantGoal } from "@/lib/enums"
import { useStore } from "@/lib/store"

/**
 * What this participant is here for, as the goal surfaces draw it: the printer and the pace to it, or
 * the coins for somebody here for the funding.
 *
 * The platform tracker and the review rail each read the store, resolved the printer and applied the
 * same predicate – null (not answered yet) keeps showing the machine rather than guessing, and only
 * an explicit funding answer switches the reading. One hook so the predicate lives once; the two
 * surfaces still draw it differently (a meter they can act on vs a read-only rail).
 */
export function useGoalReading(): {
	chasing: boolean
	coins: number
	goal: PrinterGoal
	pct: number
	printerFund: number
} {
	const { coins, goalId, participantGoal, printerFund } = useStore()
	const goal = printerById(goalId)
	const chasing = participantGoal === null || participantGoal === ParticipantGoal.PRINTER
	const pct = goal.coins <= 0 ? 0 : Math.min(100, Math.round((printerFund / goal.coins) * 100))
	return { chasing, coins, goal, pct, printerFund }
}
