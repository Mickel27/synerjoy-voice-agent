"""
Dispara una llamada telefónica saliente REAL hacia un celular en Colombia
usando LiveKit SIP Trunk y le inyecta los datos del deudor al agente IA.

Uso:
    uv run python make_call.py +573001234567
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid

from dotenv import load_dotenv
from livekit import api

from models import DeudorCase

load_dotenv()


async def launch_outbound_call(phone_number: str) -> None:
    trunk_id = os.getenv("SIP_OUTBOUND_TRUNK_ID")
    if not trunk_id:
        raise RuntimeError(
            "Falta SIP_OUTBOUND_TRUNK_ID en tu archivo .env. "
            "Configura primero tu troncal SIP en LiveKit Cloud."
        )

    deudor = DeudorCase.demo_default()
    room_name = f"cobranza-{deudor.id_obligacion}-{uuid.uuid4().hex[:6]}"
    metadata = json.dumps(
        {
            "id_obligacion": deudor.id_obligacion,
            "cedula_ultimos_4": deudor.cedula_ultimos_4,
            "nombre_deudor": deudor.nombre_deudor,
            "entidad_mandante": deudor.entidad_mandante,
            "producto": deudor.producto,
            "dias_mora": deudor.dias_mora,
            "saldo_total_cop": deudor.saldo_total_cop,
            "piso_minimo_quita_cop": deudor.piso_minimo_quita_cop,
            "max_cuotas": deudor.max_cuotas,
            "dias_max_promesa": deudor.dias_max_promesa,
        },
        ensure_ascii=False,
    )

    lkapi = api.LiveKitAPI()
    try:
        # 1. Despachar el agente Python a la sala con los datos del Excel
        await lkapi.agent_dispatch.create_dispatch(
            api.CreateAgentDispatchRequest(
                agent_name="synerjoy-cobranza-agent",
                room=room_name,
                metadata=metadata,
            )
        )

        # 2. Marcar al celular real por SIP Trunk
        print(f"Marcando a {phone_number} en sala {room_name}...")
        sip_participant = await lkapi.sip.create_sip_participant(
            api.CreateSIPParticipantRequest(
                sip_trunk_id=trunk_id,
                sip_call_to=phone_number,
                room_name=room_name,
                participant_identity=f"deudor-{deudor.id_obligacion}",
                participant_name=deudor.nombre_deudor,
                play_dialtone=False,
            )
        )
        print("Llamada iniciada correctamente:", sip_participant.sip_call_id)
    finally:
        await lkapi.aclose()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Uso: uv run python make_call.py +573001234567")
        sys.exit(1)
    asyncio.run(launch_outbound_call(sys.argv[1]))
