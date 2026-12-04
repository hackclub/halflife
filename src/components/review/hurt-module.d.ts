/**
 * The review file viewer's public surface, as the main type-check sees it.
 *
 * `src/components/review/hurt` is a copy of Fabricate's file viewer, kept faithful so it can be re-copied, and type-checked under Fabricate's own compiler settings by `tsconfig.hurt.json`. The main tsconfig excludes it, and `turbopack.resolveAlias` in next.config.ts points this specifier at the real module. Keep this in step with `hurt/Hurt.tsx` and `hurt/core/prefetch.ts`.
 */
declare module "@review/hurt" {
	import type { ComponentType, ReactNode } from "react"

	/** Opens the first file of the first pinned group (Readme, Parts list, PCB…) that has one; `at` changes on every request so the same jump can be asked for twice. */
	export interface HurtGoto {
		at: number
		groups: string[]
	}
	const Hurt: ComponentType<{ goto?: HurtGoto | null; repo?: string; shipId?: string | null; tools?: ReactNode }>
	export default Hurt
	export function preprocessShip(shipId: string, rank?: number): Promise<void>
}
