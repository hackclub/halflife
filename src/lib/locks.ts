import "server-only"
import { HttpError } from "@/lib/errors"
import db, { type DbOrTx } from "@/lib/prisma8"

/**
 * Take a transaction-scoped advisory lock on a named key.
 *
 * `pg_advisory_xact_lock` is released automatically when the transaction ends, including on a rollback, so this must be the first statement inside any transaction that reads state and then writes against it. The key carries its own namespace (`credit:`, `lapse:`, `ysws:`) so two unrelated locks cannot collide.
 */
export async function lockKey(tx: DbOrTx, key: string): Promise<void> {
	const plan = tx.raw.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.affectedCount().build()
	await tx.execute(plan)
}

/**
 * The same lock without waiting: false when another transaction holds the key. For work that must be refused rather than queued, such as sending money.
 */
export async function tryLockKey(tx: DbOrTx, key: string): Promise<boolean> {
	const plan = tx.raw.sql`SELECT 1 WHERE pg_try_advisory_xact_lock(hashtextextended(${key}, 0))`.affectedCount().build()
	const { affectedRows } = await tx.execute(plan)
	return affectedRows === 1
}

/**
 * Run a top-up of one card while holding its lock, refusing a second that arrives meanwhile. Two at once would both be priced against the grant as it stood before either landed.
 */
export function withCardTopUpLock<T>(cardId: string, run: () => Promise<T>): Promise<T> {
	return db.transaction(async tx => {
		if (!(await tryLockKey(tx, `card-top-up:${cardId}`)))
			throw new HttpError(
				"CONFLICT",
				"A top-up of this card is already being sent. Check the grant before sending another",
			)
		return run()
	})
}

/**
 * Serialize every credit mutation for one user.
 *
 * The balance is `SUM(amount)` over an append-only table, so there is no row to lock and READ COMMITTED lets two concurrent transactions both read the same pre-existing balance and both commit – a double-spend, not a theoretical race: the window spans several round trips, and the goods on the other side are physical.
 */
export function lockUserCredit(tx: DbOrTx, userId: string): Promise<void> {
	return lockKey(tx, `credit:${userId}`)
}
