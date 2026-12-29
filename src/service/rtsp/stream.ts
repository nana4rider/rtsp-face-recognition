import env from "@/env";
import logger from "@/logger";
import { createJpegFrameParser } from "@/util/imageUtil";
import { spawn } from "node:child_process";

export default class PersistentRtspStream {
  private child: ReturnType<typeof spawn> | undefined;
  private restartTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(private readonly onFrame: (frame: Buffer) => void) {}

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
    void this.readJpegFrames(child.stdout, (frame) => {
      if (this.child !== child || this.stopped) return;
      this.onFrame(frame);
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

  private async readJpegFrames(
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
}
