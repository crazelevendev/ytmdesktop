import {
  ListenBrainzListen,
  ListenBrainzListenType,
  ListenBrainzSubmitBody,
  ListenBrainzValidateTokenResponse,
} from "../schemas";

const API_BASE_URL = "https://api.listenbrainz.org/1";
const REQUEST_TIMEOUT_MS = 15000;

export class ListenBrainzError extends Error {
  /**
   * @param message Error message (never contains the token)
   * @param retryable True if the same request can succeed later (network error, rate limit, server error, invalid token)
   * @param status HTTP status, or null for a network error
   */
  constructor(
    message: string,
    public readonly retryable: boolean,
    public readonly status: number | null,
  ) {
    super(message);
    this.name = "ListenBrainzError";
  }
}

export function isRetryableStatus(status: number): boolean {
  // 401: the token can be fixed by the user, keep the listen
  return status === 401 || status === 429 || status >= 500;
}

export default class ListenBrainzClient {
  constructor(private readonly token: string) {}

  public static async validateToken(
    token: string,
  ): Promise<ListenBrainzValidateTokenResponse> {
    const response = await ListenBrainzClient.request(
      "GET",
      "/validate-token",
      token,
    );
    return (await response.json()) as ListenBrainzValidateTokenResponse;
  }

  public async submitListens(
    listenType: ListenBrainzListenType,
    listens: ListenBrainzListen[],
  ): Promise<void> {
    const body: ListenBrainzSubmitBody = {
      listen_type: listenType,
      payload: listens,
    };
    await ListenBrainzClient.request(
      "POST",
      "/submit-listens",
      this.token,
      body,
    );
  }

  private static async request(
    method: "GET" | "POST",
    path: string,
    token: string,
    body?: unknown,
  ): Promise<Response> {
    let response: Response;
    try {
      const init: RequestInit = {
        method,
        headers: { Authorization: `Token ${token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      };
      if (body !== undefined) {
        init.headers = { ...init.headers, "Content-Type": "application/json" };
        init.body = JSON.stringify(body);
      }
      response = await fetch(`${API_BASE_URL}${path}`, init);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ListenBrainzError(
        `network error on ${method} ${path}: ${reason}`,
        true,
        null,
      );
    }

    // validate-token answers 200 with valid=false for a bad token, so only real errors are thrown here
    if (!response.ok) {
      let detail = "";
      try {
        const json = (await response.json()) as { error?: string };
        if (typeof json.error === "string") detail = `: ${json.error}`;
      } catch {
        // The body is not JSON, ignore it
      }
      throw new ListenBrainzError(
        `HTTP ${response.status} on ${method} ${path}${detail}`,
        isRetryableStatus(response.status),
        response.status,
      );
    }

    return response;
  }
}
