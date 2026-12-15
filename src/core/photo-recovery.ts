import type { PhotoIssue } from "./types";

const reasons: Record<PhotoIssue, string> = {
  budget: "I can't read photos right now because today's photo allowance is used up.",
  reader: "I received the attachment, but I can't read photos right now.",
  unreadable: "I couldn't read that photo reliably.",
  format: "I couldn't read the image format in that attachment.",
  size: "The attachment was too large to read.",
  download: "I couldn't retrieve that attachment.",
};

export function photoRecovery(issue: PhotoIssue, lookup: boolean) {
  return reasons[issue] + " Nothing was added from that photo." +
    (lookup ? " You can send the gift name or model instead, such as “It’s Hasbro Operation.”" : " You can try another photo later.");
}

export function nameAfterPhoto(text: string): string | undefined {
  const clean = text.trim().replace(/[’‘]/g, "'");
  const supplied = clean.match(/^(?:it(?:'s| is)|the (?:gift|product|model|name) is|i (?:bought|got)|look up|add)\s+(?:the |an? )?(.+)$/i);
  const name = (supplied?.[1] ?? clean).replace(/[.!]+$/, "").trim();
  if (!/^[\p{L}\d][\p{L}\d &'.()–-]{1,79}$/u.test(name) || /\d{7,}/.test(name) ||
      /\b(?:why|what|how|can|could|can't|cannot|you|i|it|please|fine|thanks|broken|frustrating|frustrated|ridiculous|useless|again|help|failed|doesn't|don't|not|sorry|okay|that|this|sure|yes|no|picture|photo|box|working|unclear)\b/i.test(name)) return;
  const looksNamed = /^(?=.*[a-z])(?=.*[A-Z])/.test(name) || /^(?=.*[a-z])(?=.*\d)[\w-]+$/i.test(name) || /^\d{2}-\d{5,6}$/.test(name);
  if (supplied || looksNamed || /^(?:hasbro|mattel|vtech|lego|fisher[- ]price|logitech) [a-z]/i.test(name)) return name;
}
