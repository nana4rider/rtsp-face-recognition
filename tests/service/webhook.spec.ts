import env from "@/env";
import logger from "@/logger";
import sendWebhook from "@/service/webhook";

const mockFetchResponse = vi.fn<() => Response>();
vi.stubGlobal(
  "fetch",
  vi.fn<typeof fetch>().mockImplementation((_input, _init) => {
    return Promise.resolve(mockFetchResponse());
  }),
);

vi.mock("@/logger", () => ({
  default: {
    warn: vi.fn(),
  },
}));

describe("sendWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("sends a JSON payload and resolves on success", async () => {
    const data = {
      image: {
        mimeType: "image/jpeg",
        base64: "ZmFjZQ==",
      },
    };
    mockFetchResponse.mockReturnValueOnce({
      ok: true,
      status: 200,
    } as Response);

    await expect(sendWebhook("face.detected", data)).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      env.WEBHOOK_URL,
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: expect.any(String) as string,
      }),
    );
    const call = vi.mocked(fetch).mock.calls[0];
    expect(call).toBeDefined();
    const body = call?.[1]?.body;
    expect(body).toBeTypeOf("string");
    const request = JSON.parse(body as string) as {
      type: string;
      occurredAt: string;
      data: typeof data;
    };
    expect(request).toEqual({
      type: "face.detected",
      occurredAt: expect.any(String) as string,
      data,
    });
    expect(Number.isNaN(Date.parse(request.occurredAt))).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  test("logs a non-success HTTP response and resolves", async () => {
    mockFetchResponse.mockReturnValueOnce({
      ok: false,
      status: 503,
      text: () => Promise.resolve("Service Unavailable"),
    } as Response);

    await expect(sendWebhook("motion.detected", {})).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      "[Webhook] Request failed:",
      new Error("HTTP 503: Service Unavailable"),
    );
  });

  test("logs a network error and resolves", async () => {
    const error = new Error("network unavailable");
    vi.mocked(fetch).mockRejectedValueOnce(error);

    await expect(sendWebhook("motion.detected", {})).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      "[Webhook] Request failed:",
      error,
    );
  });
});
