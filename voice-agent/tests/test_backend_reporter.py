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
    detect_colombian_voicemail,
    parse_dispatch_context_and_deudor,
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
