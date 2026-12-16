import { contactAddress } from "../../shared/contact-address";
import { LOCAL_ONLY } from "../../shared/local-only";
import { isOwnerOrAdmin, type SessionState } from "./session";

export interface DevsContactFacts {
  session: SessionState | null;
  profileEmail: string | undefined;
  team: boolean;
  usageData: boolean;
}

/** What the store alone decides: false means no one is asked, whoever the session is. */
export function mayAskDevsEmail({ profileEmail, team, usageData }: Omit<DevsContactFacts, "session">): boolean {
  // Local-only fork: there is no @devs, so no one is asked for an address to send a report with.
  return !LOCAL_ONLY && !team && usageData && !contactAddress(profileEmail);
}

export function asksDevsEmail({ session, ...facts }: DevsContactFacts): boolean {
  if (!mayAskDevsEmail(facts) || !isOwnerOrAdmin(session)) return false;
  return session?.kind !== "session" || !contactAddress(session.email);
}
