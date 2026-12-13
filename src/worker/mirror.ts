// Public activity feed vocabulary. The feed can ONLY ever contain these generic lines: there is no free-text path
// from a user's message, gift, photo or number to the public endpoint. Everything is an allowlisted key.
export const MIRROR_KINDS = {
  conversation_started: { side: "parent", text: "Started a conversation" },
  photo_received: { side: "parent", text: "Sent a photo of a gift box" },
  message_received: { side: "parent", text: "Sent a message" },
  command_received: { side: "parent", text: "Asked about their list" },
  requirement_identified: { side: "service", text: "Identified what the gift needs from the box" },
  lookup_confirmed: { side: "service", text: "Checked the maker's page and confirmed what the gift needs" },
  lookup_estimated: { side: "service", text: "Found an online hint but could not confirm it on the page" },
  lookup_not_found: { side: "service", text: "Looked online and found nothing reliable, so it asked" },
  clarification_requested: { side: "service", text: "Asked a short clarifying question" },
  photo_unreadable: { side: "service", text: "Could not read the photo and asked for another" },
  list_updated: { side: "service", text: "Updated the shopping list or plan" },
  list_viewed: { side: "service", text: "Showed the list, shopping or tonight plan" },
  check_completed: { side: "service", text: "Verified a gift against the maker's page in an isolated sandbox" },
  check_inconclusive: { side: "service", text: "Ran a sandbox check that left the list unchanged" },
  reply_sent: { side: "service", text: "Replied" },
} as const;
export type MirrorKind = keyof typeof MIRROR_KINDS;
export const isMirrorKind = (k: string): k is MirrorKind => Object.prototype.hasOwnProperty.call(MIRROR_KINDS, k);

export interface PublicTurn { at: string; side: "parent" | "service"; text: string }
