from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import httpx

from models import CallState, DeudorCase

logger = logging.getLogger("synerjoy-backend-reporter")

# Frases típicas de buzón de voz de operadores móviles en Colombia (Claro, Movistar, Tigo, WOM, ETB)
VOICEMAIL_PATTERNS: tuple[str, ...] = (
    "buzon de mensajes",
    "buzon de voz",
    "casilla de voz",
    "despues del tono",
    "deje su mensaje",
    "grabe su mensaje",
    "el numero que marco",
    "no esta disponible",
    "apagado o fuera del area",
    "fuera del area de cobertura",
    "fuera de servicio",
    "comunicacion con el usuario",
    "su llamada esta siendo transferida al buzon",
    "transferida al correo de voz",
    "correo de voz",
)


def _normalize_spanish_text(text: str) -> str:
    lowered = text.lower().strip()
    nfkd = unicodedata.normalize("NFKD", lowered)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def detect_colombian_voicemail(utterance: str) -> bool:
    """Detecta de forma temprana frases de buzón de voz de operadores colombianos (AMD)."""
    if not utterance or len(utterance.strip()) < 6:
        return False
    normalized = _normalize_spanish_text(utterance)
    return any(pattern in normalized for pattern in VOICEMAIL_PATTERNS)


@dataclass
class CallDispatchContext:
    call_id: str | None = None
    tenant_id: str | None = None
    campaign_id: str | None = None
    contact_id: str | None = None
    agent_type: str = "intent"
    lease_id: str | None = None
    concurrency_resource: str | None = None
    destination_e164: str | None = None


def parse_dispatch_context_and_deudor(
    raw_metadata: str | None,
) -> tuple[CallDispatchContext, DeudorCase]:
    """Extrae el contexto de orquestación del dialer y los datos del deudor desde job.metadata."""
    if not raw_metadata:
        return CallDispatchContext(), DeudorCase.demo_default()

    try:
        data = json.loads(raw_metadata)
        if not isinstance(data, dict):
            return CallDispatchContext(), DeudorCase.demo_default()
    except Exception as exc:
        logger.warning("Metadata JSON inválida (%s), usando caso demo.", exc)
        return CallDispatchContext(), DeudorCase.demo_default()

    context = CallDispatchContext(
        call_id=str(data["callId"]) if data.get("callId") else None,
        tenant_id=str(data["tenantId"]) if data.get("tenantId") else None,
        campaign_id=str(data["campaignId"]) if data.get("campaignId") else None,
        contact_id=str(data["contactId"]) if data.get("contactId") else None,
        agent_type=str(data.get("agentType", "intent")),
        lease_id=str(data["leaseId"]) if data.get("leaseId") else None,
        concurrency_resource=(
            str(data["concurrencyResource"])
            if data.get("concurrencyResource")
            else None
        ),
        destination_e164=(
            str(data["destinationE164"]) if data.get("destinationE164") else None
        ),
    )

    default_case = DeudorCase.demo_default()
    try:
        deudor = DeudorCase(
            id_obligacion=str(data.get("id_obligacion", default_case.id_obligacion)),
            cedula_ultimos_4=str(
                data.get("cedula_ultimos_4", default_case.cedula_ultimos_4)
            ),
            nombre_deudor=str(data.get("nombre_deudor", default_case.nombre_deudor)),
            entidad_mandante=str(
                data.get("entidad_mandante", default_case.entidad_mandante)
            ),
            producto=str(data.get("producto", default_case.producto)),
            dias_mora=int(data.get("dias_mora", default_case.dias_mora)),
            saldo_total_cop=int(
                float(data.get("saldo_total_cop", default_case.saldo_total_cop))
            ),
            piso_minimo_quita_cop=int(
                float(
                    data.get(
                        "piso_minimo_quita_cop", default_case.piso_minimo_quita_cop
                    )
                )
            ),
            max_cuotas=int(data.get("max_cuotas", default_case.max_cuotas)),
            dias_max_promesa=int(
                data.get("dias_max_promesa", default_case.dias_max_promesa)
            ),
        )
    except Exception as exc:
        logger.warning("Datos de deudor incompletos (%s), usando caso demo.", exc)
        deudor = default_case

    return context, deudor


def sign_internal_payload(
    raw_body: str, secret: str, timestamp_sec: int | None = None
) -> dict[str, str]:
    """Firma HMAC-SHA256 idéntica al contrato de InternalHmacGuard en backend-api."""
    ts = int(time.time()) if timestamp_sec is None else int(timestamp_sec)
    message = f"{ts}.{raw_body}".encode("utf-8")
    signature = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return {
        "x-synerjoy-timestamp": str(ts),
        "x-synerjoy-signature": signature,
    }


def build_call_report_payload(
    context: CallDispatchContext,
    state: CallState,
    room_name: str,
    status: str,
    duration_seconds: float,
    ended_at: datetime | None = None,
) -> dict[str, Any]:
    """Construye el payload compatible con POST /internal/calls/:callId/report."""
    now = ended_at or datetime.now(timezone.utc)

    payload: dict[str, Any] = {
        "tenantId": context.tenant_id or "unknown-tenant",
        "agentType": "rag" if context.agent_type == "rag" else "intent",
        "direction": "outbound",
        "status": status,
        "livekitRoomName": room_name,
        "amdResult": state.amd_result,
        "durationSeconds": max(0, round(duration_seconds)),
        "transcript": state.transcript,
        "endedAt": now.isoformat(),
    }

    if context.campaign_id:
        payload["campaignId"] = context.campaign_id
    if context.contact_id:
        payload["contactId"] = context.contact_id
    if context.destination_e164:
        payload["toNumber"] = context.destination_e164
    if context.lease_id:
        payload["leaseId"] = context.lease_id
    if context.concurrency_resource:
        payload["concurrencyResource"] = context.concurrency_resource
    if state.tipificacion_final:
        payload["dispositionCode"] = state.tipificacion_final
    if state.started_at:
        payload["startedAt"] = state.started_at.isoformat()
    if state.answered_at:
        payload["answeredAt"] = state.answered_at.isoformat()

    payload["negotiation"] = {
        "identityVerified": state.identidad_verificada,
        "offersPresented": state.offers_presented,
        "objectionsDetected": state.objections_detected,
        "summary": state.resumen_final or (
            f"Eventos: {', '.join(state.historial_eventos)}"
            if state.historial_eventos
            else "Llamada finalizada"
        ),
    }

    if state.acuerdo_registrado:
        agreed_amount = int(state.acuerdo_registrado["monto_cop"])
        discount_pct = 0.0
        if state.deudor.saldo_total_cop > 0 and agreed_amount < state.deudor.saldo_total_cop:
            discount_pct = round(
                (1 - (agreed_amount / state.deudor.saldo_total_cop)) * 100, 2
            )
        payload["paymentAgreement"] = {
            "agreedAmountCop": agreed_amount,
            "discountPct": max(0.0, discount_pct),
            "installmentsCount": int(state.acuerdo_registrado.get("cuotas", 1)),
            "firstDueDate": str(state.acuerdo_registrado["fecha_compromiso"]),
            "paymentChannel": "canal_oficial_banco",
            "notes": state.resumen_final or "Acuerdo registrado por voicebot-intent",
        }

    if state.token_usage:
        payload["tokenUsage"] = state.token_usage

    return payload


async def send_call_report(
    backend_api_url: str,
    internal_secret: str,
    call_id: str,
    payload: dict[str, Any],
    timeout_seconds: float = 10.0,
) -> bool:
    """Envía el reporte de cierre firmado con HMAC-SHA256 hacia backend-api."""
    if not backend_api_url or not call_id:
        return False

    url = f"{backend_api_url.rstrip('/')}/internal/calls/{call_id}/report"
    raw_body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    headers = {
        "content-type": "application/json",
        **sign_internal_payload(raw_body, internal_secret),
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_seconds) as client:
            response = await client.post(url, content=raw_body.encode("utf-8"), headers=headers)
            if response.is_success:
                logger.info(
                    "Reporte de llamada enviado exitosamente callId=%s status=%s",
                    call_id,
                    response.status_code,
                )
                return True
            logger.error(
                "Error reportando llamada callId=%s HTTP=%s body=%s",
                call_id,
                response.status_code,
                response.text[:300],
            )
            return False
    except Exception as exc:
        logger.error("Excepción enviando reporte callId=%s: %s", call_id, exc)
        return False
