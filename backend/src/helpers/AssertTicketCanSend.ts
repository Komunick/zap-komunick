import AppError from "../errors/AppError";

// Zap Komunick: manual sends and edits share the same ticket state guard.
export default function assertTicketCanSend(ticket: { status: string }): void {
  if (ticket.status === "paused" || ticket.status === "closed") {
    throw new AppError("ERR_TICKET_SEND_BLOCKED", 409);
  }
}
