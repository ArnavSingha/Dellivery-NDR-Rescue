import type { NdrReasonCode, TmsOperationType } from "@prisma/client";

export interface BrandPolicyFlags {
  allowPrepaidSwitch: boolean;
  allowAddressUpdate: boolean;
  allowDiscounts: boolean;
  allowRefundPromises: boolean;
  allowFreeDelivery: boolean;
  maxReminders: number;
  maxReattemptDaysAhead: number;
  opsContactText: string;
}

export const DEFAULT_BRAND_POLICY: BrandPolicyFlags = {
  allowPrepaidSwitch: true,
  allowAddressUpdate: true,
  allowDiscounts: false,
  allowRefundPromises: false,
  allowFreeDelivery: false,
  maxReminders: 1,
  maxReattemptDaysAhead: 3,
  opsContactText: "Our operations team will reach out to assist you.",
};

const ALLOWED_OPERATIONS_BY_REASON: Record<
  NdrReasonCode,
  ReadonlySet<TmsOperationType>
> = {
  CUSTOMER_NOT_REACHABLE: new Set(["REATTEMPT", "ADDRESS_UPDATE", "OPT_OUT", "RTO"]),
  ADDRESS_ISSUE: new Set(["ADDRESS_UPDATE", "REATTEMPT", "OPT_OUT", "RTO"]),
  FUTURE_DELIVERY_REQUESTED: new Set(["REATTEMPT", "OPT_OUT", "RTO"]),
  CUSTOMER_REFUSED: new Set(["RTO", "REATTEMPT", "OPT_OUT"]),
  COD_NOT_READY: new Set(["PAYMENT_MODE_PREPAID", "REATTEMPT", "RTO", "OPT_OUT"]),
};

export function isOperationAllowed(params: {
  reasonCode: NdrReasonCode;
  operationType: TmsOperationType;
  brandPolicy: BrandPolicyFlags;
}): { allowed: boolean; reason?: string } {
  const { reasonCode, operationType, brandPolicy } = params;
  const set = ALLOWED_OPERATIONS_BY_REASON[reasonCode];
  if (!set.has(operationType)) {
    return {
      allowed: false,
      reason: `Operation ${operationType} is not allowed for reason ${reasonCode}`,
    };
  }
  if (
    operationType === "PAYMENT_MODE_PREPAID" &&
    !brandPolicy.allowPrepaidSwitch
  ) {
    return { allowed: false, reason: "Prepaid switch disabled for brand" };
  }
  if (operationType === "ADDRESS_UPDATE" && !brandPolicy.allowAddressUpdate) {
    return { allowed: false, reason: "Address update disabled for brand" };
  }
  return { allowed: true };
}
