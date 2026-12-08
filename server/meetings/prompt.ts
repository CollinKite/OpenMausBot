// What a bot is told about meeting notes when it can't take them here: without a cloud computer it gets no meeting tools,
// so without this line it can't say why a meeting link does nothing.

import { LOCAL_ONLY } from "../../shared/local-only.ts";

const MEETINGS_BOAT_FIX = "Meeting notes run on a cloud computer, and none is set up here. Add a Boat key in Settings → Desktops & browser";

/** Why meeting notes can't start here, and the way to fix it. Local-only fork: no MausBot Cloud upsell. */
export const MEETINGS_NEED_CLOUD_COMPUTER = LOCAL_ONLY ? `${MEETINGS_BOAT_FIX}.` : `${MEETINGS_BOAT_FIX}, or use MausBot Cloud.`;

/** The system prompt part for a bot with the agents tools on a server with no cloud computer; nothing otherwise. */
export function meetingsUnavailablePrompt({ agentsTools, cloudComputer }: { agentsTools: boolean; cloudComputer: boolean }): string {
  if (!agentsTools || cloudComputer) return "";
  return ` You have no meeting tools here, so you can't join meetings to take notes. When the person asks you to join one or sends a meeting link, tell them in one line: ${MEETINGS_NEED_CLOUD_COMPUTER}`;
}
