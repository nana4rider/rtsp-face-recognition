import env from "@/env";
import logger from "@/logger";
import detectFace from "@/service/face/detect";
import recognizeFace from "@/service/face/recognize";
import * as motionService from "@/service/rtsp/motion";
import { startFaceRecognition, startStream, stopStream } from "@/service/rtsp";
import sendWebhook from "@/service/webhook";
import * as imageUtil from "@/util/imageUtil";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { PassThrough } from "node:stream";
import type { Writable } from "type-fest";

const writableEnv: Writable<typeof env> = env;
const spawnMock = vi.mocked(spawn);

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("@/logger", () => ({
  default: {
    debug: vi.fn(),
    silly: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    isDebugEnabled: vi.fn(),
  },
}));
vi.mock("@/service/face/detect", () => ({ default: vi.fn() }));
vi.mock("@/service/face/recognize", () => ({ default: vi.fn() }));
vi.mock("@/service/webhook", () => ({ default: vi.fn() }));
vi.mock("@/util/imageUtil", async (importOriginal) => {
  const actual = await importOriginal<typeof imageUtil>();
  return {
    ...actual,
    composeImages: vi.fn(),
  };
});
vi.mock("node:fs/promises", () => ({
  mkdir: vi.fn(),
  writeFile: vi.fn(),
}));

class FakeChild {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  kill = vi.fn((_signal?: NodeJS.Signals) => {
    if (this.exitCode === null) this.close(0);
    return true;
  });
  private listeners = new Map<string, Array<(...args: never[]) => void>>();

  on(event: string, listener: (...args: never[]) => void) {
    const listeners = this.listeners.get(event) ?? [];
    listeners.push(listener);
    this.listeners.set(event, listeners);
    return this;
  }

  once(event: string, listener: (...args: never[]) => void) {
    const onceListener = (...args: never[]) => {
      const listeners = this.listeners.get(event) ?? [];
      this.listeners.set(
        event,
        listeners.filter((registered) => registered !== onceListener),
      );
      listener(...args);
    };
    return this.on(event, onceListener);
  }

  emit(event: string, ...args: never[]) {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
    return true;
  }

  close(code: number) {
    this.exitCode = code;
    this.stdout.end();
    queueMicrotask(() => this.emit("close", code as never));
  }
}

let child: FakeChild;

function jpeg(value: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from(value),
    Buffer.from([0xff, 0xd9]),
  ]);
}

function sendFrame(value: string) {
  child.stdout.write(jpeg(value));
}

function settleRecognition() {
  const recognition = startFaceRecognition();
  return { recognition };
}

function waitFor(assertion: () => void | Promise<void>) {
  return vi.waitFor(assertion, { interval: 1 });
}

function flushEventLoop() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

describe("startFaceRecognition (RTSP)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    writableEnv.RTSP_URL = "rtsp://camera.local/stream";
    writableEnv.RTSP_CROP_START_X = undefined;
    writableEnv.RTSP_CROP_START_Y = undefined;
    writableEnv.RTSP_CROP_END_X = undefined;
    writableEnv.RTSP_CROP_END_Y = undefined;
    writableEnv.FFMPEG_JPEG_QUALITY = 1;
    writableEnv.RECOGNITION_WINDOW = 10_000;
    writableEnv.RTSP_FRAME_INTERVAL = 1;
    writableEnv.RECOGNITION_RETRY_INTERVAL = 1;
    writableEnv.RECOGNITION_RETRY_INTERVAL_STEP = 1;
    writableEnv.RECOGNITION_FACE_COUNT = 1;
    writableEnv.RECOGNITION_MAX_RETRIES = 2;
    writableEnv.DEBUG_SNAPSHOT_ENABLED = false;
    writableEnv.MOTION_CHECK_INTERVAL = 1;
    writableEnv.MOTION_SAMPLE_INTERVAL = 4;
    writableEnv.MOTION_PIXEL_DIFF_THRESHOLD = 40;
    writableEnv.MOTION_CHANGED_PIXEL_PERCENT = 1;
    child = new FakeChild();
    spawnMock.mockReturnValue(child as never);
    vi.mocked(logger.isDebugEnabled).mockReturnValue(false);
    vi.mocked(detectFace).mockImplementation((image) =>
      Promise.resolve(Buffer.from(`face:${image.toString()}`)),
    );
    vi.mocked(recognizeFace).mockResolvedValue({ status: "not_found" });
    vi.mocked(imageUtil.composeImages).mockImplementation((images) =>
      Promise.resolve(Buffer.concat(images)),
    );
    vi.mocked(sendWebhook).mockResolvedValue(undefined);
    vi.mocked(mkdir).mockResolvedValue(undefined);
    vi.mocked(writeFile).mockResolvedValue(undefined);
    startStream();
  });

  afterEach(async () => {
    await stopStream();
  });

  test("FFmpegを起動し、RTSP URLをログに出さず認識結果を通知する", async () => {
    const result = {
      status: "matched" as const,
      userId: "person-1",
      similarity: 98,
    };
    vi.mocked(recognizeFace).mockResolvedValue(result);

    const { recognition } = settleRecognition();
    sendFrame("image-1");
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledOnce());
    await recognition;

    expect(spawnMock).toHaveBeenCalledWith(
      "ffmpeg",
      expect.arrayContaining([
        "-i",
        env.RTSP_URL,
        "-q:v",
        env.FFMPEG_JPEG_QUALITY.toString(),
        "-fps_mode",
        "passthrough",
      ]),
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    expect(logger.info).toHaveBeenCalledWith("[RTSP] Connecting");
    expect(logger.info).not.toHaveBeenCalledWith(
      expect.stringContaining(env.RTSP_URL),
    );
    expect(detectFace).toHaveBeenCalledWith(jpeg("image-1"));
    expect(sendWebhook).toHaveBeenCalledWith("face.recognized", {
      userId: result.userId,
      similarity: result.similarity,
      durationMs: expect.any(Number) as number,
      retryCount: 0,
    });
    expect(child.kill).not.toHaveBeenCalled();
  });

  test("モーション検知で顔認識を開始する", async () => {
    const pixels = {
      data: Buffer.alloc(12),
      width: 2,
      height: 2,
      channels: 3,
    };
    const decode = vi
      .spyOn(motionService, "decodeMotionFrame")
      .mockResolvedValue(pixels);
    const compare = vi
      .spyOn(motionService, "hasMotion")
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    vi.mocked(recognizeFace).mockResolvedValue({
      status: "matched",
      userId: "motion-person",
      similarity: 98,
    });

    sendFrame("baseline");
    await waitFor(() => expect(decode).toHaveBeenCalledOnce());
    sendFrame("small-change");
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(compare).toHaveBeenCalledOnce());
    sendFrame("movement");
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(compare).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(sendWebhook).toHaveBeenCalledWith(
        "face.recognized",
        expect.objectContaining({ userId: "motion-person" }),
      ),
    );

    expect(sendWebhook).toHaveBeenCalledWith("motion.detected", {});
    decode.mockRestore();
    compare.mockRestore();
  });

  test("モーション検知処理中に停止した場合、処理結果を破棄する", async () => {
    const decoding =
      deferred<Awaited<ReturnType<typeof motionService.decodeMotionFrame>>>();
    const decode = vi
      .spyOn(motionService, "decodeMotionFrame")
      .mockReturnValue(decoding.promise);
    const compare = vi.spyOn(motionService, "hasMotion");
    sendFrame("pending-motion");
    await waitFor(() => expect(decode).toHaveBeenCalledOnce());

    await stopStream();
    decoding.resolve({
      data: Buffer.alloc(12),
      width: 2,
      height: 2,
      channels: 3,
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(compare).not.toHaveBeenCalled();
    decode.mockRestore();
    compare.mockRestore();
  });

  test("モーション比較でエラーが発生した場合に記録する", async () => {
    const pixels = {
      data: Buffer.alloc(12),
      width: 2,
      height: 2,
      channels: 3,
    };
    const decode = vi
      .spyOn(motionService, "decodeMotionFrame")
      .mockResolvedValue(pixels);
    const compare = vi
      .spyOn(motionService, "hasMotion")
      .mockImplementation(() => {
        throw new Error("compare failed");
      });

    sendFrame("baseline");
    await waitFor(() => expect(decode).toHaveBeenCalledOnce());
    sendFrame("movement");
    await waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        "[Motion] Detection failed:",
        expect.any(Error),
      ),
    );

    expect(compare).toHaveBeenCalledOnce();
    decode.mockRestore();
    compare.mockRestore();
  });

  test("モーション起動した顔認識のエラーを記録する", async () => {
    const pixels = {
      data: Buffer.alloc(12),
      width: 2,
      height: 2,
      channels: 3,
    };
    const decode = vi
      .spyOn(motionService, "decodeMotionFrame")
      .mockResolvedValue(pixels);
    const compare = vi
      .spyOn(motionService, "hasMotion")
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    writableEnv.DEBUG_SNAPSHOT_ENABLED = true;
    vi.mocked(logger.isDebugEnabled).mockReturnValue(true);
    vi.mocked(mkdir).mockRejectedValueOnce(new Error("snapshot unavailable"));

    sendFrame("baseline");
    await waitFor(() => expect(decode).toHaveBeenCalledOnce());
    sendFrame("small-change");
    await waitFor(() => expect(compare).toHaveBeenCalledOnce());
    sendFrame("movement");
    await waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        "[RTSP] Face recognition failed:",
        expect.any(Error),
      ),
    );

    decode.mockRestore();
    compare.mockRestore();
  });

  test("設定された範囲で映像をcropしてFFmpegを起動する", async () => {
    await stopStream();
    writableEnv.RTSP_CROP_START_X = 10;
    writableEnv.RTSP_CROP_START_Y = 20;
    writableEnv.RTSP_CROP_END_X = 110;
    writableEnv.RTSP_CROP_END_Y = 220;
    startStream();

    expect(spawnMock).toHaveBeenLastCalledWith(
      "ffmpeg",
      expect.arrayContaining(["-vf", "crop=100:200:10:20"]),
      { stdio: ["ignore", "pipe", "pipe"] },
    );
  });

  test("認識中に再度実行された場合、受け付けない", async () => {
    vi.mocked(recognizeFace).mockResolvedValue({
      status: "matched",
      userId: "person-1",
      similarity: 98,
    });
    const recognition = startFaceRecognition();
    expect(startFaceRecognition()).toBeUndefined();
    sendFrame("image");
    await recognition;
  });

  test("処理終了後もクールダウン中は受け付けず、期限後に受け付ける", async () => {
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(1_000);
    writableEnv.RECOGNITION_WINDOW = 1_000;
    writableEnv.RECOGNITION_MAX_RETRIES = 0;
    sendFrame("image");
    await vi.advanceTimersByTimeAsync(1);

    const recognition = startFaceRecognition();
    expect(recognition).toBeInstanceOf(Promise);
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledOnce());
    await recognition;

    expect(startFaceRecognition()).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1_000);
    writableEnv.RECOGNITION_WINDOW = 10;
    const nextRecognition = startFaceRecognition();
    expect(nextRecognition).toBeInstanceOf(Promise);
    await vi.advanceTimersByTimeAsync(10);
    await nextRecognition;
  });

  test("顔検出中に届いたフレームは最新の1枚だけ処理する", async () => {
    const detection = deferred<Buffer | undefined>();
    vi.mocked(detectFace)
      .mockImplementationOnce(() => detection.promise)
      .mockImplementation((image) => Promise.resolve(Buffer.from(image)));
    vi.mocked(recognizeFace).mockResolvedValue({
      status: "matched",
      userId: "latest-person",
      similarity: 98,
    });

    const { recognition } = settleRecognition();
    sendFrame("first");
    await waitFor(() => expect(detectFace).toHaveBeenCalledOnce());
    sendFrame("stale");
    sendFrame("latest");
    await flushEventLoop();
    detection.resolve(undefined);
    await waitFor(() => expect(detectFace).toHaveBeenCalledTimes(2));
    await recognition;

    expect(
      vi.mocked(detectFace).mock.calls.map(([frame]) => frame.toString()),
    ).toEqual([jpeg("first").toString(), jpeg("latest").toString()]);
  });

  test("分割されたJPEGフレームを検出処理に渡す", async () => {
    vi.mocked(recognizeFace).mockResolvedValue({
      status: "matched",
      userId: "segmented-person",
      similarity: 98,
    });
    const { recognition } = settleRecognition();
    child.stdout.write(Buffer.from([0x10, ...jpeg("A").subarray(0, 2)]));
    await flushEventLoop();
    child.stdout.write(jpeg("A").subarray(2, -1));
    await flushEventLoop();
    child.stdout.write(jpeg("A").subarray(-1));
    await waitFor(() => expect(detectFace).toHaveBeenCalledOnce());
    await recognition;
    expect(detectFace).toHaveBeenCalledWith(jpeg("A"));
  });

  test("古いFFmpegのフレームと停止後のフレームを無視する", async () => {
    vi.useFakeTimers();
    const oldChild = child;
    const replacement = new FakeChild();
    spawnMock.mockReturnValueOnce(replacement as never);
    oldChild.emit("close", 1 as never);
    await vi.advanceTimersByTimeAsync(2_000);
    vi.mocked(recognizeFace).mockResolvedValue({
      status: "matched",
      userId: "fresh-person",
      similarity: 98,
    });
    const recognition = startFaceRecognition();
    oldChild.stdout.write(jpeg("stale"));
    await vi.advanceTimersByTimeAsync(0);
    replacement.stdout.write(jpeg("fresh"));
    await waitFor(() => expect(detectFace).toHaveBeenCalledOnce());
    await recognition;
    expect(detectFace).toHaveBeenCalledExactlyOnceWith(jpeg("fresh"));

    replacement.kill.mockImplementation(() => true);
    const stopping = stopStream();
    replacement.stdout.write(jpeg("after-stop"));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2_000);
    await stopping;
    expect(replacement.kill).toHaveBeenNthCalledWith(1, "SIGTERM");
    expect(replacement.kill).toHaveBeenNthCalledWith(2, "SIGKILL");
    expect(replacement.kill).toHaveBeenCalledTimes(2);
  });

  test("FFmpegが終了した場合、2秒後に再接続する", async () => {
    vi.useFakeTimers();
    child.close(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(spawnMock).toHaveBeenCalledTimes(2);
  });

  test("RTSPストリームを二重起動しない", () => {
    startStream();
    expect(spawnMock).toHaveBeenCalledOnce();
  });

  test("再接続待ち中に停止したら再接続しない", async () => {
    vi.useFakeTimers();
    child.close(2);
    await Promise.resolve();
    await stopStream();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(spawnMock).toHaveBeenCalledOnce();
  });

  test("停止時にFFmpegが終了しなければ強制終了する", async () => {
    vi.useFakeTimers();
    child.kill.mockImplementation((signal) => {
      if (signal === "SIGKILL") child.close(0);
      return true;
    });

    const stopping = stopStream();
    await vi.advanceTimersByTimeAsync(2_000);
    await stopping;

    expect(child.kill).toHaveBeenNthCalledWith(1, "SIGTERM");
    expect(child.kill).toHaveBeenNthCalledWith(2, "SIGKILL");
  });

  test("停止タイムアウト時に終了済みのFFmpegは強制終了しない", async () => {
    vi.useFakeTimers();
    child.kill.mockImplementation(() => true);

    const stopping = stopStream();
    child.exitCode = 0;
    await vi.advanceTimersByTimeAsync(2_000);
    await stopping;

    expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGTERM");
  });

  test("停止後に届いたFFmpegエラーは無視する", async () => {
    const stoppedChild = child;
    await stopStream();
    vi.mocked(logger.error).mockClear();
    stoppedChild.emit("error", new Error("late process error") as never);

    expect(logger.error).not.toHaveBeenCalled();
  });

  test("正常終了したFFmpegは警告せず再接続する", async () => {
    vi.useFakeTimers();
    child.close(0);
    await Promise.resolve();
    expect(logger.warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(spawnMock).toHaveBeenCalledTimes(2);
  });

  test("FFmpegの実行エラーを記録し、RTSP接続を維持する", () => {
    child.emit("error", new Error("ffmpeg process error") as never);

    expect(logger.error).toHaveBeenCalledWith(
      "[RTSP] FFmpeg failed:",
      expect.any(Error),
    );
    expect(child.kill).not.toHaveBeenCalled();
  });

  test("再試行上限に達したら認識を終了する", async () => {
    writableEnv.RECOGNITION_MAX_RETRIES = 0;
    const { recognition } = settleRecognition();
    sendFrame("not-found");

    await recognition;

    expect(recognizeFace).toHaveBeenCalledOnce();
    expect(child.kill).not.toHaveBeenCalled();
  });

  test("タイムアウト後の検出エラーは認識終了として扱う", async () => {
    vi.useFakeTimers();
    writableEnv.RECOGNITION_WINDOW = 150;
    const detection = deferred<Buffer | undefined>();
    vi.mocked(detectFace).mockReturnValueOnce(detection.promise);
    const { recognition } = settleRecognition();
    sendFrame("pending-detection");

    await vi.advanceTimersByTimeAsync(100);
    expect(detectFace).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(50);
    detection.reject(new Error("detector failed after timeout"));
    await recognition;

    expect(child.kill).not.toHaveBeenCalled();
  });

  test("フレーム待機中にタイムアウトしたら認識ループを抜ける", async () => {
    vi.useFakeTimers();
    writableEnv.RECOGNITION_WINDOW = 50;
    const { recognition } = settleRecognition();

    await vi.advanceTimersByTimeAsync(100);
    await recognition;

    expect(detectFace).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
  });

  test("認識開始時に最新フレームがあればすぐ検出する", async () => {
    sendFrame("before-trigger");
    await new Promise((resolve) => setImmediate(resolve));
    vi.useFakeTimers();
    writableEnv.RECOGNITION_WINDOW = 50;
    writableEnv.RECOGNITION_MAX_RETRIES = 0;
    const { recognition } = settleRecognition();

    await vi.advanceTimersByTimeAsync(100);
    await recognition;

    expect(detectFace).toHaveBeenCalledOnce();
  });

  test("認識に失敗した場合、再試行後の一致結果を通知する", async () => {
    writableEnv.RECOGNITION_MAX_RETRIES = 1;
    writableEnv.DEBUG_SNAPSHOT_ENABLED = true;
    const result = {
      status: "matched" as const,
      userId: "retry-person",
      similarity: 92,
    };
    vi.mocked(logger.isDebugEnabled).mockReturnValue(true);
    vi.mocked(recognizeFace)
      .mockRejectedValueOnce(new Error("service unavailable"))
      .mockResolvedValueOnce(result);

    const { recognition } = settleRecognition();
    sendFrame("first-attempt");
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledOnce());
    sendFrame("retry-attempt");
    await flushEventLoop();
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledTimes(2));
    await recognition;

    expect(logger.warn).toHaveBeenCalledWith(
      "[Recognition] Failed:",
      expect.any(Error),
    );
    expect(sendWebhook).toHaveBeenCalledTimes(2);
    expect(sendWebhook).toHaveBeenNthCalledWith(1, "face.detected", {
      image: {
        mimeType: "image/jpeg",
        base64: jpeg("first-attempt").toString("base64"),
      },
    });
    expect(sendWebhook).toHaveBeenLastCalledWith("face.recognized", {
      userId: result.userId,
      similarity: result.similarity,
      durationMs: expect.any(Number) as number,
      retryCount: 1,
    });
  });

  test("閾値未満の場合、リトライ回数を増やさず次の画像で再認識する", async () => {
    writableEnv.RECOGNITION_MAX_RETRIES = 1;
    vi.mocked(recognizeFace)
      .mockResolvedValueOnce({
        status: "below_threshold",
        userId: "low-similarity-person",
        similarity: 80,
      })
      .mockResolvedValueOnce({ status: "not_found" })
      .mockResolvedValueOnce({
        status: "matched",
        userId: "retry-person",
        similarity: 98,
      });

    const { recognition } = settleRecognition();
    sendFrame("below-threshold");
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledOnce());
    sendFrame("not-found-retry");
    await flushEventLoop();
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledTimes(2));
    sendFrame("retry-limit");
    await flushEventLoop();
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledTimes(3));
    await recognition;

    expect(recognizeFace).toHaveBeenCalledTimes(3);
    expect(sendWebhook).toHaveBeenCalledTimes(2);
    expect(sendWebhook).toHaveBeenCalledWith("face.detected", {
      image: {
        mimeType: "image/jpeg",
        base64: jpeg("below-threshold").toString("base64"),
      },
    });
  });

  test("初回認識後、設定した回数だけ再試行する", async () => {
    writableEnv.RECOGNITION_MAX_RETRIES = 1;
    const { recognition } = settleRecognition();
    vi.mocked(recognizeFace)
      .mockResolvedValueOnce({ status: "not_found" })
      .mockResolvedValueOnce({
        status: "matched",
        userId: "retry-person",
        similarity: 98,
      });
    sendFrame("attempt-1");
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledTimes(1));
    sendFrame("attempt-2");
    await flushEventLoop();
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledTimes(2));
    await recognition;

    expect(recognizeFace).toHaveBeenCalledTimes(2);
  });

  test("設定した枚数の顔画像を集めてから認識する", async () => {
    writableEnv.RECOGNITION_FACE_COUNT = 2;
    vi.mocked(detectFace)
      .mockResolvedValueOnce(Buffer.from("face-one"))
      .mockResolvedValueOnce(Buffer.from("face-two"));
    vi.mocked(recognizeFace).mockResolvedValue({
      status: "matched",
      userId: "two-face-person",
      similarity: 95,
    });

    const { recognition } = settleRecognition();
    sendFrame("one");
    await waitFor(() => expect(detectFace).toHaveBeenCalledOnce());
    sendFrame("two");
    await flushEventLoop();
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledOnce());
    await recognition;

    expect(imageUtil.composeImages).toHaveBeenCalledWith([
      Buffer.from("face-one"),
      Buffer.from("face-two"),
    ]);
  });

  test("顔認識に必要な枚数が0の場合、フレームを処理しない", async () => {
    vi.useFakeTimers();
    writableEnv.RECOGNITION_FACE_COUNT = 0;
    writableEnv.RECOGNITION_WINDOW = 120;
    const { recognition } = settleRecognition();
    sendFrame("ignored");
    await vi.advanceTimersByTimeAsync(120);
    await recognition;
    expect(detectFace).not.toHaveBeenCalled();
  });

  test("顔が検出されない場合、認識処理を実行しない", async () => {
    vi.useFakeTimers();
    writableEnv.RECOGNITION_MAX_RETRIES = 0;
    writableEnv.DEBUG_SNAPSHOT_ENABLED = true;
    vi.mocked(logger.isDebugEnabled).mockReturnValue(true);
    vi.mocked(detectFace).mockResolvedValue(undefined);
    writableEnv.RECOGNITION_WINDOW = 150;
    const { recognition } = settleRecognition();
    sendFrame("no-face");
    await vi.advanceTimersByTimeAsync(1);
    await waitFor(() => expect(detectFace).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(150);
    await recognition;
    expect(recognizeFace).not.toHaveBeenCalled();
    expect(sendWebhook).not.toHaveBeenCalled();
  });

  test("認識がタイムアウトしてもRTSPストリームを維持する", async () => {
    vi.useFakeTimers();
    writableEnv.RECOGNITION_WINDOW = 150;
    const detection = deferred<Buffer | undefined>();
    vi.mocked(detectFace).mockReturnValueOnce(detection.promise);
    const { recognition } = settleRecognition();
    sendFrame("processing");
    await vi.advanceTimersByTimeAsync(100);
    await waitFor(() => expect(detectFace).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(50);
    detection.resolve(undefined);
    await recognition;
    expect(detectFace).toHaveBeenCalledOnce();
    expect(child.kill).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith("[RTSP] Recognition timed out");
  });

  test("RTSPストリーム読み取りエラーをログに記録する", async () => {
    vi.useFakeTimers();
    writableEnv.RECOGNITION_WINDOW = 150;
    const { recognition } = settleRecognition();
    child.stdout.destroy(new Error("broken stdout"));
    await vi.advanceTimersByTimeAsync(150);
    await recognition;
    expect(logger.warn).toHaveBeenCalledWith(
      "[RTSP] Stream reading failed:",
      expect.any(Error),
    );
    expect(child.kill).not.toHaveBeenCalled();
  });

  test("スナップショットディレクトリの作成に失敗した場合、認識Promiseをrejectする", async () => {
    vi.mocked(mkdir).mockRejectedValueOnce(new Error("snapshot unavailable"));
    writableEnv.DEBUG_SNAPSHOT_ENABLED = true;
    const recognition = startFaceRecognition();
    await waitFor(() => expect(spawnMock).toHaveBeenCalledOnce());
    await expect(recognition).rejects.toThrow("snapshot unavailable");
  });

  test("デバッグモードの場合、フレーム画像と合成画像を保存する", async () => {
    writableEnv.DEBUG_SNAPSHOT_ENABLED = true;
    vi.mocked(recognizeFace).mockResolvedValue({
      status: "matched",
      userId: "debug-person",
      similarity: 99,
    });
    const { recognition } = settleRecognition();
    sendFrame("debug-image");
    await waitFor(() => expect(recognizeFace).toHaveBeenCalledOnce());
    await recognition;
    await waitFor(() => expect(writeFile).toHaveBeenCalledTimes(2));
    expect(mkdir).toHaveBeenCalledWith(expect.stringContaining("snapshot"), {
      recursive: true,
    });
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
