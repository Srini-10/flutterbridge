// `package:http` adapter backed by `fetch` (Task 5).

/** Response returned by `package:http` requests. */
export class HttpResponse {
  public readonly statusCode: number;
  public readonly body: string;
  public readonly headers: Readonly<Record<string, string>>;

  public constructor(options: {
    readonly statusCode: number;
    readonly body: string;
    readonly headers?: Readonly<Record<string, string>>;
  }) {
    this.statusCode = options.statusCode;
    this.body = options.body;
    this.headers = options.headers ?? {};
  }
}

export interface HttpRequestOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Readonly<Record<string, string>>;
}

async function doFetch(
  method: string,
  url: unknown,
  options: HttpRequestOptions = {},
): Promise<HttpResponse> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  let body: string | undefined;
  if (typeof options.body === 'string') {
    body = options.body;
  } else if (options.body !== undefined && typeof options.body === 'object') {
    body = new URLSearchParams(options.body).toString();
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
    }
  }
  const res = await fetch(String(url), {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
  });
  const text = await res.text();
  const outHeaders: Record<string, string> = {};
  res.headers.forEach((value, key) => {
    outHeaders[key] = value;
  });
  return new HttpResponse({ statusCode: res.status, body: text, headers: outHeaders });
}

/** `package:http`'s `Client` class backed by `fetch`. */
export class HttpClient {
  public get(url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> {
    return doFetch('GET', url, options);
  }
  public post(url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> {
    return doFetch('POST', url, options);
  }
  public put(url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> {
    return doFetch('PUT', url, options);
  }
  public patch(url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> {
    return doFetch('PATCH', url, options);
  }
  public delete(url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> {
    return doFetch('DELETE', url, options);
  }
  public close(): void {
    // Nothing to release for `fetch`.
  }
}

export const httpGet = (url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> =>
  doFetch('GET', url, options);
export const httpPost = (url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> =>
  doFetch('POST', url, options);
export const httpPut = (url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> =>
  doFetch('PUT', url, options);
export const httpPatch = (url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> =>
  doFetch('PATCH', url, options);
export const httpDelete = (url: unknown, options?: HttpRequestOptions): Promise<HttpResponse> =>
  doFetch('DELETE', url, options);
