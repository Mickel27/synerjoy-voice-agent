"""
Registra (o lista) un troncal SIP saliente en LiveKit Cloud (ej. Twilio Elastic SIP Trunk)
para realizar llamadas telefónicas reales de prueba de forma independiente a Synerjoy.

Uso:
    # Listar troncales salientes ya registrados en tu proyecto LiveKit Cloud:
    uv run python setup_sip_trunk.py --list

    # Registrar un nuevo troncal saliente de Twilio en LiveKit Cloud:
    uv run python setup_sip_trunk.py \
        --address tu-subdominio.pstn.twilio.com \
        --number +1XXXXXXXXXX \
        --username tu_usuario_sip \
        --password tu_clave_sip
"""
from __future__ import annotations

import argparse
import asyncio
import os

from dotenv import load_dotenv
from livekit import api

load_dotenv()


async def list_trunks() -> None:
    lkapi = api.LiveKitAPI()
    try:
        res = await lkapi.sip.list_outbound_trunk(api.ListSIPOutboundTrunkRequest())
        if not res.items:
            print("No tienes troncales SIP salientes registrados todavía en LiveKit Cloud.")
            return
        print(f"Troncales SIP salientes encontrados ({len(res.items)}):")
        for t in res.items:
            print(
                f"  - ID: {t.sip_trunk_id} | Nombre: {t.name} | "
                f"Address: {t.address} | Números: {list(t.numbers)}"
            )
    finally:
        await lkapi.aclose()


async def create_trunk(
    name: str,
    address: str,
    number: str,
    username: str,
    password: str,
) -> None:
    if not number.startswith("+"):
        raise ValueError(
            f"El número de origen '{number}' debe estar en formato E.164 (ej. +14155551234)."
        )

    lkapi = api.LiveKitAPI()
    try:
        trunk_info = api.SIPOutboundTrunkInfo(
            name=name,
            address=address,
            numbers=[number],
            auth_username=username,
            auth_password=password,
        )
        res = await lkapi.sip.create_outbound_trunk(
            api.CreateSIPOutboundTrunkRequest(trunk=trunk_info)
        )
        print("\n¡Troncal SIP saliente registrado exitosamente en LiveKit Cloud!")
        print(f"  SIP_OUTBOUND_TRUNK_ID={res.sip_trunk_id}")
        print("\nCopia esa línea en tu archivo voice-agent/.env para habilitar make_call.py.")
    finally:
        await lkapi.aclose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Registra o lista troncales SIP salientes (Twilio/Telnyx) en LiveKit Cloud."
    )
    parser.add_argument("--list", action="store_true", help="Lista los troncales SIP existentes.")
    parser.add_argument("--name", default="Twilio Outbound Test (Synerjoy PoC)", help="Nombre del troncal.")
    parser.add_argument(
        "--address",
        default=os.getenv("TWILIO_SIP_TERMINATION_URI", ""),
        help="Termination SIP URI de Twilio (ej. synerjoy-test.pstn.twilio.com).",
    )
    parser.add_argument(
        "--number",
        default=os.getenv("TWILIO_FROM_NUMBER", ""),
        help="Número telefónico comprado en Twilio en formato E.164 (ej. +14155551234).",
    )
    parser.add_argument(
        "--username",
        default=os.getenv("TWILIO_SIP_USERNAME", ""),
        help="Usuario de la Credential List creada en Twilio.",
    )
    parser.add_argument(
        "--password",
        default=os.getenv("TWILIO_SIP_PASSWORD", ""),
        help="Contraseña de la Credential List creada en Twilio.",
    )

    args = parser.parse_args()

    if args.list:
        asyncio.run(list_trunks())
        return

    missing = [
        flag
        for flag, val in [
            ("--address", args.address),
            ("--number", args.number),
            ("--username", args.username),
            ("--password", args.password),
        ]
        if not val
    ]
    if missing:
        parser.error(f"Faltan parámetros requeridos: {', '.join(missing)}")

    asyncio.run(
        create_trunk(
            name=args.name,
            address=args.address,
            number=args.number,
            username=args.username,
            password=args.password,
        )
    )


if __name__ == "__main__":
    main()
