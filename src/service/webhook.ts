import env from "@/env";
import logger from "@/logger";
import type { JsonValue } from "type-fest";

export default async function triggerWebhook(
  payload: JsonValue,
): Promise<void> {
  try {
    const response = await fetch(env.WEBHOOK, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
  } catch (err) {
    logger.warn("[Webhook] Request failed:", err);
  }
}
