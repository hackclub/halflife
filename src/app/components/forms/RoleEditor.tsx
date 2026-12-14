"use client"
import { Button, Callout } from "@/app/components/ui"
import { rpc, rpcResult } from "@/lib/rpc/client"
import { useAction } from "@/lib/use-action"

const ROLES = ["ADMIN", "REVIEWER", "FULFILLER", "AUDITOR", "TRUSTED"] as const

export function RoleEditor({ userId, current }: Readonly<{ userId: string; current: string[] }>) {
	const { busy, error, run } = useAction()

	function toggle(role: (typeof ROLES)[number], held: boolean) {
		void run(role, () =>
			rpcResult(() => (held ? rpc.admin.revokeRole({ id: userId, role }) : rpc.admin.grantRole({ id: userId, role }))),
		)
	}

	return (
		<div className="hl-stack hl-stack--tight">
			{error ? <Callout tone="danger">{error}</Callout> : null}
			<div className="hl-row">
				{ROLES.map(role => {
					const held = current.includes(role)
					return (
						<Button
							disabled={busy !== null}
							key={role}
							onClick={() => toggle(role, held)}
							variant={held ? "danger" : "default"}
						>
							{held ? `Remove ${role.toLowerCase()}` : `Grant ${role.toLowerCase()}`}
						</Button>
					)
				})}
			</div>
		</div>
	)
}
