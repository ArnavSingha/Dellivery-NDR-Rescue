import type { ConversationStatus } from "@prisma/client";

export class InvalidStateTransitionError extends Error {
  constructor(from: ConversationStatus, to: ConversationStatus) {
    super(`Invalid conversation state transition: ${from} -> ${to}`);
    this.name = "InvalidStateTransitionError";
  }
}

export const TERMINAL_STATES: ReadonlySet<ConversationStatus> = new Set([
  "RESOLVED",
  "RTO_CONFIRMED",
  "OPTED_OUT",
  "CLOSED",
]);

const ALLOWED_TRANSITIONS: Record<
  ConversationStatus,
  ReadonlySet<ConversationStatus>
> = {
  INITIATED: new Set(["WAITING_FOR_CUSTOMER", "OPTED_OUT", "HUMAN_HANDOFF"]),
  WAITING_FOR_CUSTOMER: new Set([
    "WAITING_FOR_CUSTOMER",
    "COLLECTING_DETAILS",
    "VALIDATING_DETAILS",
    "AWAITING_CONFIRMATION",
    "WRITE_PENDING",
    "OPTED_OUT",
    "HUMAN_HANDOFF",
    "CLOSED",
  ]),
  COLLECTING_DETAILS: new Set([
    "COLLECTING_DETAILS",
    "VALIDATING_DETAILS",
    "AWAITING_CONFIRMATION",
    "WRITE_PENDING",
    "OPTED_OUT",
    "HUMAN_HANDOFF",
    "CLOSED",
  ]),
  VALIDATING_DETAILS: new Set([
    "COLLECTING_DETAILS",
    "AWAITING_CONFIRMATION",
    "WRITE_PENDING",
    "OPTED_OUT",
    "HUMAN_HANDOFF",
    "CLOSED",
  ]),
  AWAITING_CONFIRMATION: new Set([
    "AWAITING_CONFIRMATION",
    "WAITING_FOR_CUSTOMER",
    "COLLECTING_DETAILS",
    "WRITE_PENDING",
    "OPTED_OUT",
    "HUMAN_HANDOFF",
    "CLOSED",
  ]),
  WRITE_PENDING: new Set([
    "RESOLVED",
    "RTO_CONFIRMED",
    "OPTED_OUT",
    "HUMAN_HANDOFF",
  ]),
  HUMAN_HANDOFF: new Set([
    "HUMAN_HANDOFF",
    "WAITING_FOR_CUSTOMER",
    "RESOLVED",
    "CLOSED",
    "OPTED_OUT",
  ]),
  RESOLVED: new Set(),
  RTO_CONFIRMED: new Set(),
  OPTED_OUT: new Set(),
  CLOSED: new Set(),
};

export function canTransitionState(
  from: ConversationStatus,
  to: ConversationStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].has(to);
}

export function assertValidTransition(
  from: ConversationStatus,
  to: ConversationStatus,
): void {
  if (!canTransitionState(from, to)) {
    throw new InvalidStateTransitionError(from, to);
  }
}

export function isTerminalState(status: ConversationStatus): boolean {
  return TERMINAL_STATES.has(status);
}
