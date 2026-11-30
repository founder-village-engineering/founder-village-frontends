import { resolve4 } from "node:dns/promises";
import { request } from "node:https";
import { Readable } from "node:stream";

export async function probeTokenEndpoint(
  endpoint: string,
  origin: string,
  body: URLSearchParams,
): Promise<Response> {
  const url = new URL(endpoint);
  const headers = {
    origin,
    "content-type": "application/x-www-form-urlencoded",
  };
  const signal = AbortSignal.timeout(15_000);
  try {
    return await fetch(url, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal,
    });
  } catch (error) {
    const cause = (error as { cause?: NodeJS.ErrnoException }).cause?.code;
    if (
      url.protocol !== "https:" ||
      (cause !== "ENOTFOUND" && cause !== "EAI_AGAIN")
    )
      throw error;
  }
  // The workstation can cache NXDOMAIN from before a new auth host was published.
  // Only address resolution changes. TLS still verifies the configured hostname.
  const [address] = await resolve4(url.hostname);
  if (!address) throw new Error("The token endpoint has no public address.");
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers,
        family: 4,
        signal,
        lookup: (_hostname, _options, done) => done(null, address, 4),
      },
      (res) => {
        const responseHeaders = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2)
          responseHeaders.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
        const status = res.statusCode ?? 500;
        if (status !== 400) {
          res.resume();
          resolve(new Response(null, { status, headers: responseHeaders }));
          return;
        }
        resolve(
          new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
            status,
            headers: responseHeaders,
          }),
        );
      },
    );
    req.once("error", reject);
    req.end(body.toString());
  });
}
