#!/usr/bin/env python3
"""Minimal stdlib-only CLI helper for the La Pluma HTTP Agent API.

Environment variables:
  LA_PLUMA_URL    Base URL of La Pluma (default: http://127.0.0.1:3000)
  LA_PLUMA_TOKEN  Personal Access Token (lp_...) or LA_PLUMA_TOKEN
  LA_PLUMA_PAT    Fallback token env var when LA_PLUMA_TOKEN is unset

Exit codes:
  0    Success (for poll: run reached "succeeded")
  1    HTTP error, network error, or invalid arguments
  2    For poll: run reached non-succeeded terminal state (failed/stopped/interrupted)
  124  For poll: timed out before reaching a terminal state
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any

DEFAULT_URL = "http://127.0.0.1:3000"
DEFAULT_HTTP_TIMEOUT = 60.0
TERMINAL_RUN_STATES = {"succeeded", "failed", "stopped", "interrupted"}
ALLOWED_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE"}


def resolve_base_url(cli_url: str | None) -> str:
    raw = (cli_url or os.environ.get("LA_PLUMA_URL") or DEFAULT_URL).strip()
    if not raw:
        raw = DEFAULT_URL
    parsed = urllib.parse.urlsplit(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError(f"Invalid LA_PLUMA_URL: {raw!r} (expected http:// or https:// URL)")
    return raw.rstrip("/")


def resolve_token(cli_token: str | None) -> str:
    if cli_token is not None:
        return cli_token.strip()
    return (os.environ.get("LA_PLUMA_TOKEN") or os.environ.get("LA_PLUMA_PAT") or "").strip()


def normalize_agent_path(raw_path: str) -> str:
    path = raw_path.strip()
    if not path:
        raise ValueError("Path must not be empty")
    if "://" in path or "\r" in path or "\n" in path:
        raise ValueError(f"Invalid Agent API path: {raw_path!r}")

    split = urllib.parse.urlsplit(path)
    p = split.path
    if not p.startswith("/"):
        p = "/api/agent/" + p
    elif p == "/api/agent" or p.startswith("/api/agent/"):
        pass
    elif p.startswith("/api/"):
        raise ValueError(f"Path {raw_path!r} must target /api/agent/*")
    else:
        p = "/api/agent" + p

    segments = [seg for seg in p.split("/") if seg]
    if any(seg == ".." for seg in segments):
        raise ValueError(f"Path traversal is not allowed: {raw_path!r}")

    if split.query:
        return f"{p}?{split.query}"
    return p


def format_json(data: Any) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False)


def parse_body_bytes(raw: bytes) -> Any:
    if not raw:
        return None
    text = raw.decode("utf-8", errors="replace")
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return text


def http_request(
    base_url: str,
    token: str,
    method: str,
    agent_path: str,
    body: Any = None,
    idempotency_key: str | None = None,
    http_timeout: float = DEFAULT_HTTP_TIMEOUT,
) -> tuple[int, dict[str, str], Any]:
    url = base_url + agent_path
    headers: dict[str, str] = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if idempotency_key:
        headers["Idempotency-Key"] = idempotency_key

    data_bytes: bytes | None = None
    if body is not None:
        data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"

    req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=http_timeout) as resp:
            status = resp.status
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            payload = parse_body_bytes(resp.read())
            return status, resp_headers, payload
    except urllib.error.HTTPError as exc:
        resp_headers = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
        payload = parse_body_bytes(exc.read())
        return exc.code, resp_headers, payload


def emit_result(status: int, headers: dict[str, str], payload: Any) -> int:
    if status >= 400:
        sys.stderr.write(f"HTTP {status}\n")
        if isinstance(payload, (dict, list)):
            sys.stderr.write(format_json(payload) + "\n")
        elif payload is not None:
            sys.stderr.write(str(payload) + "\n")
        return 1

    if status == 202:
        run_id = headers.get("x-la-pluma-run-id", "")
        loc = headers.get("location", "")
        replayed = headers.get("idempotency-replayed", "")
        meta = [f"HTTP {status} Accepted"]
        if run_id:
            meta.append(f"runId={run_id}")
        if loc:
            meta.append(f"location={loc}")
        if replayed:
            meta.append(f"replayed={replayed}")
        sys.stderr.write(" ".join(meta) + "\n")

    if isinstance(payload, (dict, list)):
        print(format_json(payload))
    elif payload is not None:
        print(payload)
    return 0


def cmd_status(args: argparse.Namespace, base_url: str, token: str) -> int:
    path = "/api/agent/status" if args.full else "/api/agent/status?slim=true"
    status, headers, payload = http_request(base_url, token, "GET", path, http_timeout=args.http_timeout)
    return emit_result(status, headers, payload)


def cmd_manifest(args: argparse.Namespace, base_url: str, token: str) -> int:
    status, headers, payload = http_request(
        base_url, token, "GET", "/api/agent/manifest", http_timeout=args.http_timeout
    )
    return emit_result(status, headers, payload)


def cmd_current(args: argparse.Namespace, base_url: str, token: str) -> int:
    status, headers, payload = http_request(
        base_url, token, "GET", "/api/agent/runs/current", http_timeout=args.http_timeout
    )
    return emit_result(status, headers, payload)


def cmd_logs(args: argparse.Namespace, base_url: str, token: str) -> int:
    params = {"lines": str(args.lines)}
    if args.after_sequence > 0:
        params["afterSequence"] = str(args.after_sequence)
    query = urllib.parse.urlencode(params)
    status, headers, payload = http_request(
        base_url, token, "GET", f"/api/agent/logs/recent?{query}", http_timeout=args.http_timeout
    )
    return emit_result(status, headers, payload)


def cmd_call(args: argparse.Namespace, base_url: str, token: str) -> int:
    method = args.method.upper()
    if method not in ALLOWED_METHODS:
        sys.stderr.write(f"Unsupported HTTP method: {args.method!r} (allowed: {', '.join(sorted(ALLOWED_METHODS))})\n")
        return 1

    try:
        agent_path = normalize_agent_path(args.path)
    except ValueError as exc:
        sys.stderr.write(f"{exc}\n")
        return 1

    body: Any = None
    if args.json_body is not None:
        try:
            body = json.loads(args.json_body)
        except json.JSONDecodeError as exc:
            sys.stderr.write(f"Invalid --json payload: {exc}\n")
            return 1

    idem_key = args.idempotency_key
    if not idem_key and args.gen_idempotency_key:
        idem_key = f"ctl-{uuid.uuid4()}"

    status, headers, payload = http_request(
        base_url,
        token,
        method,
        agent_path,
        body=body,
        idempotency_key=idem_key,
        http_timeout=args.http_timeout,
    )
    return emit_result(status, headers, payload)


def extract_run_state(payload: Any) -> str:
    if not isinstance(payload, dict):
        return ""
    data = payload.get("data")
    if isinstance(data, dict) and isinstance(data.get("state"), str):
        return data["state"]
    if isinstance(payload.get("state"), str):
        return payload["state"]
    return ""


def cmd_poll(args: argparse.Namespace, base_url: str, token: str) -> int:
    run_id = args.run_id.strip()
    if not run_id or "/" in run_id or ".." in run_id:
        sys.stderr.write(f"Invalid run_id: {args.run_id!r}\n")
        return 1
    if args.interval <= 0:
        sys.stderr.write("--interval must be > 0\n")
        return 1
    if args.timeout <= 0:
        sys.stderr.write("--timeout must be > 0\n")
        return 1

    path = f"/api/agent/runs/{urllib.parse.quote(run_id, safe='')}"
    deadline = time.monotonic() + args.timeout
    last_state = None

    while True:
        remaining = deadline - time.monotonic()
        req_timeout = min(args.http_timeout, max(1.0, remaining))
        status, headers, payload = http_request(
            base_url, token, "GET", path, http_timeout=req_timeout
        )
        if status >= 400:
            return emit_result(status, headers, payload)

        state = extract_run_state(payload)
        if state and state != last_state:
            sys.stderr.write(f"run {run_id}: state={state}\n")
            last_state = state

        if state in TERMINAL_RUN_STATES:
            emit_result(status, headers, payload)
            return 0 if state == "succeeded" else 2

        now_remaining = deadline - time.monotonic()
        if now_remaining <= 0:
            sys.stderr.write(f"Timed out after {args.timeout}s waiting for run {run_id} (last state: {last_state or 'unknown'})\n")
            if isinstance(payload, (dict, list)):
                print(format_json(payload))
            return 124

        time.sleep(min(args.interval, now_remaining))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="la_pluma_ctl.py",
        description="Stdlib-only helper for the La Pluma HTTP Agent API (/api/agent/*).",
    )
    parser.add_argument("--url", help=f"La Pluma base URL (default: $LA_PLUMA_URL or {DEFAULT_URL})")
    parser.add_argument("--token", help="Bearer token (default: $LA_PLUMA_TOKEN or $LA_PLUMA_PAT)")
    parser.add_argument(
        "--http-timeout",
        type=float,
        default=DEFAULT_HTTP_TIMEOUT,
        help=f"Per-request HTTP socket timeout in seconds (default: {int(DEFAULT_HTTP_TIMEOUT)})",
    )

    sub = parser.add_subparsers(dest="command", required=True)

    p_status = sub.add_parser("status", help="GET /api/agent/status (?slim=true by default)")
    p_status.add_argument("--full", action="store_true", help="Include ADB/WebRTC/device probes (omits slim=true)")
    p_status.set_defaults(func=cmd_status)

    p_manifest = sub.add_parser("manifest", help="GET /api/agent/manifest")
    p_manifest.set_defaults(func=cmd_manifest)

    p_current = sub.add_parser("current", help="GET /api/agent/runs/current")
    p_current.set_defaults(func=cmd_current)

    p_logs = sub.add_parser("logs", help="GET /api/agent/logs/recent")
    p_logs.add_argument("--lines", type=int, default=80, help="Number of log lines (1-500, default: 80)")
    p_logs.add_argument("--after-sequence", type=int, default=0, help="Incremental sequence cursor (default: 0)")
    p_logs.set_defaults(func=cmd_logs)

    p_call = sub.add_parser("call", help="Call any /api/agent/* endpoint")
    p_call.add_argument("method", help="HTTP method (GET, POST, PUT, PATCH, DELETE)")
    p_call.add_argument("path", help="Agent API path (e.g. /api/agent/activity or activity)")
    p_call.add_argument("--json", dest="json_body", help="JSON request body string")
    p_call.add_argument("--idempotency-key", help="Idempotency-Key header value")
    p_call.add_argument(
        "--gen-idempotency-key",
        action="store_true",
        help="Auto-generate a UUID Idempotency-Key if --idempotency-key is not set",
    )
    p_call.set_defaults(func=cmd_call)

    p_poll = sub.add_parser("poll", help="Poll GET /api/agent/runs/<runId> until terminal state")
    p_poll.add_argument("run_id", help="Run UUID to poll")
    p_poll.add_argument("--interval", type=float, default=3.0, help="Polling interval in seconds (default: 3)")
    p_poll.add_argument("--timeout", type=float, default=300.0, help="Max total wait in seconds (default: 300)")
    p_poll.set_defaults(func=cmd_poll)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        base_url = resolve_base_url(args.url)
    except ValueError as exc:
        sys.stderr.write(f"{exc}\n")
        return 1
    token = resolve_token(args.token)

    try:
        return args.func(args, base_url, token)
    except urllib.error.URLError as exc:
        sys.stderr.write(f"Connection error ({base_url}): {exc.reason}\n")
        return 1
    except TimeoutError:
        sys.stderr.write(f"Request timed out contacting {base_url}\n")
        return 1
    except KeyboardInterrupt:
        sys.stderr.write("Interrupted\n")
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
