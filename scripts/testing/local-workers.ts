// Local-only fork: run test files side by side unless a count is given. Upstream runs one at a time to spare a laptop
// in use; here the suite mostly runs unattended. Imported first in vite.config.ts, because host-timeout.ts reads it too.
import { availableParallelism } from "node:os";

process.env.OMB_VITEST_WORKERS ||= process.env.CI ? "1" : String(Math.max(1, Math.floor(availableParallelism() * 0.6)));
