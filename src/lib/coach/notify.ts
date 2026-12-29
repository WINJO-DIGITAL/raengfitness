import { groupClass } from "@/content/classes";
import { paymentMethods } from "@/content/payments";
import { formatAddressLines } from "@/content/site";
import { formatPence } from "./money";
import { formatLongDate } from "./time";
import type { BookingRequest } from "./types";

/**
 * The message the coach sends after deciding a request. The site doesn't
 * email clients itself: Alex sends this from his own email (a prefilled
 * mailto: link) or copies it into a text or Instagram message, then marks the
 * request as told. So nothing ever tells someone they're booked before Alex
 * has confirmed it.
 */
export function decisionMessage(request: Pick<BookingRequest, "name" | "status" | "summary" | "service" | "decision_note">, booked?: string, pack?: string): { subject: string; body: string } {
  const first = request.name.trim().split(/\s+/)[0] || "there";
  const venue = formatAddressLines().join(", ");
  const greeting = `Hi ${first},`;
  if (request.status === "confirmed") {
    const content = [
      booked ? `You're booked in: ${booked}.` : `Your ${request.service.toLowerCase()} request is confirmed.`,
      booked ? `Where: ${venue}.` : "",
      booked && request.service.toLowerCase().includes("group") ? groupClass.payment : "",
      request.decision_note,
    ].filter(Boolean);
    if (pack && !booked) {
      const body = [greeting, "", pack, request.decision_note].filter((line, i) => i < 2 || line);
      return { subject: `Confirmed: ${request.service}`, body: [...body, "", "See you soon."].join("\n") };
    }
    return { subject: `Booked: ${request.service}`, body: [greeting, "", ...content, "", "See you there."].join("\n") };
  }
  const content = [
    `Thanks for your ${request.service.toLowerCase()} request (${request.summary}). I'm sorry, I can't confirm it this time.`,
    request.decision_note,
  ].filter(Boolean);
  return { subject: `Your ${request.service.toLowerCase()} request`, body: [greeting, "", ...content, "", "Message me if another time would work."].join("\n") };
}

/** What a package confirmation says: the sessions, price, start and how to pay (nothing to pay for a free one). */
export function packageLine(pack: { sessions: number; pricePence: number; purchasedOn: string }): string {
  const what = `${pack.sessions} one-to-one session${pack.sessions === 1 ? "" : "s"}`;
  const cost = pack.pricePence > 0 ? `, ${formatPence(pack.pricePence)}` : "";
  const pay = pack.pricePence > 0 ? ` Pay by ${paymentMethods.map((m) => m.label.toLowerCase()).join(" or ")}.` : "";
  return `Your 1:1 package is confirmed: ${what}${cost}, starting ${formatLongDate(pack.purchasedOn)}.${pay}`;
}

export function mailtoLink(email: string, message: { subject: string; body: string }): string {
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(message.subject)}&body=${encodeURIComponent(message.body)}`;
}
