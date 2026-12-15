import type { Metadata } from "next"
import Link from "next/link"
import { ArticleLink } from "@/components/platform/docs/ArticleLink"
import { IconArrowRight } from "@/components/platform/icons"
import { PageSign } from "@/components/platform/PageSign"
import { Panel } from "@/components/platform/ui"
import { DISPLAY_STARTERS } from "@/lib/config/display-starters"
import { FREESTYLE_GUIDES } from "@/lib/config/freestyle"
import { type StarterProject, starterProjectsFor } from "@/lib/config/onboarding"
import { THEMES, themeLabel } from "@/lib/config/program"
import { Theme } from "@/lib/enums"
import { uncheckedRoute } from "@/lib/routes"

export const metadata: Metadata = {
	description: "Every starter guide in one place: prerequisites, estimates, and what each week hands in.",
	title: "Guides",
}

function metaLine(starter: StarterProject): string | null {
	const parts: string[] = []
	if (starter.hours !== undefined) parts.push(`${starter.hours}h`)
	if (starter.level !== undefined) parts.push(starter.level)
	if (starter.prereqs !== undefined && starter.prereqs.length > 0) parts.push("Has prerequisites")
	return parts.length > 0 ? parts.join(" · ") : null
}

const cardClassName =
	"group bg-paper transition-[background-color,transform] duration-150 hover:-translate-y-0.5 hover:bg-mint/15 hover:before:border-teal-deep focus-within:before:border-teal-deep active:translate-y-px active:bg-mint/25 active:before:border-teal-dark before:transition-colors before:duration-150"

/**
 * Every starter guide in one place, week by week.
 *
 * Until now the only door to a week 1–3 guide was taking that week's starter (or already knowing its GitHub URL): a maker on a custom project, or one who answered the experience question anything but new, had no route to them at all, and the Docs index linked only to the displays. This is that missing library – the same registries the trail and onboarding read, so it cannot drift from what starters actually offer.
 */
export default function GuidesIndex() {
	return (
		<div className="mx-auto w-full max-w-200 px-4 pt-2 sm:px-8">
			<PageSign color="var(--color-teal)" ink="#ffffff" label="GUIDES" sub="Every starter guide, week by week." />

			<div className="grid gap-9">
				{THEMES.map(theme => (
					<section key={theme.id}>
						<h2 className="label mb-3 text-navy-faint">
							Week {theme.designWeek} · {themeLabel(theme.id)}
						</h2>
						<ul className="grid gap-3">
							{theme.id === Theme.BREADBOARD_COMPUTER
								? FREESTYLE_GUIDES.map(guide => (
										<Panel as="li" className={cardClassName} key={guide.url} radius={18} tone="line">
											<a
												className="group flex items-center gap-4 px-5 py-4 sm:px-6 sm:py-5"
												href={guide.url}
												rel="noopener noreferrer"
												target="_blank"
											>
												<span className="min-w-0 flex-1">
													<span className="block text-[1.1rem] leading-tight font-extrabold text-navy transition-colors group-hover:text-teal-ink group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">
														Blueprint: {guide.title}
													</span>
													<span className="mt-1 block text-[0.88rem] leading-snug text-navy-soft transition-colors group-hover:text-navy">
														An idea to start from, not a guided build.
													</span>
												</span>
												<IconArrowRight className="shrink-0 text-xl text-navy-faint transition-[color,transform] duration-200 group-hover:translate-x-1 group-hover:text-teal-ink group-active:translate-x-1.5 group-active:text-teal-dark" />
											</a>
										</Panel>
									))
								: starterProjectsFor(theme.id).map(starter => {
										const meta = metaLine(starter)
										return (
											<Panel as="li" className={cardClassName} key={starter.id} radius={18} tone="line">
												<ArticleLink
													className="group flex items-center gap-4 px-5 py-4 sm:px-6 sm:py-5"
													href={uncheckedRoute(
														starter.id === "displays" ? "/display-guides" : `/docs/guides/${starter.id}`,
													)}
												>
													<span className="min-w-0 flex-1">
														<span className="block text-[1.1rem] leading-tight font-extrabold text-navy transition-colors group-hover:text-teal-ink group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">
															{starter.title}
														</span>
														<span className="mt-1 block text-[0.88rem] leading-snug text-navy-soft transition-colors group-hover:text-navy">
															{starter.description}
														</span>
														{meta && <span className="hand mt-1 block text-[0.82rem] text-navy-soft">{meta}</span>}
														{starter.id === "displays" && (
															<span className="mt-1 block text-[0.82rem] text-navy-soft">
																{DISPLAY_STARTERS.map(d => `${d.title} · ${d.hours}h · ${d.level}`).join("   ")}
															</span>
														)}
													</span>
													<IconArrowRight className="shrink-0 text-xl text-navy-faint transition-[color,transform] duration-200 group-hover:translate-x-1 group-hover:text-teal-ink group-active:translate-x-1.5 group-active:text-teal-dark" />
												</ArticleLink>
											</Panel>
										)
									})}
						</ul>
					</section>
				))}
			</div>

			<p className="hand py-10 text-center text-[0.86rem] text-navy-soft">
				Made your own project instead? The{" "}
				<Link
					className="font-semibold text-sky-ink underline decoration-dashed underline-offset-4 transition-colors hover:text-navy"
					href="/docs/submitting"
				>
					submission checklist
				</Link>{" "}
				is the same for every week.
			</p>
		</div>
	)
}
