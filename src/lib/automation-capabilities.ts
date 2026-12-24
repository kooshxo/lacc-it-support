const supportedAutomationJobTypes: readonly string[] = [
  "AD_ACCOUNT_CREATE",
  "EXCHANGE_MAILBOX_ENABLE",
  "IDFLOW_CARDHOLDER_CREATE",
  "IDFLOW_BADGE_PRINT",
  "EMPLOYEE_ONBOARDING",
];

const simulatedAutomationJobTypes: readonly string[] = [
  "AD_ACCOUNT_CREATE",
  "IDFLOW_CARDHOLDER_CREATE",
  "IDFLOW_BADGE_PRINT",
];

export function isSupportedAutomationJobType(jobType: string): boolean {
  return supportedAutomationJobTypes.includes(jobType);
}

export function isSimulatedAutomationJobType(jobType: string): boolean {
  return simulatedAutomationJobTypes.includes(jobType);
}

export function hasSimulatedAutomationSteps(jobType: string): boolean {
  return isSimulatedAutomationJobType(jobType) || jobType === "EMPLOYEE_ONBOARDING";
}
