import { ok } from "@/lib/api"
import { listGrantCardExports } from "@/lib/grant-card-export"
import { withPermission } from "@/lib/guards"
import { Permission } from "@/lib/permissions"

export const dynamic = "force-dynamic"

/** The most recent import files, for the generated history. Creating one is the `createExport` RPC procedure; the grants page reads this list server-side, and the route stays for the history read's own sake. */
export const GET = withPermission(Permission.MANAGE_CREDIT, async () => ok(await listGrantCardExports(20)))
