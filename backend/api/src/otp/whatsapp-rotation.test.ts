import { test } from "node:test";
import assert from "node:assert/strict";
import { sendFailingOver } from "./whatsapp-rotation";

const run = async (answers: Array<[number, string?]>) => {
  const used: string[] = [];
  const result = await sendFailingOver(["a", "b", "c"].slice(0, answers.length), async (id, i) => {
    used.push(id);
    return { response: { status: answers[i]![0] }, payload: { error: answers[i]![1] } };
  });
  return { used, status: result.response.status };
};

test("moves to the next device only when nothing was sent", async () => {
  assert.deepEqual(await run([[503, "device_not_connected"], [202]]), { used: ["a", "b"], status: 202 });
  assert.deepEqual(await run([[503, "delivery_already_submitted"], [202]]), { used: ["a"], status: 503 });
  assert.deepEqual(await run([[502, "send_failed"], [202]]), { used: ["a"], status: 502 });
  assert.deepEqual(await run([[503, "device_not_connected"], [503, "device_not_connected"]]), { used: ["a", "b"], status: 503 });
});
