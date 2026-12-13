import env from "@/env";
import { checkFaceDetectorHealth, detectFace } from "@/service/face/detect";
import type { Writable } from "type-fest";

const writableEnv: Writable<typeof env> = env;

const mockFetchResponse = vi.fn<() => Response>();
vi.stubGlobal(
  "fetch",
  vi.fn<typeof fetch>().mockImplementation((_input) => {
    return Promise.resolve(mockFetchResponse());
  }),
);

describe("detectFace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("API呼び出しが成功した場合、バッファを返す", async () => {
    mockFetchResponse.mockReturnValueOnce({
      ok: true,
      blob: () => Promise.resolve(new Blob(["responseData"])),
    } as Response);
    const result = await detectFace(Buffer.from("requestData"));

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `${env.FACE_DETECTOR_API}/detect`,
      expect.objectContaining({
        method: "POST",
        body: expect.any(FormData) as FormData,
      }),
    );
    expect(result).toEqual(Buffer.from("responseData"));
  });

  test("API呼び出しが失敗した場合、undefinedを返す", async () => {
    mockFetchResponse.mockReturnValueOnce({
      ok: false,
      json: () => Promise.resolve({ error: "Mock error" }),
    } as Response);

    const result = await detectFace(Buffer.from("requestData"));

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${env.FACE_DETECTOR_API}/detect`,
      expect.objectContaining({
        method: "POST",
        body: expect.any(FormData) as FormData,
      }),
    );
    expect(result).toBeUndefined();
  });

  test("オプションがリクエストに反映される", async () => {
    writableEnv.DETECT_MIN_SIZE = 100;
    writableEnv.DETECT_MAX_SIZE = 150;
    writableEnv.DETECT_PADDING = 10;
    const requestData = Buffer.from("requestData");

    mockFetchResponse.mockReturnValueOnce({
      ok: true,
      blob: () => Promise.resolve(new Blob(["responseData"])),
    } as Response);

    await detectFace(requestData);

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      `${env.FACE_DETECTOR_API}/detect`,
      expect.objectContaining({
        method: "POST",
      }),
    );
    const formData = vi.mocked(fetch).mock.calls[0][1]!.body as FormData;
    expect(formData.get("minSize")).toBe("100");
    expect(formData.get("maxSize")).toBe("150");
    expect(formData.get("padding")).toBe("10");
    expect(formData.has("startX")).toBe(false);
    expect(formData.has("startY")).toBe(false);
    expect(formData.has("endX")).toBe(false);
    expect(formData.has("endY")).toBe(false);
  });
});

describe("checkFaceDetectorHealth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("ヘルスチェックが成功した場合、正常終了する", async () => {
    mockFetchResponse.mockReturnValueOnce({ ok: true } as Response);

    await expect(checkFaceDetectorHealth()).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `${env.FACE_DETECTOR_API}/health`,
    );
  });

  test("ヘルスチェックが失敗した場合、エラーを投げる", async () => {
    mockFetchResponse.mockReturnValueOnce({
      ok: false,
      status: 503,
    } as Response);

    await expect(checkFaceDetectorHealth()).rejects.toThrow(
      "Face detector health check failed: HTTP 503",
    );
  });
});
