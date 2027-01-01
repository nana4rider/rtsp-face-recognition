import env from "@/env";
import logger from "@/logger";
import detectFace from "@/service/face/detect";
import type { RecognizeResult } from "@/service/face/recognize";
import recognizeFace from "@/service/face/recognize";
import sendWebhook from "@/service/webhook";
import { composeImages } from "@/util/imageUtil";
import waitForInterval from "@/util/waitForInterval";
import dayjs from "dayjs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export function getRecognitionRetryInterval(retryCount: number): number {
  return (
    env.RECOGNITION_RETRY_INTERVAL +
    env.RECOGNITION_RETRY_INTERVAL_STEP * retryCount
  );
}

export default async function recognizeFromStream(
  getLatestFrame: () => Buffer | undefined,
) {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, env.RECOGNITION_WINDOW);
  try {
    await processFrames(getLatestFrame, controller.signal);
  } catch (err) {
    if (!controller.signal.aborted) throw err;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    if (timedOut) logger.info("[RTSP] Recognition timed out");
  }
}

async function processFrames(
  getLatestFrame: () => Buffer | undefined,
  signal: AbortSignal,
) {
  const debugSnapshot = await createDebugSnapshot();
  const startedAt = performance.now();
  const faceImageBuffers: Buffer[] = [];
  let retryCount = 0;
  let detectWebhookSent = false;
  let previousFrame: Buffer | undefined;

  while (!signal.aborted) {
    const frameInterval = waitForInterval(env.RTSP_FRAME_INTERVAL, signal);
    const imageBuffer = getLatestFrame();
    if (!imageBuffer || imageBuffer === previousFrame) {
      await frameInterval;
      continue;
    }
    previousFrame = imageBuffer;
    if (faceImageBuffers.length >= env.RECOGNITION_FACE_COUNT) continue;

    logger.debug("[RTSP] Processing frame");
    const faceBuffer = await detectFace(imageBuffer);
    void debugSnapshot?.write(imageBuffer, faceBuffer ? "success" : "failure");
    if (!faceBuffer) {
      await frameInterval;
      continue;
    }
    faceImageBuffers.push(faceBuffer);
    logger.info(`[RTSP] ${faceImageBuffers.length} faces detected.`);

    if (faceImageBuffers.length !== env.RECOGNITION_FACE_COUNT) continue;
    if (!detectWebhookSent) {
      detectWebhookSent = true;
      void sendWebhook("face.detected", {
        image: {
          mimeType: "image/jpeg",
          base64: imageBuffer.toString("base64"),
        },
      });
    }

    const recognitionInterval = waitForInterval(
      getRecognitionRetryInterval(retryCount),
      signal,
    );
    const composite = await composeImages(faceImageBuffers);
    let result: RecognizeResult | undefined;
    try {
      result = await recognizeFace(composite);
    } catch (err) {
      logger.warn("[Recognition] Failed:", err);
    }
    void debugSnapshot?.write(
      composite,
      `recognize_${result?.status ?? "error"}`,
    );
    const duration = Math.round(performance.now() - startedAt);
    if (result?.status === "matched") {
      await sendWebhook("face.recognized", {
        userId: result.userId,
        similarity: result.similarity,
        durationMs: duration,
        retryCount,
      });
      return;
    }

    // NOTE: 閾値未満は本人である可能性が非常に高いので、リトライ回数を増やさない(待機時間も増えない)。
    if (result?.status !== "below_threshold") {
      retryCount++;
      if (retryCount > env.RECOGNITION_MAX_RETRIES) return;
    }
    faceImageBuffers.length = 0;
    await recognitionInterval;
  }
}

interface DebugSnapshot {
  write(imageBuffer: Buffer, suffix: string): Promise<void>;
}

async function createDebugSnapshot(): Promise<DebugSnapshot | undefined> {
  if (!env.DEBUG_SNAPSHOT_ENABLED) return undefined;

  const dir = path.join("snapshot", dayjs().format("YYYYMMDD_HHmmss"));
  await mkdir(dir, { recursive: true });
  return {
    async write(imageBuffer, suffix) {
      const timestamp = dayjs().format("YYYYMMDD_HHmmss_SSS");
      await writeFile(
        path.join(dir, `${timestamp}_${suffix}.jpg`),
        imageBuffer,
      );
    },
  };
}
