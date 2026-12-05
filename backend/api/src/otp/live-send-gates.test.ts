import test from "node:test";
import assert from "node:assert/strict";
import { isEmailCustomerSendEnabled } from "./live-send-gates";

test("email customer live sending is closed unless explicitly enabled", () => {
  assert.equal(isEmailCustomerSendEnabled({}), false);
  assert.equal(isEmailCustomerSendEnabled({ EMAIL_CUSTOMER_SEND_ENABLED: "false" }), false);
  assert.equal(isEmailCustomerSendEnabled({ EMAIL_CUSTOMER_SEND_ENABLED: "TRUE" }), false);
  assert.equal(isEmailCustomerSendEnabled({ EMAIL_CUSTOMER_SEND_ENABLED: "true" }), true);
});
