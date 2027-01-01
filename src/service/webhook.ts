import env from "@/env";
import logger from "@/logger";
import type { JsonValue } from "type-fest";

export default async function sendWebhook(
  type: string,
  data: JsonValue,
): Promise<void> {
  try {
    const response = await fetch(env.WEBHOOK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type,
        occurredAt: new Date().toISOString(),
        data,
      }),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
  } catch (err) {
    logger.warn("[Webhook] Request failed:", err);
  }
}
