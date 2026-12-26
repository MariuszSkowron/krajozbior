// HTTPS in front of the test server, for the WebKit project (playwright.config.ts). The application
// marks some cookies `Secure` in a production build; Chromium accepts them over http from a
// loopback address, WebKit does not, so a sign-in with a code could never reach its second step.
// On the server Caddy does the same job (deploy/Caddyfile).
// Usage: node e2e/https-proxy.mjs <https port> <port of the application>. Both ends stay on
// 127.0.0.1. The certificate is made for this run by `openssl` and its files are deleted at once.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";

const HOST = "127.0.0.1";
const [httpsPort, appPort] = process.argv.slice(2).map(Number);

for (const port of [httpsPort, appPort]) {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("Usage: node e2e/https-proxy.mjs <https port> <application port>");
  }
}

function selfSignedCertificate() {
  const directory = mkdtempSync(path.join(tmpdir(), "krajozbior-e2e-https-"));
  const keyFile = path.join(directory, "test.key");
  const certFile = path.join(directory, "test.crt");

  try {
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-nodes", "-days", "1", "-subj", `/CN=${HOST}`],
        ...["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1"],
        ...["-addext", `subjectAltName=IP:${HOST}`, "-keyout", keyFile, "-out", certFile],
      ],
      { stdio: ["ignore", "ignore", "inherit"] },
    );

    return { key: readFileSync(keyFile), cert: readFileSync(certFile) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

https
  .createServer(selfSignedCertificate(), (request, response) => {
    const upstream = http.request(
      {
        host: HOST,
        port: appPort,
        method: request.method,
        path: request.url,
        headers: { ...request.headers, "x-forwarded-proto": "https" },
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
        // Unlike `pipe`, it also closes the browser's side when the application breaks off.
        pipeline(answer, response, () => undefined);
      },
    );

    upstream.on("error", () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
    response.on("close", () => upstream.destroy());
    request.pipe(upstream);
  })
  .listen(httpsPort, HOST);
