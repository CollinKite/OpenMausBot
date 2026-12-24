import { DEVS_REPORT_PATH } from "../drivers/agents-devs-tools.ts";
import { PASS } from "../routes/table.ts";
import type { DevsReportContext, createDevsReports } from "./devs-reports.ts";

/** The host the server calls, whether upstream's sender or this fork's inert stand-in. */
type DevsReports = ReturnType<typeof createDevsReports>;

export const DEVS_REPORTS_OFF_ERROR = "Bug reports to the MausBot team are turned off in this build. Nothing was sent.";

export function noDevsReports(): DevsReports {
  return {
    note: () => "",
    forget() {},
    async internal(ctx: DevsReportContext): Promise<typeof PASS | void> {
      if (ctx.path !== DEVS_REPORT_PATH) return PASS;
      return ctx.json(ctx.res, 410, { error: DEVS_REPORTS_OFF_ERROR });
    },
    tick() {},
    idle: async () => {},
    stop() {},
  };
}
