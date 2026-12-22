import type { Metadata } from "next"
import { PageSign } from "@/components/platform/PageSign"
import { SaveJournalImagesForm } from "@/components/platform/SaveJournalImagesForm"
import { Panel } from "@/components/platform/ui"
import { missingJournalImagesForUser } from "@/lib/journal-recovery-server"
import { requireSessionPage } from "@/lib/page-guards"

export const metadata: Metadata = {
	description:
		"Send back the journal pictures the recovery tool found in your browser cache, and put them back where they belong.",
	title: "Save journal images",
}

/**
 * Where a maker brings the zip the recovery tool made from their browser cache.
 *
 * The December upload sweep took journal pictures out of the bucket while the journal entries kept pointing at them. The script (`scripts/find-missing-journal-images/`) finds cached copies by their hash – the name the bucket key itself is built from – and this page takes that zip back: each verified picture is written to the exact key its journal references, so the entry heals with no edit on anyone's part.
 */
export default async function SaveJournalImagesPage() {
	const { user } = await requireSessionPage()
	const missing = await missingJournalImagesForUser(user.id).catch(() => ({ count: 0, projects: [] }))

	return (
		<div className="mx-auto w-full max-w-200 px-4 pt-2 sm:px-8">
			<PageSign
				color="var(--color-violet)"
				label="SAVE JOURNAL IMAGES"
				sub="lost pictures from the upload incident? bring the recovery zip back and we'll put every one home"
			/>

			<div className="grid gap-6">
				<Panel className="bg-paper px-5 py-4" tone="violet">
					<h2 className="label mb-2 text-violet-deep">How this works</h2>
					<ol className="hand grid list-decimal gap-1 pl-5 text-[0.98rem] leading-relaxed text-navy-soft">
						<li>
							Download and run the{" "}
							<a
								className="font-bold text-violet-deep underline decoration-violet decoration-2 underline-offset-2 transition-colors hover:text-navy"
								href="https://github.com/hackclub/halflife/releases/latest"
								rel="noreferrer"
								target="_blank"
							>
								recovery tool
							</a>{" "}
							– it searches your browser cache for copies of the missing pictures.
						</li>
						<li>Drop the zip it makes below.</li>
						<li>
							Every picture is checked and restored back to the site. A picture earns towards coins only if it was still
							missing and you are the first to save it back. Every ten of those earns{" "}
							<strong className="rounded bg-gold-pale px-1 text-gold-ink">1 coin</strong> – and saving back more than
							one picture earns <strong className="rounded bg-gold-pale px-1 text-gold-ink">1 extra coin</strong>, with
							the Helped save Half Life banner on your profile for saving any.
						</li>
					</ol>
				</Panel>

				{missing.count > 0 ? (
					<Panel className="bg-paper px-5 py-4" tone="coral">
						<h2 className="label mb-1.5 text-coral-deep">Still missing from your journals</h2>
						<p className="hand text-[0.98rem] leading-relaxed text-navy-soft">
							{missing.count === 1 ? "1 picture is" : `${missing.count} pictures are`} still missing
							{missing.projects.length > 0 ? <> from {missing.projects.join(", ")}</> : null}. If the recovery tool
							found them, its zip will put them back.
						</p>
					</Panel>
				) : (
					<Panel className="bg-paper px-5 py-4" tone="teal">
						<h2 className="label mb-1.5 text-teal-ink">No missing pictures on your journals</h2>
						<p className="hand text-[0.98rem] leading-relaxed text-navy-soft">
							Found pictures in your cache for someone else, or saved a zip before checking? Drop it here anyway – each
							picture goes back to the journal that references it, whoever is signed in.
						</p>
					</Panel>
				)}

				<SaveJournalImagesForm initialMissing={missing.count} />
			</div>
		</div>
	)
}
