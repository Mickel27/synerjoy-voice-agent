from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
import unicodedata
from dataclasses import dataclass, field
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
    tenant_slug: str | None = None
    campaign_id: str | None = None
    contact_id: str | None = None
    agent_id: str | None = None
    agent_type: str = "intent"
    direction: str = "outbound"
    lease_id: str | None = None
    concurrency_resource: str | None = None
    destination_e164: str | None = None
    from_number: str | None = None
    to_number: str | None = None
    livekit_sip_call_id: str | None = None
    sip_headers: dict[str, str] = field(default_factory=dict)
    caller_identified: bool = True
    routing_reason: str | None = None


def build_deudor_from_metadata(data: dict[str, Any] | None) -> DeudorCase:
    """Construye un DeudorCase a partir de un diccionario de metadata (dialer o inbound resolve)."""
    default_case = DeudorCase.demo_default()
    if not data or not isinstance(data, dict):
        return default_case

    try:
        return DeudorCase(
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
        return default_case


def build_unknown_inbound_deudor(entidad: str = "Synerjoy") -> DeudorCase:
    """Placeholder seguro cuando una llamada entrante no corresponde a un titular registrado."""
    return DeudorCase(
        id_obligacion="SIN_IDENTIFICAR",
        cedula_ultimos_4="0000",
        nombre_deudor="Cliente",
        entidad_mandante=entidad,
        producto="Obligación financiera",
        dias_mora=0,
        saldo_total_cop=0,
        piso_minimo_quita_cop=0,
        max_cuotas=1,
        dias_max_promesa=5,
    )


def parse_dispatch_context_and_deudor(
    raw_metadata: str | None,
) -> tuple[CallDispatchContext, DeudorCase]:
    """Extrae el contexto de orquestación (dialer outbound o dispatch rule inbound) desde job.metadata."""
    if not raw_metadata:
        return CallDispatchContext(), DeudorCase.demo_default()

    try:
        data = json.loads(raw_metadata)
        if not isinstance(data, dict):
            return CallDispatchContext(), DeudorCase.demo_default()
    except Exception as exc:
        logger.warning("Metadata JSON inválida (%s), usando caso demo.", exc)
        return CallDispatchContext(), DeudorCase.demo_default()

    raw_direction = str(data.get("direction", "outbound")).strip().lower()
    direction = "inbound" if raw_direction == "inbound" else "outbound"

    raw_sip_headers = data.get("sipHeaders")
    sip_headers = (
        {str(k): str(v) for k, v in raw_sip_headers.items() if v is not None}
        if isinstance(raw_sip_headers, dict)
        else {}
    )

    context = CallDispatchContext(
        call_id=str(data["callId"]) if data.get("callId") else None,
        tenant_id=str(data["tenantId"]) if data.get("tenantId") else None,
        tenant_slug=str(data["tenantSlug"]) if data.get("tenantSlug") else None,
        campaign_id=str(data["campaignId"]) if data.get("campaignId") else None,
        contact_id=str(data["contactId"]) if data.get("contactId") else None,
        agent_id=str(data["agentId"]) if data.get("agentId") else None,
        agent_type=str(data.get("agentType", "intent")),
        direction=direction,
        lease_id=str(data["leaseId"]) if data.get("leaseId") else None,
        concurrency_resource=(
            str(data["concurrencyResource"])
            if data.get("concurrencyResource")
            else None
        ),
        destination_e164=(
            str(data["destinationE164"]) if data.get("destinationE164") else None
        ),
        from_number=str(data["fromNumber"]) if data.get("fromNumber") else None,
        to_number=str(data["toNumber"]) if data.get("toNumber") else None,
        livekit_sip_call_id=(
            str(data["livekitSipCallId"]) if data.get("livekitSipCallId") else None
        ),
        sip_headers=sip_headers,
    )

    deudor = build_deudor_from_metadata(data)
    return context, deudor


def extract_sip_participant_info(
    attributes: dict[str, str] | None,
    participant_identity: str | None = None,
) -> dict[str, Any]:
    """Extrae número llamante, DID marcado, ID SIP y cabeceras `sip.h.*` de un participante SIP de LiveKit."""
    attrs = attributes or {}
    sip_headers: dict[str, str] = {}
    for key, value in attrs.items():
        if not value:
            continue
        lowered = key.lower()
        if lowered.startswith("sip.h."):
            header_name = lowered[len("sip.h.") :]
            if header_name:
                sip_headers[header_name] = str(value).strip()

    from_number = (
        attrs.get("sip.phoneNumber")
        or attrs.get("sip.fromUser")
        or attrs.get("sip.callerNumber")
        or ""
    ).strip()
    to_number = (
        attrs.get("sip.trunkPhoneNumber")
        or attrs.get("sip.toUser")
        or ""
    ).strip()
    sip_call_id = (attrs.get("sip.callID") or attrs.get("sip.callId") or "").strip()
    trunk_id = (attrs.get("sip.trunkID") or attrs.get("sip.trunkId") or "").strip()
    twilio_call_sid = (
        attrs.get("sip.twilio.callSid") or attrs.get("sip.h.X-Twilio-CallSid") or ""
    ).strip()
    if twilio_call_sid and "x-twilio-callsid" not in sip_headers:
        sip_headers["x-twilio-callsid"] = twilio_call_sid

    return {
        "from_number": from_number or None,
        "to_number": to_number or None,
        "livekit_sip_call_id": sip_call_id or None,
        "trunk_id": trunk_id or None,
        "twilio_call_sid": twilio_call_sid or None,
        "participant_identity": participant_identity,
        "sip_headers": sip_headers,
    }


def classify_sip_failure(
    attributes: dict[str, str] | None,
    *,
    timed_out: bool = False,
) -> tuple[str, str, str]:
    """Clasifica una llamada SIP no contestada en (status, disposition_code, sip_hangup_cause)."""
    attrs = attributes or {}
    raw_code = (
        attrs.get("sip.callStatusCode")
        or attrs.get("sip.statusCode")
        or ""
    ).strip()
    raw_status = (attrs.get("sip.callStatus") or "").strip()
    raw_reason = (attrs.get("sip.disconnectReason") or "").strip()

    code_num: int | None = None
    if raw_code.isdigit():
        code_num = int(raw_code)

    cause_parts = [p for p in (raw_code, raw_reason or raw_status) if p]
    cause_label = " ".join(cause_parts) if cause_parts else (
        "408 Request Timeout" if timed_out else "480 No Answer"
    )

    if code_num in (486, 600):
        return "busy", "OCUPADO", cause_label
    if code_num in (408, 480, 487) or timed_out:
        return "no_answer", "NO_CONTESTA", cause_label
    if code_num in (400, 401, 403, 404, 410, 484, 603, 604, 606):
        return "failed", "FALLO_SIP_PERMANENTE", cause_label
    if code_num in (500, 502, 503, 504):
        return "failed", "FALLO_SIP_TRANSITORIO", cause_label
    if raw_status.lower() == "failed":
        return "failed", "FALLO_SIP", cause_label
    return "no_answer", "NO_CONTESTA", cause_label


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


async def resolve_inbound_call(
    *,
    backend_api_url: str,
    internal_secret: str,
    room_name: str,
    from_number: str | None = None,
    to_number: str | None = None,
    livekit_sip_call_id: str | None = None,
    trunk_id: str | None = None,
    participant_identity: str | None = None,
    tenant_id: str | None = None,
    tenant_slug: str | None = None,
    agent_type: str | None = None,
    sip_headers: dict[str, str] | None = None,
    timeout_seconds: float = 8.0,
) -> tuple[bool, CallDispatchContext, DeudorCase, str | None]:
    """Consulta POST /internal/inbound/resolve para identificar tenant, titular y adquirir cupo compartido."""
    fallback_ctx = CallDispatchContext(
        tenant_id=tenant_id,
        tenant_slug=tenant_slug,
        agent_type=agent_type or "intent",
        direction="inbound",
        from_number=from_number,
        to_number=to_number,
        livekit_sip_call_id=livekit_sip_call_id,
        sip_headers=dict(sip_headers or {}),
        caller_identified=False,
    )

    if not backend_api_url:
        logger.info(
            "BACKEND_API_URL no configurado; usando contexto inbound demo para sala=%s",
            room_name,
        )
        fallback_ctx.caller_identified = True
        return True, fallback_ctx, DeudorCase.demo_default(), None

    body: dict[str, Any] = {"roomName": room_name}
    if from_number:
        body["fromNumber"] = from_number
    if to_number:
        body["toNumber"] = to_number
    if livekit_sip_call_id:
        body["livekitSipCallId"] = livekit_sip_call_id
    if trunk_id:
        body["trunkId"] = trunk_id
    if participant_identity:
        body["participantIdentity"] = participant_identity
    if tenant_id:
        body["tenantId"] = tenant_id
    if tenant_slug:
        body["tenantSlug"] = tenant_slug
    if agent_type in ("intent", "rag"):
        body["agentType"] = agent_type
    if sip_headers:
        body["sipHeaders"] = sip_headers

    url = f"{backend_api_url.rstrip('/')}/internal/inbound/resolve"
    raw_body = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    headers = {
        "content-type": "application/json",
        "x-correlation-id": room_name,
        **sign_internal_payload(raw_body, internal_secret),
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_seconds) as client:
            response = await client.post(
                url, content=raw_body.encode("utf-8"), headers=headers
            )
            if not response.is_success:
                logger.error(
                    "Error resolviendo llamada inbound room=%s HTTP=%s body=%s",
                    room_name,
                    response.status_code,
                    response.text[:300],
                )
                return (
                    True,
                    fallback_ctx,
                    build_unknown_inbound_deudor(),
                    None,
                )

            data = response.json()
    except Exception as exc:
        logger.error(
            "Excepción consultando /internal/inbound/resolve room=%s: %s",
            room_name,
            exc,
        )
        return True, fallback_ctx, build_unknown_inbound_deudor(), None

    accepted = bool(data.get("accepted", True))
    caller_identified = bool(data.get("callerIdentified", False))
    contact_metadata = data.get("contactMetadata")

    resolved_ctx = CallDispatchContext(
        call_id=data.get("callId"),
        tenant_id=data.get("tenantId") or tenant_id,
        tenant_slug=data.get("tenantSlug") or tenant_slug,
        campaign_id=data.get("campaignId"),
        contact_id=data.get("contactId"),
        agent_id=data.get("agentId"),
        agent_type=str(data.get("agentType") or agent_type or "intent"),
        direction="inbound",
        lease_id=data.get("leaseId"),
        concurrency_resource=data.get("concurrencyResource"),
        from_number=data.get("fromNumber") or from_number,
        to_number=data.get("toNumber") or to_number,
        livekit_sip_call_id=livekit_sip_call_id,
        sip_headers=dict(data.get("sipHeaders") or sip_headers or {}),
        caller_identified=caller_identified,
        routing_reason=data.get("routingReason"),
    )

    if caller_identified and isinstance(contact_metadata, dict):
        deudor = build_deudor_from_metadata(contact_metadata)
    else:
        entidad = str(data.get("tenantName") or "Synerjoy")
        deudor = build_unknown_inbound_deudor(entidad=entidad)

    reason = data.get("reason") if not accepted else None
    return accepted, resolved_ctx, deudor, reason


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
    direction = "inbound" if context.direction == "inbound" else "outbound"

    payload: dict[str, Any] = {
        "tenantId": context.tenant_id or "unknown-tenant",
        "agentType": "rag" if context.agent_type == "rag" else "intent",
        "direction": direction,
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
    if context.agent_id:
        payload["agentId"] = context.agent_id
    if context.from_number:
        payload["fromNumber"] = context.from_number
    to_number = context.to_number or context.destination_e164
    if to_number:
        payload["toNumber"] = to_number
    if context.livekit_sip_call_id:
        payload["livekitSipCallId"] = context.livekit_sip_call_id
    if context.sip_headers:
        payload["sipHeaders"] = context.sip_headers
    if context.lease_id:
        payload["leaseId"] = context.lease_id
    if context.concurrency_resource:
        payload["concurrencyResource"] = context.concurrency_resource
    if state.tipificacion_final:
        payload["dispositionCode"] = state.tipificacion_final
    if state.sip_hangup_cause:
        payload["sipHangupCause"] = state.sip_hangup_cause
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
        "x-correlation-id": call_id,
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
