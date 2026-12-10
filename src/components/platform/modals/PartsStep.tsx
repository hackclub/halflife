"use client"

import Link from "next/link"
import { IconCart, IconCheck, IconWarning } from "@/components/platform/icons"
import { cx } from "@/lib/cx"
import { ImageUploads } from "./ImageUploads"
import { ModalTitle } from "./Modal"
import { BomTable, TierPicker } from "./submit-parts"
import type { SubmitSheet } from "./submit-sheet"

/** A design week's parts step: the list, the decline, the cart proof, and the tier it is all priced against. */
export function PartsStep({ sheet }: { sheet: SubmitSheet }) {
	const {
		bom,
		bomEmpty,
		bomError,
		bomOverCap,
		bomTotal,
		carts,
		declinedFunding,
		funding,
		fundingDeclined,
		goal,
		hours,
		partialFunding,
		project,
		selectedTier,
		setAcceptsPartialFunding,
		setCarts,
		setDeclinedFunding,
		setTier,
		tier,
		tierFloor,
		tierShort,
		toggleDeclinedFunding,
	} = sheet
	return (
		<div>
			<ModalTitle
				sub={
					fundingDeclined
						? "No parts, no order. Just the tier your hours unlock."
						: "Every line needs a real vendor and a real price. We ask for the cart screenshot so the total is checkable."
				}
			>
				{fundingDeclined ? "Finalise your tier" : "Finalise your BOM and tier"}
			</ModalTitle>

			{/* Declined funding hides the parts list and its edit note – there is nothing to check. */}
			{!fundingDeclined && (
				<>
					<BomTable bom={bom} bomError={bomError} bomTotal={bomTotal} />
					{/* One place to change the list: the project page. The sheet reads it, so what is handed in is what the maker kept there. */}
					{project && (
						<p className="hand mt-2 text-[0.82rem] text-navy-soft">
							Something wrong?{" "}
							<Link
								className="text-violet-deep underline decoration-dashed underline-offset-4 hover:text-navy"
								href={`/projects/${project.id}#bom-title`}
								onClick={() => sheet.closeSheet()}
							>
								Edit the parts list on the project page
							</Link>
							.
						</p>
					)}
				</>
			)}
			{/* Already stocked, or building from scrap: declining funding hands the week in with no grant and no order. An empty BOM needs it; a stocked one takes it as a choice. */}
			{bom !== null && (
				<label
					className={cx(
						"sketch mt-4 flex w-full cursor-pointer items-start gap-3 rounded-2xl px-4 py-3.5 text-left transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-violet has-[input:focus-visible]:ring-offset-2",
						declinedFunding ? "bg-violet-pale" : "bg-white hover:bg-black/[.03]",
					)}
					style={{
						"--sk-color": declinedFunding ? "var(--color-violet)" : "var(--color-line)",
						"--sk-radius": "16px",
					}}
				>
					<input checked={declinedFunding} className="sr-only" onChange={toggleDeclinedFunding} type="checkbox" />
					<span
						aria-hidden="true"
						className={cx(
							"mt-[3px] grid size-[18px] shrink-0 place-items-center rounded-[6px] border-2 transition-colors",
							declinedFunding ? "border-transparent bg-violet" : "border-line-strong",
						)}
					>
						{declinedFunding && <IconCheck className="text-sm text-white" />}
					</span>
					<span className="min-w-0">
						<span className="block text-[0.95rem] font-extrabold text-navy">
							I don&apos;t want parts funding for this project
						</span>
						<span className="hand mt-0.5 block text-[0.84rem] leading-snug text-navy-soft">
							{bomEmpty
								? "Submit with an empty parts list. No carts, no order. We'll double-check before you submit."
								: "Your parts list stays for the reviewer to see, but approving it orders no grant, so fund the build yourself. We'll double-check before you submit."}{" "}
							Your hours still earn 5 coins each, including the ones the grant would have paid for.
						</span>
					</span>
				</label>
			)}

			{/* No order, nothing to screenshot: the carts go away with the BOM. */}
			{!fundingDeclined && (
				<div className="mt-8 border-t border-dashed border-line pt-6">
					<div className="grid gap-2">
						<p className="label flex items-center gap-2 text-navy-soft">
							<IconCart className="text-base" /> Screenshots of your cart
						</p>
						<p className="text-[0.88rem] leading-snug text-navy-soft">
							The checkout page with the total visible. Any vendor works. Add one per cart if the order is split.
						</p>
						<ImageUploads folder="sessions" images={carts} label="Cart screenshot" max={10} onChange={setCarts} />
						{/* The gate below is `carts.length > 0`, and until now nothing on screen said so: the Next button simply stayed grey. Named here, next to the box that clears it. */}
						{carts.length === 0 && (
							<p className="mt-1 flex items-start gap-1.5 text-[0.84rem] leading-snug text-coral-deep">
								<IconWarning className="mt-0.5 shrink-0 text-sm" />
								<span>
									At least one cart screenshot is needed before you can carry on. It is what the parts total is checked
									against. One per cart if the order is split across vendors.
								</span>
							</p>
						)}
					</div>
				</div>
			)}

			<TierPicker
				bomOverCap={bomOverCap}
				bomTotal={bomTotal}
				funding={funding}
				fundingDeclined={fundingDeclined}
				goal={goal}
				hours={hours}
				partialFunding={partialFunding}
				selectedTier={selectedTier}
				setAcceptsPartialFunding={setAcceptsPartialFunding}
				setDeclinedFunding={setDeclinedFunding}
				setTier={setTier}
				tier={tier}
				tierFloor={tierFloor}
				tierShort={tierShort}
			/>
		</div>
	)
}
