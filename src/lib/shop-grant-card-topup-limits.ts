// The most prize-card changes one run makes. A plain module with no imports, so the admin panel can read the same numbers the run enforces.

/**
 * Most top-ups one run sends. The rest wait for the next run, so one bad run cannot move the whole balance. Ten keeps an admin-triggered run inside Cloudflare's 100-second ceiling: each send is several HCB calls.
 */
export const SHOP_TOP_UP_RUN_CAP = 10

/** Most lock updates one run makes. Each is one HCB call, and setting the same list again changes nothing, so a run that stops early loses nothing. */
export const SHOP_LOCK_UPDATE_RUN_CAP = 25
