"""Docker entrypoint wrapper para voicebot-intent (#4).

- Si TELEPHONY_PROVIDER=livekit y existen credenciales de LiveKit, inicia el worker
  real `agent.py start` conectado a LiveKit Cloud.
- En modo local sin credenciales (TELEPHONY_PROVIDER=mock o sin LIVEKIT_API_KEY),
  mantiene el contenedor sano en modo standby con endpoint HTTP `/health` en puerto 8081
  para no romper `docker compose up` en entornos de desarrollo/CI.
"""
from __future__ import annotations

import http.server
import json
import logging
import os
import subprocess
import sys
import threading

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("voicebot-intent-entrypoint")


class HealthHandler(http.server.BaseHTTPRequestHandler):
    mode = "standby"

    def do_GET(self) -> None:
        if self.path == "/health":
            body = json.dumps(
                {
                    "status": "ok",
                    "service": "voicebot-intent",
                    "mode": self.mode,
                    "agentName": os.getenv(
                        "LIVEKIT_AGENT_NAME", "synerjoy-cobranza-agent"
                    ),
                }
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, format: str, *args: object) -> None:
        return


def start_health_server(port: int, mode: str) -> http.server.HTTPServer:
    HealthHandler.mode = mode
    server = http.server.HTTPServer(("0.0.0.0", port), HealthHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


def main() -> int:
    health_port = int(os.getenv("VOICEBOT_HEALTH_PORT", "8081"))
    provider = os.getenv("TELEPHONY_PROVIDER", "mock").strip().lower()
    has_livekit = bool(
        os.getenv("LIVEKIT_URL", "").strip()
        and os.getenv("LIVEKIT_API_KEY", "").strip()
        and os.getenv("LIVEKIT_API_SECRET", "").strip()
    )

    if provider == "livekit" and has_livekit:
        logger.info("Iniciando voicebot-intent conectado a LiveKit Cloud...")
        start_health_server(health_port, mode="livekit")
        proc = subprocess.run(
            [sys.executable, "agent.py", "start"],
            check=False,
        )
        return proc.returncode

    logger.info(
        "voicebot-intent en modo standby (TELEPHONY_PROVIDER=%s, livekit_configured=%s). "
        "Configura TELEPHONY_PROVIDER=livekit y LIVEKIT_* para conectar el worker LiveKit.",
        provider,
        has_livekit,
    )
    server = start_health_server(health_port, mode="standby")
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        server.shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
