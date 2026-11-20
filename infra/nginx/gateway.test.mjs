// Run after `docker compose build gateway`: node --test infra/nginx/gateway.test.mjs
// Isolated HTTP fixtures exercise the actual NGINX image without touching databases.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import process from "node:process";
import { URL } from "node:url";
import { setTimeout, clearTimeout } from "node:timers";

const { fetch, AbortSignal, WebSocket } = globalThis;

const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const fixture = `
import {createServer} from 'node:http';
for (const [port,service] of [[3001,'redirect'],[3002,'creation'],[3003,'analytics']]) createServer((req,res)=>{
 res.setHeader('X-Request-ID','fixture-id');res.setHeader('Content-Type','application/json');
 if(port===3001){
  if(req.url==='/Headers'){res.end(JSON.stringify({country:req.headers['x-visitor-country'],forwarded:req.headers['x-forwarded-for'],real:req.headers['x-real-ip']}));return;}
  if(req.url==='/Expired'){res.writeHead(410);res.end(JSON.stringify({error:{code:'GONE'}}));return;}
  if(req.url==='/Unavailable'){req.socket.destroy();return;}
  if(req.url==='/Missing'||req.url==='/a'||req.url.includes('%27')){res.writeHead(req.url==='/Missing'?404:400);res.end('{}');return;}
  res.writeHead(302,{Location:'https://example.com/destination?src=qr','Cache-Control':'no-store'});res.end();return;
 }
 if(req.url==='/api/v1/session')res.setHeader('Set-Cookie','session=fixture; HttpOnly; SameSite=Lax; Path=/');
 res.end(JSON.stringify({service,method:req.method,origin:req.headers.origin,cookie:req.headers.cookie,path:req.url}));
}).listen(port,'0.0.0.0');
`;

test(
  "production gateway: bundled frontend, direct redirects, errors, APIs and limits",
  { timeout: 60000 },
  async () => {
    const name = `gateway-check-${process.pid}`;
    const directory = mkdtempSync(`${tmpdir()}/gateway-check-`);
    const backend = `${name}-backend`;
    const gateway = `${name}-nginx`;
    writeFileSync(`${directory}/fixture.mjs`, fixture);
    try {
      docker("network", "create", name);
      docker(
        "run",
        "-d",
        "--name",
        backend,
        "--network",
        name,
        "--network-alias",
        "redirect-service",
        "--network-alias",
        "code-generation-service",
        "--network-alias",
        "analytics-service",
        "-v",
        `${directory}:/check:ro`,
        "node:24.21.0-bookworm-slim",
        "node",
        "/check/fixture.mjs",
      );
      docker(
        "run",
        "-d",
        "--name",
        gateway,
        "--network",
        name,
        "-p",
        "127.0.0.1::8080",
        "-e",
        "GATEWAY_BIND_ADDRESS=0.0.0.0",
        "-v",
        `${resolve("infra/nginx/nginx.conf")}:/etc/nginx/nginx.conf:ro`,
        "-v",
        `${resolve("infra/nginx/frontend.conf")}:/etc/nginx/frontend.conf:ro`,
        "url-shortener-gateway",
      );
      let origin = `http://${docker("port", gateway, "8080/tcp")}`;
      const get = (path, options = {}) =>
        fetch(origin + path, {
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
          ...options,
        });
      let ready = false;
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          ready = (await get("/gateway/health")).status === 200;
        } catch {
          /* Wait for NGINX startup. */
        }
        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(ready, "gateway started");
      docker("exec", gateway, "nginx", "-t");
      const home = await get("/");
      const html = await home.text();
      assert.equal(home.status, 200);
      assert.match(html, /<div id="root">/);
      assert.doesNotMatch(html, /@vite\/client|src\/main.tsx/);
      assert.equal(home.headers.get("x-content-type-options"), "nosniff");
      const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
      const script = await get(asset);
      assert.equal(script.status, 200);
      assert.match(script.headers.get("content-type"), /javascript/);
      assert.equal(script.headers.get("x-content-type-options"), "nosniff");
      assert.equal((await get("/assets/missing.js")).status, 404);
      for (const code of [
        "Ab123Z",
        "abcd",
        "a".repeat(32),
        "My_Alias-9",
        "assets",
        "node_modules",
      ]) {
        const response = await get("/" + code + "?src=qr");
        assert.equal(response.status, 302);
        assert.equal(
          response.headers.get("location"),
          "https://example.com/destination?src=qr",
        );
        assert.equal(response.headers.get("x-request-id"), "fixture-id");
      }
      for (const path of ["/Missing", "/a", "/aj%27afdsa"]) {
        const response = await get(path, { headers: { accept: "text/html" } });
        assert.equal(response.status, 404);
        assert.match(response.headers.get("content-type"), /text\/html/);
        assert.match(await response.text(), /data-short-link-status="404"/);
      }
      const untrusted = await (await get('/Headers', {headers:{'x-forwarded-for':'8.8.8.8','x-real-ip':'8.8.8.8','x-visitor-country':'IN'}})).json();
      assert.notEqual(untrusted.forwarded, '8.8.8.8');assert.equal(untrusted.real, untrusted.forwarded);assert.equal(untrusted.country, undefined);
      const json = await get("/Missing", {
        headers: { accept: "application/json" },
      });
      assert.equal(json.status, 404);
      assert.equal((await json.json()).error.code, "NOT_FOUND");
      assert.equal(
        (await get("/Expired", { headers: { accept: "text/html" } })).status,
        410,
      );
      assert.equal((await get("/Unavailable")).status, 502);
      for (const path of [
        "/api/unknown",
        "/dashboard",
        "/metrics",
        "/metrics/",
        "/METRICS",
        "/_short-link-not-found",
        "/404.html",
      ])
        assert.equal((await get(path)).status, 404);
      assert.equal((await get("/404")).status, 302);
      for (const [path, service] of [
        ["/api/v1/urls", "creation"],
        ["/api/v1/analytics/Ab123Z/overview", "analytics"],
      ])
        assert.equal((await (await get(path)).json()).service, service);
      for (const method of ["POST", "GET", "DELETE"]) {
        if (method === "DELETE")
          await new Promise((resolve) => setTimeout(resolve, 1100));
        const response = await get("/api/v1/session", {
          method,
          headers: {
            origin,
            cookie: "session=fixture",
            "Content-Type": "application/json",
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        });
        assert.equal(response.status, 200);
        const value = await response.json();
        assert.equal(value.method, method);
        assert.equal(value.origin, origin);
        assert.equal(value.cookie, "session=fixture");
        assert.match(response.headers.get("set-cookie"), /HttpOnly/);
      }
      const limited = await Promise.all(
        Array.from({ length: 20 }, () =>
          get("/api/v1/urls/alias-availability?alias=Alias"),
        ),
      );
      assert.ok(limited.some((response) => response.status === 429));
      assert.ok(limited.some((response) => response.status === 200));
      const logs = docker("logs", gateway);
      assert.match(logs, /upstreamDuration/);
      assert.match(logs, /"path":"\/Ab123Z"[^\n]+:3001/);
      assert.doesNotMatch(logs, /:3000/);
      // The production runtime has no Node.js process or executable.
      assert.equal(
        docker("exec", gateway, "sh", "-c", "command -v node || true"),
        "",
      );
      // Generic local reverse proxy: only the Docker host may supply a forwarded IP.
      docker('rm', '-f', gateway);
      docker('run', '-d', '--name', gateway, '--network', name, '-p', '127.0.0.1::8080',
        '-e', 'TRUSTED_PROXY_CIDRS=docker-host',
        '-v', resolve('infra/nginx/nginx.conf')+':/etc/nginx/nginx.conf:ro',
        '-v', resolve('infra/nginx/frontend.conf')+':/etc/nginx/frontend.conf:ro', 'url-shortener-gateway');
      origin = 'http://' + docker('port', gateway, '8080/tcp');
      for (let attempt = 0; attempt < 50; attempt++) {
        try { if ((await get('/gateway/health')).status === 200) break; } catch { /* Wait for startup. */ }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const trusted = await (await get('/Headers', {headers:{'x-forwarded-for':'198.51.100.12, 8.8.8.8','x-visitor-country':'IN'}})).json();
      assert.equal(trusted.forwarded, '8.8.8.8');assert.equal(trusted.real, '8.8.8.8');assert.equal(trusted.country, undefined);
      const external = JSON.parse(docker('exec', backend, 'node', '-e', 'fetch("http://'+gateway+':8080/Headers",{headers:{"x-forwarded-for":"8.8.8.8"}}).then(r=>r.text()).then(console.log)'));
      assert.notEqual(external.forwarded, '8.8.8.8');
      assert.throws(() => docker('run', '--rm', '-e', 'GATEWAY_BIND_ADDRESS=0.0.0.0', '-e', 'TRUSTED_PROXY_CIDRS=docker-host', 'url-shortener-gateway', 'nginx', '-t'));
      for (const invalid of ['0.0.0.0/0', '::/0', '127.0.0.1;return200']) assert.throws(() => docker('run', '--rm', '-e', 'TRUSTED_PROXY_CIDRS='+invalid, 'url-shortener-gateway', 'nginx', '-t'));

    } finally {
      for (const container of [gateway, backend]) {
        try {
          docker("rm", "-f", container);
        } catch {
          /* Partial setup cleanup. */
        }
      }
      try {
        docker("network", "rm", name);
      } catch {
        /* Partial setup cleanup. */
      }
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  "development gateway: real Vite assets and HMR updates through the public origin",
  {
    skip: !process.env.GATEWAY_DEV_ORIGIN,
    timeout: 20000,
  },
  async () => {
    const origin = process.env.GATEWAY_DEV_ORIGIN;
    const response = await fetch(origin + "/");
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /@vite\/client/);
    const client = await (await fetch(origin + "/@vite/client")).text();
    assert.match(client, /8080/);
    const token = client.match(/const wsToken = "([^"]+)"/)[1];
    const target = new URL(
      "/__vite_hmr?token=" + encodeURIComponent(token),
      origin,
    );
    target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(target, "vite-hmr");
    const connected = Promise.withResolvers();
    const updated = Promise.withResolvers();
    const filename = `.gateway-hmr-${process.pid}.ts`;
    const path = resolve("apps/client/src", filename);
    const timer = setTimeout(() => {
      connected.reject(new Error("HMR connection timeout"));
      updated.reject(new Error("HMR update timeout"));
    }, 10000);
    // Attach both rejection handlers immediately, including partial-startup failures.
    void updated.promise.catch(() => {});
    socket.addEventListener("message", (event) => {
      const payload = JSON.parse(event.data);
      if (payload.type === "connected") connected.resolve();
      if (
        payload.type === "update" &&
        payload.updates.some((update) => update.path.includes(filename))
      )
        updated.resolve();
    });
    socket.addEventListener("error", () =>
      connected.reject(new Error("HMR WebSocket failed")),
    );
    try {
      await connected.promise;
      writeFileSync(
        path,
        "if (import.meta.hot) import.meta.hot.accept(); export const version = 1;\n",
      );
      assert.equal((await fetch(origin + "/src/" + filename)).status, 200);
      writeFileSync(
        path,
        "if (import.meta.hot) import.meta.hot.accept(); export const version = 2;\n",
      );
      await updated.promise;
    } finally {
      clearTimeout(timer);
      socket.close();
      rmSync(path, { force: true });
    }
  },
);
