import logger from "@/logger";
import initializeHttpServer from "@/service/http";
import type {
  IncomingMessage,
  RequestListener,
  ServerResponse,
} from "node:http";

const httpMock = vi.hoisted(() => ({
  handler: undefined as
    ((request: IncomingMessage, response: ServerResponse) => void) | undefined,
  onError: undefined as ((error: Error) => void) | undefined,
  listen: vi.fn<(port: number, host: string, callback: () => void) => void>(),
  off: vi.fn<(event: string, callback: (error: Error) => void) => void>(),
  once: vi.fn<(event: string, callback: (error: Error) => void) => void>(),
}));

vi.mock("node:http", () => ({
  createServer: vi.fn((handler: RequestListener) => {
    httpMock.handler = handler;
    return {
      listen: httpMock.listen,
      off: httpMock.off,
      once: httpMock.once,
    };
  }),
}));

vi.mock("@/logger", () => ({
  default: {
    info: vi.fn(),
  },
}));

describe("initializeHttpServer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    httpMock.handler = undefined;
    httpMock.onError = undefined;
    httpMock.once.mockImplementation((_event, callback) => {
      httpMock.onError = callback;
    });
    httpMock.listen.mockImplementation((_port, _host, callback) => {
      callback();
    });
  });

  test("serves the health status and logs the listen port", async () => {
    await initializeHttpServer();
    const response = {
      writeHead: vi.fn(),
      end: vi.fn(),
    };

    httpMock.handler?.(
      { method: "GET", url: "/health" } as IncomingMessage,
      response as unknown as ServerResponse,
    );

    expect(response.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "application/json",
    });
    expect(JSON.parse(response.end.mock.calls[0][0] as string)).toMatchObject({
      status: "ok",
      uptime: expect.any(Number) as number,
      timestamp: expect.any(Number) as number,
    });
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining("[HTTP] listen port:"),
    );
  });

  test.each([
    ["unknown path", "GET", "/other"],
    ["unsupported method", "POST", "/health"],
  ])("returns 404 for %s", async (_name, method, url) => {
    await initializeHttpServer();
    const response = {
      writeHead: vi.fn(),
      end: vi.fn(),
    };

    httpMock.handler?.(
      { method, url } as IncomingMessage,
      response as unknown as ServerResponse,
    );

    expect(response.writeHead).toHaveBeenCalledWith(404, {
      "Content-Type": "text/plain; charset=utf-8",
    });
    expect(response.end).toHaveBeenCalledWith("Not Found");
  });

  test("rejects when listening fails", async () => {
    const error = new Error("listen failed");
    httpMock.listen.mockImplementation(() => httpMock.onError?.(error));

    await expect(initializeHttpServer()).rejects.toThrow("listen failed");
  });
});
