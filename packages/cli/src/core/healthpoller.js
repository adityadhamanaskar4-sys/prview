import http from 'node:http';

/**
 * Perform a single HTTP GET request to 127.0.0.1 with an explicit Host header.
 */
function checkOnce({ port, path, host, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: { Host: host },
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

/*
 * Polls a local service healthcheck endpoint via 127.0.0.1 with a custom Host header
 * to bypass Windows localhost IPv6/DNS resolution delays.
 *
 * @param {object} options
 * @param {string} [options.host='localhost'] - Value for the Host header.
 * @param {number} [options.port=80] - Local port to poll (if not included in host).
 * @param {string} [options.healthcheckPath='/'] - Path to poll (e.g., '/health').
 * @param {number} [options.intervalMs=2000] - Delay between retry attempts in milliseconds.
 * @param {number} [options.timeoutMs=60000] - Total time allowed before throwing a timeout error.
 * @param {number} [options.requestTimeoutMs=2000] - Per-request timeout to avoid hanging sockets.
 * @returns {Promise<{ status: number, url: string, attempts: number }>}
 */
export async function pollHealthcheck({
  host = 'localhost',
  port,
  healthcheckPath = '/',
  intervalMs = 2000,
  timeoutMs = 60000,
  requestTimeoutMs = 2000,
} = {}) {
  const normalizedPath = healthcheckPath.startsWith('/')
    ? healthcheckPath
    : `/${healthcheckPath}`;

  const [, hostPort] = host.split(':');
  const targetPort = port ?? (hostPort ? Number(hostPort) : 80);
  const url = `http://127.0.0.1:${targetPort}${normalizedPath}`;

  const deadline = Date.now() + timeoutMs;
  let attempts = 0;
  let lastError = null;

  while (Date.now() < deadline) {
    attempts += 1;

    try {
      const remainingMs = deadline - Date.now();
      const status = await checkOnce({
        port: targetPort,
        path: normalizedPath,
        host,
        timeoutMs: Math.min(requestTimeoutMs, Math.max(1, remainingMs)),
      });

      if (status >= 200 && status < 400) {
        return { status, url, attempts };
      }

      lastError = new Error(`Unexpected HTTP status: ${status}`);
    } catch (err) {
      lastError = err;
    }

    const timeLeft = deadline - Date.now();
    if (timeLeft <= 0) {
      break;
    }

    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(intervalMs, timeLeft))
    );
  }

  throw new Error(
    `Healthcheck timed out after ${timeoutMs}ms (${attempts} attempts) for ${url} (Host: ${host}). Last error: ${lastError?.message ?? 'Unknown error'}`
  );
}
