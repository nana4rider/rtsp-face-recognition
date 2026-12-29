import env from "@/env";
import logger from "@/logger";
import triggerWebhook from "@/service/webhook";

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

describe("triggerWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("sends a JSON payload and resolves on success", async () => {
    const payload = { key: "value" };
    mockFetchResponse.mockReturnValueOnce({
      ok: true,
      status: 200,
    } as Response);

    await expect(triggerWebhook(payload)).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledExactlyOnceWith(env.WEBHOOK, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  test("logs a non-success HTTP response and resolves", async () => {
    mockFetchResponse.mockReturnValueOnce({
      ok: false,
      status: 503,
      text: () => Promise.resolve("Service Unavailable"),
    } as Response);

    await expect(triggerWebhook({ key: "value" })).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      "[Webhook] Request failed:",
      new Error("HTTP 503: Service Unavailable"),
    );
  });

  test("logs a network error and resolves", async () => {
    const error = new Error("network unavailable");
    vi.mocked(fetch).mockRejectedValueOnce(error);

    await expect(triggerWebhook({ key: "value" })).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      "[Webhook] Request failed:",
      error,
    );
  });
});
