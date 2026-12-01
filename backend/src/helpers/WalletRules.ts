// Zap Komunick: client wallet rules (docs/PRD.md, RF-003)

export interface WalletAssignmentInput {
  enabled: boolean;
  isGroup: boolean;
  companyId: number;
  walletUserId?: number | null;
  // company of the wallet owner, null when the user no longer exists
  ownerCompanyId?: number | null;
  // the wallet owner's account is disabled (RF-035)
  ownerDisabled?: boolean;
  ownerQueueIds: number[];
  connectionQueueIds: number[];
}

export interface WalletAssignment {
  userId: number;
  queueId: number | null;
}

/**
 * Decides to whom a new or reopened ticket goes when the contact has a wallet
 * owner. Returns null when the ticket must follow the normal flow.
 */
export function resolveWalletAssignment(
  input: WalletAssignmentInput
): WalletAssignment | null {
  if (!input.enabled || input.isGroup || !input.walletUserId) {
    return null;
  }

  if (!input.ownerCompanyId || input.ownerCompanyId !== input.companyId) {
    return null;
  }

  // a disabled owner cannot answer: the ticket follows the normal flow
  if (input.ownerDisabled) {
    return null;
  }

  const queueId =
    input.ownerQueueIds.find(id => input.connectionQueueIds.includes(id)) ??
    null;
  if (
    queueId === null &&
    (input.ownerQueueIds.length > 0 || input.connectionQueueIds.length > 0)
  ) {
    return null;
  }

  return { userId: input.walletUserId, queueId };
}
