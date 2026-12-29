import env from "@/env";
import logger from "@/logger";
import detectFace from "@/service/face/detect";
import type { RecognizeResult } from "@/service/face/recognize";
import recognizeFace from "@/service/face/recognize";
import { decodeMotionFrame, hasMotion } from "@/service/motion";
import triggerWebhook from "@/service/webhook";
import { composeImages, createJpegFrameParser } from "@/util/imageUtil";
import dayjs from "dayjs";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

let activeRecognition: Promise<void> | undefined;
let lastRecognitionStartedAt: number | undefined;
let stream: PersistentRtspStream | undefined;
let latestFrame: Buffer | undefined;
let motionController: AbortController | undefined;

export function startStream(): void {
  if (stream) return;
  latestFrame = undefined;
  stream = new PersistentRtspStream();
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
  motionController?.abort();
  motionController = undefined;
  if (current) await current.stop();
}

export function startFaceRecognition(): Promise<void> | undefined {
  if (!canStartFaceRecognition()) return undefined;
  const now = Date.now();
  lastRecognitionStartedAt = now;
  logger.info("[RTSP] Recognition started");
  activeRecognition = recognizeFromStream().finally(() => {
    activeRecognition = undefined;
  });
  return activeRecognition;
}

function canStartFaceRecognition(): boolean {
  return (
    !activeRecognition &&
    (env.RECOGNITION_COOLDOWN <= 0 ||
      lastRecognitionStartedAt === undefined ||
      Date.now() - lastRecognitionStartedAt >= env.RECOGNITION_COOLDOWN)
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
      logger.info("[Motion] Detected");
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

function waitForInterval(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function recognizeFromStream() {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, env.RECOGNITION_TIMEOUT);
  try {
    await processFrames(controller.signal);
  } catch (err) {
    if (!controller.signal.aborted) throw err;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    if (timedOut) logger.info("[RTSP] Recognition timed out");
  }
}

class PersistentRtspStream {
  private child: ReturnType<typeof spawn> | undefined;
  private restartTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  start() {
    logger.info("[RTSP] Connecting");
    const ffmpegArgs = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-rtsp_transport",
      "tcp",
      "-fflags",
      "nobuffer",
      "-flags",
      "low_delay",
      "-i",
      env.RTSP_URL,
      "-an",
    ];
    if (
      env.RTSP_CROP_START_X !== undefined &&
      env.RTSP_CROP_START_Y !== undefined &&
      env.RTSP_CROP_END_X !== undefined &&
      env.RTSP_CROP_END_Y !== undefined
    ) {
      const startX = env.RTSP_CROP_START_X;
      const startY = env.RTSP_CROP_START_Y;
      const endX = env.RTSP_CROP_END_X;
      const endY = env.RTSP_CROP_END_Y;
      ffmpegArgs.push(
        "-vf",
        `crop=${endX - startX}:${endY - startY}:${startX}:${startY}`,
      );
    }
    ffmpegArgs.push(
      "-fps_mode",
      "passthrough",
      "-f",
      "image2pipe",
      "-vcodec",
      "mjpeg",
      "-q:v",
      env.FFMPEG_JPEG_QUALITY.toString(),
      "pipe:1",
    );
    const child = spawn("ffmpeg", ffmpegArgs, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.stderr?.resume();
    void readJpegFrames(child.stdout, (frame) => {
      if (this.child !== child || this.stopped) return;
      latestFrame = frame;
    });
    child.on("error", (err) => {
      if (this.child !== child || this.stopped) return;
      logger.error("[RTSP] FFmpeg failed:", err);
    });
    child.on("close", (code) => {
      if (this.child !== child) return;
      this.child = undefined;
      if (this.stopped) return;
      if (code !== 0) logger.warn(`[RTSP] FFmpeg exited with code ${code}`);
      this.scheduleRestart();
    });
  }

  async stop() {
    this.stopped = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const child = this.child;
    if (!child) return;
    if (child.exitCode !== null) {
      this.child = undefined;
      return;
    }
    await new Promise<void>((resolve) => {
      const forceKill = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
        this.child = undefined;
        resolve();
      }, 2_000);
      child.once("close", () => {
        clearTimeout(forceKill);
        resolve();
      });
      child.kill("SIGTERM");
      forceKill.unref();
    });
  }

  private scheduleRestart() {
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      this.start();
    }, 2_000);
    this.restartTimer.unref();
  }
}

async function processFrames(signal: AbortSignal) {
  const debugSnapshot = await createDebugSnapshot();
  const startedAt = performance.now();
  const faceImageBuffers: Buffer[] = [];
  let retryCount = 0;
  let detectWebhookSent = false;
  let previousFrame: Buffer | undefined;
  const waitForMinimumInterval = (milliseconds: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, milliseconds);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
  while (!signal.aborted) {
    const frameInterval = waitForMinimumInterval(env.RTSP_FRAME_INTERVAL);
    const imageBuffer = latestFrame;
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
      void triggerWebhook({
        type: "detect",
        image: imageBuffer.toString("base64"),
      });
    }

    const recognitionInterval = waitForMinimumInterval(
      env.RECOGNITION_RETRY_INTERVAL,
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
      await triggerWebhook({
        type: "recognition",
        result,
        duration,
        retryCount,
      });
      return;
    }

    if (result?.status !== "below_threshold") {
      retryCount++;
      if (retryCount > env.RECOGNITION_MAX_RETRIES) return;
    }
    faceImageBuffers.length = 0;
    await recognitionInterval;
  }
}

async function readJpegFrames(
  stream: NodeJS.ReadableStream,
  onFrame: (frame: Buffer) => void,
) {
  const parser = createJpegFrameParser();
  try {
    for await (const chunk of stream) {
      for (const frame of parser.push(chunk as Uint8Array)) {
        logger.silly(`[RTSP] Frame received: ${frame.length} bytes`);
        onFrame(frame);
      }
    }
  } catch (err) {
    logger.warn("[RTSP] Stream reading failed:", err);
  }
}

interface DebugSnapshot {
  write(imageBuffer: Buffer, suffix: string): Promise<void>;
}

async function createDebugSnapshot(): Promise<DebugSnapshot | undefined> {
  if (!logger.isDebugEnabled()) return undefined;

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
