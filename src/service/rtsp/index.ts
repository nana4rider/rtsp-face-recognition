import env from "@/env";
import logger from "@/logger";
import { decodeMotionFrame, hasMotion } from "@/service/rtsp/motion";
import recognizeFromStream from "@/service/rtsp/recognition-session";
import PersistentRtspStream from "@/service/rtsp/stream";
import triggerWebhook from "@/service/webhook";
import waitForInterval from "@/util/waitForInterval";

let activeRecognition: Promise<void> | undefined;
let lastRecognitionStartedAt: number | undefined;
let stream: PersistentRtspStream | undefined;
let latestFrame: Buffer | undefined;
let motionController: AbortController | undefined;

export function startStream(): void {
  if (stream) return;
  latestFrame = undefined;
  stream = new PersistentRtspStream((frame) => {
    latestFrame = frame;
  });
  stream.start();
  motionController = new AbortController();
  void monitorMotion(motionController.signal).catch((err: unknown) => {
    logger.error("[Motion] Detection failed:", err);
  });
}

export async function stopStream(): Promise<void> {
  const current = stream;
  stream = undefined;
  latestFrame = undefined;
  lastRecognitionStartedAt = undefined;
  motionController?.abort();
  motionController = undefined;
  if (current) await current.stop();
}

export function startFaceRecognition(): Promise<void> | undefined {
  if (!canStartFaceRecognition()) return undefined;
  lastRecognitionStartedAt = Date.now();
  logger.info("[RTSP] Recognition started");
  activeRecognition = recognizeFromStream(() => latestFrame).finally(() => {
    activeRecognition = undefined;
  });
  return activeRecognition;
}

function canStartFaceRecognition(): boolean {
  return (
    !activeRecognition &&
    (env.RECOGNITION_WINDOW <= 0 ||
      lastRecognitionStartedAt === undefined ||
      Date.now() - lastRecognitionStartedAt >= env.RECOGNITION_WINDOW)
  );
}

async function monitorMotion(signal: AbortSignal): Promise<void> {
  let previousPixels: Awaited<ReturnType<typeof decodeMotionFrame>> | undefined;
  let previousFrame: Buffer | undefined;

  while (!signal.aborted) {
    const interval = waitForInterval(env.MOTION_CHECK_INTERVAL, signal);
    if (!canStartFaceRecognition()) {
      previousPixels = undefined;
      previousFrame = undefined;
      await interval;
      continue;
    }

    const frame = latestFrame;
    if (!frame || frame === previousFrame) {
      await interval;
      continue;
    }
    previousFrame = frame;

    let pixels: Awaited<ReturnType<typeof decodeMotionFrame>>;
    try {
      pixels = await decodeMotionFrame(frame);
    } catch (err) {
      logger.warn("[Motion] Failed to decode frame:", err);
      previousPixels = undefined;
      await interval;
      continue;
    }

    if (signal.aborted) return;
    if (previousPixels && hasMotion(previousPixels, pixels)) {
      previousPixels = undefined;
      void triggerWebhook({ type: "motion" });
      const recognition = startFaceRecognition();
      void recognition?.catch((err: unknown) => {
        logger.error("[RTSP] Face recognition failed:", err);
      });
      await interval;
      continue;
    }

    previousPixels = pixels;
    await interval;
  }
}
