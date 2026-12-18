from __future__ import annotations

import hashlib
import hmac
import json
import sys
from pathlib import Path

# Permitir importar módulos de voice-agent directamente sin paquete instalado
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend_reporter import (
    build_call_report_payload,
    classify_sip_failure,
    detect_colombian_voicemail,
    extract_sip_participant_info,
    parse_dispatch_context_and_deudor,
    resolve_inbound_call,
    sign_internal_payload,
)
from models import CallState


def test_detect_colombian_voicemail_matches_carrier_prompts() -> None:
    assert detect_colombian_voicemail("Su llamada está siendo transferida al buzón de mensajes")
    assert detect_colombian_voicemail("El número que marcó no está disponible, deje su mensaje después del tono")
    assert detect_colombian_voicemail("Correo de voz Movistar, grabe su mensaje")
    assert not detect_colombian_voicemail("Aló, buenas tardes, ¿quién habla?")
    assert not detect_colombian_voicemail("Sí señor, con Carlos")
    assert not detect_colombian_voicemail("ok")


def test_parse_dispatch_context_and_deudor_from_dialer_metadata() -> None:
    raw = json.dumps(
        {
            "callId": "call-uuid-1",
            "tenantId": "tenant-uuid-1",
            "campaignId": "camp-uuid-1",
            "contactId": "cnt-uuid-1",
            "agentType": "intent",
            "leaseId": "lease-abc",
            "concurrencyResource": "pool:shared:calls",
            "destinationE164": "+573001234567",
            "id_obligacion": "OBL-999",
            "cedula_ultimos_4": "4321",
            "nombre_deudor": "María López",
            "entidad_mandante": "Banco Demo",
            "saldo_total_cop": "2000000",
            "piso_minimo_quita_cop": "1600000",
            "dias_mora": "45",
            "max_cuotas": "3",
        }
    )

    ctx, deudor = parse_dispatch_context_and_deudor(raw)
    assert ctx.call_id == "call-uuid-1"
    assert ctx.tenant_id == "tenant-uuid-1"
    assert ctx.lease_id == "lease-abc"
    assert ctx.concurrency_resource == "pool:shared:calls"
    assert deudor.nombre_deudor == "María López"
    assert deudor.saldo_total_cop == 2_000_000
    assert deudor.piso_minimo_quita_cop == 1_600_000


def test_sign_internal_payload_matches_backend_hmac_contract() -> None:
    raw = '{"status":"completed"}'
    secret = "synerjoy-dev-internal-secret-change-me"
    headers = sign_internal_payload(raw, secret, timestamp_sec=1_765_000_000)

    expected = hmac.new(
        secret.encode("utf-8"),
        f"1765000000.{raw}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    assert headers["x-synerjoy-timestamp"] == "1765000000"
    assert headers["x-synerjoy-signature"] == expected


def test_build_call_report_payload_includes_agreement_and_usage() -> None:
    ctx, deudor = parse_dispatch_context_and_deudor(
        json.dumps(
            {
                "callId": "c1",
                "tenantId": "t1",
                "campaignId": "camp1",
                "contactId": "cnt1",
                "leaseId": "l1",
                "concurrencyResource": "pool:shared:calls",
                "destinationE164": "+573001234567",
            }
        )
    )
    state = CallState(deudor=deudor)
    state.identidad_verificada = True
    state.amd_result = "human"
    state.tipificacion_final = "PROMESA_PAGO"
    state.acuerdo_registrado = {
        "id_obligacion": deudor.id_obligacion,
        "monto_cop": 1_480_000,
        "fecha_compromiso": "2026-12-20",
        "cuotas": 1,
    }
    state.token_usage.append(
        {
            "provider": "google",
            "model": "gemini-2.5-flash",
            "operation": "llm",
            "inputTokens": 450,
            "outputTokens": 120,
        }
    )

    payload = build_call_report_payload(
        context=ctx,
        state=state,
        room_name="synerjoy-room-1",
        status="completed",
        duration_seconds=84.2,
    )

    assert payload["tenantId"] == "t1"
    assert payload["amdResult"] == "human"
    assert payload["durationSeconds"] == 84
    assert payload["leaseId"] == "l1"
    assert payload["concurrencyResource"] == "pool:shared:calls"
    assert payload["paymentAgreement"]["agreedAmountCop"] == 1_480_000
    assert payload["paymentAgreement"]["discountPct"] == 20.0
    assert len(payload["tokenUsage"]) == 1


def test_extract_sip_participant_info_parses_livekit_sip_attributes() -> None:
    info = extract_sip_participant_info(
        {
            "sip.phoneNumber": "+573001234567",
            "sip.trunkPhoneNumber": "+14155550100",
            "sip.callID": "SCL_998877",
            "sip.trunkID": "ST_INBOUND_1",
            "sip.h.X-Synerjoy-Tenant": "synerjoy-demo",
            "sip.h.X-Agent-Type": "rag",
            "sip.h.x-synerjoy-campaign": "camp-42",
            "sip.callStatus": "active",
        },
        participant_identity="sip_+573001234567",
    )

    assert info["from_number"] == "+573001234567"
    assert info["to_number"] == "+14155550100"
    assert info["livekit_sip_call_id"] == "SCL_998877"
    assert info["trunk_id"] == "ST_INBOUND_1"
    assert info["participant_identity"] == "sip_+573001234567"
    assert info["sip_headers"] == {
        "x-synerjoy-tenant": "synerjoy-demo",
        "x-agent-type": "rag",
        "x-synerjoy-campaign": "camp-42",
    }


def test_build_call_report_payload_supports_inbound_direction_and_sip_headers() -> None:
    ctx, deudor = parse_dispatch_context_and_deudor(
        json.dumps(
            {
                "callId": "call-in-1",
                "tenantId": "tenant-1",
                "campaignId": "camp-1",
                "contactId": "cnt-1",
                "direction": "inbound",
                "fromNumber": "+573001234567",
                "toNumber": "+576015550100",
                "livekitSipCallId": "SCL_123",
                "leaseId": "lease-in-1",
                "concurrencyResource": "pool:shared:calls",
                "sipHeaders": {"x-synerjoy-tenant": "synerjoy-demo"},
            }
        )
    )
    state = CallState(deudor=deudor, direction="inbound", amd_result="human")

    payload = build_call_report_payload(
        context=ctx,
        state=state,
        room_name="inbound-_+573001234567_abc",
        status="completed",
        duration_seconds=42.7,
    )

    assert payload["direction"] == "inbound"
    assert payload["fromNumber"] == "+573001234567"
    assert payload["toNumber"] == "+576015550100"
    assert payload["livekitSipCallId"] == "SCL_123"
    assert payload["sipHeaders"] == {"x-synerjoy-tenant": "synerjoy-demo"}
    assert payload["amdResult"] == "human"


def test_resolve_inbound_call_parses_accepted_and_rejected_responses(monkeypatch) -> None:
    import asyncio
    import httpx

    captured_headers: dict[str, str] = {}

    class FakeResponse:
        def __init__(self, payload: dict, status_code: int = 200) -> None:
            self._payload = payload
            self.status_code = status_code
            self.text = json.dumps(payload)

        @property
        def is_success(self) -> bool:
            return 200 <= self.status_code < 300

        def json(self) -> dict:
            return self._payload

    def make_client(response_payload: dict):
        class FakeClient:
            def __init__(self, *args, **kwargs) -> None:
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args) -> None:
                return None

            async def post(self, url: str, content: bytes, headers: dict[str, str]):
                captured_headers.clear()
                captured_headers.update(headers)
                assert url.endswith("/internal/inbound/resolve")
                return FakeResponse(response_payload)

        return FakeClient

    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        make_client(
            {
                "accepted": True,
                "callId": "call-in-99",
                "tenantId": "tenant-uuid-1",
                "tenantSlug": "synerjoy-demo",
                "campaignId": "camp-uuid-1",
                "contactId": "cnt-uuid-1",
                "agentType": "intent",
                "callerIdentified": True,
                "fromNumber": "+573001234567",
                "toNumber": "+576015550100",
                "leaseId": "lease-in-99",
                "concurrencyResource": "pool:shared:calls",
                "routingReason": "did_rule",
                "sipHeaders": {"x-synerjoy-tenant": "synerjoy-demo"},
                "contactMetadata": {
                    "id_obligacion": "OBL-IN-1",
                    "nombre_deudor": "Laura Pérez",
                    "cedula_ultimos_4": "1234",
                    "saldo_total_cop": "950000",
                    "piso_minimo_quita_cop": "760000",
                    "dias_mora": "21",
                },
            }
        ),
    )

    accepted, ctx, deudor, reason = asyncio.run(
        resolve_inbound_call(
            backend_api_url="http://backend-api:3000",
            internal_secret="synerjoy-dev-internal-secret-change-me",
            room_name="inbound-_+573001234567_xyz",
            from_number="+573001234567",
            to_number="+576015550100",
            sip_headers={"x-synerjoy-tenant": "synerjoy-demo"},
        )
    )

    assert accepted is True
    assert reason is None
    assert "x-synerjoy-signature" in captured_headers
    assert ctx.call_id == "call-in-99"
    assert ctx.direction == "inbound"
    assert ctx.caller_identified is True
    assert ctx.lease_id == "lease-in-99"
    assert deudor.nombre_deudor == "Laura Pérez"
    assert deudor.saldo_total_cop == 950_000

    # Caso rechazo por límite de concurrencia
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        make_client(
            {
                "accepted": False,
                "reason": "CONCURRENCY_LIMIT_REACHED",
                "callId": "call-in-100",
                "tenantId": "tenant-uuid-1",
                "tenantSlug": "synerjoy-demo",
                "agentType": "intent",
                "callerIdentified": False,
            }
        ),
    )

    accepted2, ctx2, _deudor2, reason2 = asyncio.run(
        resolve_inbound_call(
            backend_api_url="http://backend-api:3000",
            internal_secret="synerjoy-dev-internal-secret-change-me",
            room_name="inbound-_+573001234567_full",
            from_number="+573001234567",
        )
    )
    assert accepted2 is False
    assert reason2 == "CONCURRENCY_LIMIT_REACHED"
    assert ctx2.caller_identified is False


def test_classify_sip_failure_maps_busy_no_answer_transient_and_permanent_codes() -> None:
    assert classify_sip_failure({"sip.callStatusCode": "486", "sip.callStatus": "hangup"}) == (
        "busy",
        "OCUPADO",
        "486 hangup",
    )
    assert classify_sip_failure({"sip.callStatusCode": "480", "sip.disconnectReason": "Temporarily Unavailable"}) == (
        "no_answer",
        "NO_CONTESTA",
        "480 Temporarily Unavailable",
    )
    assert classify_sip_failure({}, timed_out=True) == (
        "no_answer",
        "NO_CONTESTA",
        "408 Request Timeout",
    )
    assert classify_sip_failure({"sip.callStatusCode": "503", "sip.disconnectReason": "Service Unavailable"}) == (
        "failed",
        "FALLO_SIP_TRANSITORIO",
        "503 Service Unavailable",
    )
    assert classify_sip_failure({"sip.callStatusCode": "404", "sip.disconnectReason": "Not Found"}) == (
        "failed",
        "FALLO_SIP_PERMANENTE",
        "404 Not Found",
    )


def test_extract_sip_info_captures_twilio_call_sid_and_report_includes_hangup_cause() -> None:
    info = extract_sip_participant_info(
        {
            "sip.callID": "SCL_TWILIO_1",
            "sip.twilio.callSid": "CA1234567890abcdef",
        }
    )
    assert info["twilio_call_sid"] == "CA1234567890abcdef"
    assert info["sip_headers"]["x-twilio-callsid"] == "CA1234567890abcdef"

    ctx, deudor = parse_dispatch_context_and_deudor(
        json.dumps({"callId": "c-busy-1", "tenantId": "t1", "destinationE164": "+573001234567"})
    )
    state = CallState(
        deudor=deudor,
        final_status="busy",
        tipificacion_final="OCUPADO",
        sip_hangup_cause="486 Busy Here",
    )
    payload = build_call_report_payload(
        context=ctx,
        state=state,
        room_name="synerjoy-busy-1",
        status="busy",
        duration_seconds=0,
    )
    assert payload["status"] == "busy"
    assert payload["sipHangupCause"] == "486 Busy Here"
    assert payload["dispositionCode"] == "OCUPADO"
