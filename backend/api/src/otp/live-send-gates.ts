/** Customer live delivery is opt-in per channel and stays closed by default. */
export function isEmailCustomerSendEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.EMAIL_CUSTOMER_SEND_ENABLED === "true";
}
