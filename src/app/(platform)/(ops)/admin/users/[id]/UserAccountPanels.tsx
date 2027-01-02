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

export function UserExtensionPanels({ options, userId }: { options: WeekExtensionOption[]; userId: string }) {
	return (
		<Panel title="Week extension">
			<p className="hl-hint" style={{ marginTop: 0 }}>
				Gives the project for one week more time to add hours and submit. Past the design deadline, a design week needs
				a project that is still open. You can also extend a project from its row on the Projects tab.
			</p>
			<WeekExtensionForm options={options} userId={userId} />
		</Panel>
	)
}
