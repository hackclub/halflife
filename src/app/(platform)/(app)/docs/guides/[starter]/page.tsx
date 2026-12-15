import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { IconArrowRight, IconChevronLeft } from "@/components/platform/icons"
import { PageSign } from "@/components/platform/PageSign"
import { Panel } from "@/components/platform/ui"
import { onAccent } from "@/lib/accent"
import { getStarterProject } from "@/lib/config/onboarding"
import { themeLabel } from "@/lib/config/program"
import { REPO_FILE_KINDS, THEME_REPO_REQUIREMENTS } from "@/lib/config/repo-checks"
import { WEEK_META } from "@/lib/curriculum"

export async function generateMetadata({ params }: { params: Promise<{ starter: string }> }): Promise<Metadata> {
	const { starter: slug } = await params
	const starter = getStarterProject(slug)
	return {
		description: starter?.description,
		title: starter ? `${starter.title} guide` : "Guide",
	}
}

/**
 * The room before a week starter's guide: what to install first, the guide itself, and what handing the week in asks for.
 *
 * The guides for weeks 1–3 live in their own repos and skip the Half Life-specific steps entirely (library installs, Gerber export, the README/BOM/reel a hand-in owes – one tells makers to order boards themselves, the opposite of the funded flow). Rather than forking three external guides into this repo, this page wraps them: prerequisites up front, the guide one click away, and the submit checklist after it, derived from the same theme requirements the repo checks enforce.
 */
export default async function GuidePage({ params }: { params: Promise<{ starter: string }> }) {
	const { starter: slug } = await params
	const starter = getStarterProject(slug)
	if (!starter || starter.id === "displays") notFound()
	const [theme] = starter.themes
	if (!theme) notFound()

	const rules = THEME_REPO_REQUIREMENTS[theme]
	const themeIndex = WEEK_META.findIndex(m => m.theme === theme)
	const accent = WEEK_META[themeIndex]?.accent ?? "var(--color-teal)"
	const meta: string[] = []
	if (starter.hours !== undefined) meta.push(`${starter.hours}h`)
	if (starter.level !== undefined) meta.push(starter.level)
	meta.push(themeLabel(theme))

	const checklist: string[] = [
		"README with at least 200 characters, 3 lines and 2 photos of the project",
		...rules.required.map(kind => `${REPO_FILE_KINDS[kind].label} in your repo`),
		...rules.recommended.map(kind => `${REPO_FILE_KINDS[kind].label} alongside, if it fits your project`),
		"Your parts list priced and linked, with cart screenshots at hand-in (or decline funding)",
		"A closing reel of the project working",
	]

	return (
		<div className="mx-auto w-full max-w-200 px-4 pt-2 sm:px-8">
			{/* The sign first, tucked under the top bar like every other platform page – the back link sits under it rather than pushing it down into the page. */}
			<PageSign
				color={accent}
				ink={onAccent(accent).text}
				label={`${themeLabel(theme)} starter`}
				sub={starter.description}
			/>
			{meta.length > 0 && <p className="hand -mt-4 text-[0.88rem] text-navy-soft">{meta.join(" · ")}</p>}
			<Link
				className="mt-3 mb-6 inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
				href="/docs/guides"
			>
				<IconChevronLeft aria-hidden="true" /> All guides
			</Link>

			<div className="grid gap-9">
				<section>
					<h2 className="label mb-3 text-navy-faint">Before you start</h2>
					<Panel className="bg-paper px-5 py-4 sm:px-6" radius={18} tone="line">
						{starter.prereqs !== undefined && starter.prereqs.length > 0 ? (
							<ul className="grid list-disc gap-1 pl-5 text-[0.9rem] leading-snug text-navy">
								{starter.prereqs.map(prereq => (
									<li key={prereq}>{prereq}</li>
								))}
							</ul>
						) : (
							<p className="text-[0.9rem] leading-snug text-navy">
								Nothing extra to install – the guide starts from zero.
							</p>
						)}
					</Panel>
				</section>

				<section>
					<h2 className="label mb-3 text-navy-faint">The guide</h2>
					<Panel
						className="group bg-paper transition-[background-color,transform] duration-150 hover:-translate-y-0.5 hover:bg-mint/15"
						radius={18}
						tone="line"
					>
						<a
							className="flex items-center gap-4 px-5 py-4 sm:px-6 sm:py-5"
							href={starter.guideUrl}
							rel="noopener noreferrer"
							target="_blank"
						>
							<span className="min-w-0 flex-1">
								<span className="block text-[1.1rem] leading-tight font-extrabold text-navy transition-colors group-hover:text-teal-ink group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">
									Open the {starter.title} guide
								</span>
								<span className="mt-1 block text-[0.88rem] leading-snug text-navy-soft">
									It lives on GitHub, with the finished project to compare against.
								</span>
							</span>
							<IconArrowRight className="shrink-0 text-xl text-navy-faint transition-[color,transform] duration-200 group-hover:translate-x-1 group-hover:text-teal-ink" />
						</a>
					</Panel>
					{starter.repoUrl && (
						<p className="hand mt-2 text-[0.84rem] text-navy-soft">
							Finished project repo:{" "}
							<a
								className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
								href={starter.repoUrl}
								rel="noopener noreferrer"
								target="_blank"
							>
								{starter.repoUrl.replace("https://github.com/", "")}
							</a>
						</p>
					)}
				</section>

				<section>
					<h2 className="label mb-3 text-navy-faint">After this guide: handing the week in</h2>
					<Panel className="bg-paper px-5 py-4 sm:px-6" radius={18} tone="line">
						<ul className="grid list-disc gap-1 pl-5 text-[0.9rem] leading-snug text-navy">
							{checklist.map(item => (
								<li key={item}>{item}</li>
							))}
						</ul>
						<p className="mt-3 max-w-[62ch] text-[0.88rem] leading-snug text-navy-soft">
							When your design is approved, buy the parts on your BOM with your funding – any ordering steps in the
							guide itself are for buying them yourself.{" "}
							<Link
								className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
								href="/docs/submitting"
							>
								Read the full submission checklist
							</Link>
						</p>
					</Panel>
				</section>
			</div>
		</div>
	)
}
