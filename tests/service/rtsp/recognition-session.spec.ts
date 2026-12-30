import env from "@/env";
import { getRecognitionRetryInterval } from "@/service/rtsp/recognition-session";
import type { Writable } from "type-fest";

const writableEnv: Writable<typeof env> = env;

describe("getRecognitionRetryInterval", () => {
  beforeEach(() => {
    writableEnv.RECOGNITION_RETRY_INTERVAL = 500;
    writableEnv.RECOGNITION_RETRY_INTERVAL_STEP = 300;
  });

  test.each([
    [0, 500],
    [1, 800],
    [2, 1100],
  ])("retry count %i uses %i ms", (retryCount, expectedInterval) => {
    expect(getRecognitionRetryInterval(retryCount)).toBe(expectedInterval);
  });
});
