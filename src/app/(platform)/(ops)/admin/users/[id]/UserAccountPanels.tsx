import { ExtensionForm } from "@/app/components/forms/ExtensionForm"
import { Panel } from "@/app/components/ui"
import { UserFlagsButton } from "./UserFlagsButton"
import { WeekExtensionForm, type WeekExtensionOption } from "./WeekExtensionForm"

export function UserModerationPanel({ fraudFlagged, userId }: { fraudFlagged: boolean; userId: string }) {
	return (
		<Panel title="Moderation">
			<div className="hl-row">
				<UserFlagsButton fraudFlagged={fraudFlagged} userId={userId} />
			</div>
		</Panel>
	)
}

export function UserExtensionPanels({
	extensionUntil,
	options,
	userId,
}: {
	extensionUntil: Date | null
	options: WeekExtensionOption[]
	userId: string
}) {
	return (
		<>
			<Panel title="Extension">
				<p className="hl-hint" style={{ marginTop: 0 }}>
					Covers every project they own: passed weeks take journal entries again, and work can be submitted past a
					global close. For one project only, use its row on the Projects tab; for one week, including a week with no
					project yet, use the week extension below.
				</p>
				<ExtensionForm current={extensionUntil?.toISOString() ?? null} target={{ kind: "user", userId }} />
			</Panel>
			<Panel title="Week extension">
				<p className="hl-hint" style={{ marginTop: 0 }}>
					Give one week more time, including a week they have not started and so have no project row for. The extension
					stays on the week and covers its project once they begin it.
				</p>
				<WeekExtensionForm options={options} userId={userId} />
			</Panel>
		</>
	)
}
