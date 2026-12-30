/**
 * Connected, enabled devices, the one that sent least in the last hour first (then the longest idle),
 * so messages are spread across them and a dropped device falls out of the list.
 */
export const WA_ROTATION_SQL = `SELECT d.id FROM whatsapp_devices d
  LEFT JOIN LATERAL (
    SELECT count(*) AS sent, max(x.created_at) AS last_at FROM otp_deliveries x
     WHERE x.created_at > now() - interval '1 hour' AND x.routing_explanation->>'deviceId' = d.id::text
  ) u ON true
 WHERE d.provider_id = $1 AND d.state = 'connected' AND d.routing_eligible = true
 ORDER BY d.priority DESC, u.sent, u.last_at NULLS FIRST, d.created_at`;

/** The gateway refused before submitting anything to WhatsApp, so another device may safely try. */
export const neverSent = (status: number, payload: Record<string, unknown>): boolean => status === 503 && payload.error === "device_not_connected";

export async function sendFailingOver<T extends { response: { status: number }; payload: Record<string, unknown> }>(
  devices: string[], send: (deviceId: string, attempt: number) => Promise<T>,
): Promise<T> {
  for (let i = 0; ; i++) {
    const result = await send(devices[i]!, i);
    if (!neverSent(result.response.status, result.payload) || i + 1 >= devices.length) return result;
  }
}
