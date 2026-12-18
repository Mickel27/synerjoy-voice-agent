"""
Registra, lista o elimina el troncal SIP entrante (SIP Inbound Trunk) y la regla de despacho
(SIP Dispatch Rule) en LiveKit Cloud para recibir llamadas entrantes y transferidas desde
Twilio, Asterisk PBX o IVR hacia los agentes de Synerjoy.

Uso:
    # Listar troncales SIP entrantes y dispatch rules existentes:
    uv run python setup_inbound_sip.py --list

    # Crear troncal SIP entrante + Dispatch Rule enlazada al agente de cobranza:
    uv run python setup_inbound_sip.py \
        --number +1XXXXXXXXXX \
        --tenant-slug synerjoy-demo \
        --agent-type intent

    # Eliminar un troncal o regla existente:
    uv run python setup_inbound_sip.py --delete-rule SDR_xxx
    uv run python setup_inbound_sip.py --delete-trunk ST_xxx
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os

from dotenv import load_dotenv
from livekit import api

load_dotenv()

SYNERJOY_SIP_HEADERS_MAP: dict[str, str] = {
    "X-Synerjoy-Tenant": "sip.h.x-synerjoy-tenant",
    "X-Synerjoy-Campaign": "sip.h.x-synerjoy-campaign",
    "X-Agent-Type": "sip.h.x-agent-type",
    "X-Synerjoy-Document": "sip.h.x-synerjoy-document",
    "X-Synerjoy-Obligation": "sip.h.x-synerjoy-obligation",
}


async def list_inbound_resources() -> None:
    lkapi = api.LiveKitAPI()
    try:
        trunks_res = await lkapi.sip.list_inbound_trunk(
            api.ListSIPInboundTrunkRequest()
        )
        rules_res = await lkapi.sip.list_dispatch_rule(
            api.ListSIPDispatchRuleRequest()
        )

        if not trunks_res.items:
            print("No hay troncales SIP entrantes registrados en LiveKit Cloud.")
        else:
            print(f"Troncales SIP entrantes ({len(trunks_res.items)}):")
            for t in trunks_res.items:
                print(
                    f"  - ID: {t.sip_trunk_id} | Nombre: {t.name} | "
                    f"Números: {list(t.numbers)} | Krisp: {t.krisp_enabled}"
                )

        if not rules_res.items:
            print("No hay SIP Dispatch Rules registradas en LiveKit Cloud.")
        else:
            print(f"\nSIP Dispatch Rules ({len(rules_res.items)}):")
            for r in rules_res.items:
                agents = (
                    [a.agent_name for a in r.room_config.agents]
                    if r.room_config and r.room_config.agents
                    else []
                )
                print(
                    f"  - ID: {r.sip_dispatch_rule_id} | Nombre: {r.name} | "
                    f"Trunks: {list(r.trunk_ids)} | Agentes: {agents}"
                )
    finally:
        await lkapi.aclose()


async def create_inbound_setup(
    *,
    name: str,
    numbers: list[str],
    agent_name: str,
    agent_type: str,
    tenant_slug: str,
    room_prefix: str,
    allowed_addresses: list[str],
    auth_username: str,
    auth_password: str,
) -> None:
    for number in numbers:
        if not number.startswith("+"):
            raise ValueError(
                f"El número DID '{number}' debe estar en formato E.164 (ej. +14155551234 o +576015550100)."
            )

    lkapi = api.LiveKitAPI()
    try:
        trunk_kwargs: dict = {
            "name": name,
            "numbers": numbers,
            "krisp_enabled": True,
            "headers_to_attributes": SYNERJOY_SIP_HEADERS_MAP,
            "include_headers": api.SIPHeaderOptions.SIP_X_HEADERS,
        }
        if allowed_addresses:
            trunk_kwargs["allowed_addresses"] = allowed_addresses
        if auth_username and auth_password:
            trunk_kwargs["auth_username"] = auth_username
            trunk_kwargs["auth_password"] = auth_password

        trunk = await lkapi.sip.create_inbound_trunk(
            api.CreateSIPInboundTrunkRequest(
                trunk=api.SIPInboundTrunkInfo(**trunk_kwargs)
            )
        )

        dispatch_metadata = json.dumps(
            {
                "direction": "inbound",
                "tenantSlug": tenant_slug,
                "agentType": agent_type,
            },
            separators=(",", ":"),
        )

        rule = await lkapi.sip.create_dispatch_rule(
            api.CreateSIPDispatchRuleRequest(
                rule=api.SIPDispatchRule(
                    dispatch_rule_individual=api.SIPDispatchRuleIndividual(
                        room_prefix=room_prefix,
                    )
                ),
                trunk_ids=[trunk.sip_trunk_id],
                name=f"{name} — Dispatch ({agent_name})",
                room_config=api.RoomConfiguration(
                    agents=[
                        api.RoomAgentDispatch(
                            agent_name=agent_name,
                            metadata=dispatch_metadata,
                        )
                    ]
                ),
            )
        )

        print("\n¡Flujo SIP Inbound configurado exitosamente en LiveKit Cloud!")
        print(f"  LIVEKIT_SIP_INBOUND_TRUNK_ID={trunk.sip_trunk_id}")
        print(f"  LIVEKIT_SIP_DISPATCH_RULE_ID={rule.sip_dispatch_rule_id}")
        print(f"  LIVEKIT_SIP_INBOUND_ROOM_PREFIX={room_prefix}")
        print(f"  Agente despachado: {agent_name} (agentType={agent_type}, tenantSlug={tenant_slug})")
        print("\nSiguiente paso en Twilio/PBX:")
        print("  Configura el Origination SIP URI de Twilio apuntando al SIP URI de tu proyecto LiveKit Cloud.")
    finally:
        await lkapi.aclose()


async def delete_resources(trunk_id: str | None, rule_id: str | None) -> None:
    lkapi = api.LiveKitAPI()
    try:
        if rule_id:
            await lkapi.sip.delete_dispatch_rule(
                api.DeleteSIPDispatchRuleRequest(sip_dispatch_rule_id=rule_id)
            )
            print(f"Dispatch Rule eliminada: {rule_id}")
        if trunk_id:
            await lkapi.sip.delete_trunk(
                api.DeleteSIPTrunkRequest(sip_trunk_id=trunk_id)
            )
            print(f"Inbound Trunk eliminado: {trunk_id}")
    finally:
        await lkapi.aclose()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Configura SIP Inbound Trunk y Dispatch Rule en LiveKit Cloud para Synerjoy."
    )
    parser.add_argument(
        "--list",
        action="store_true",
        help="Lista troncales SIP entrantes y dispatch rules existentes.",
    )
    parser.add_argument(
        "--name",
        default="Synerjoy Inbound SIP Trunk",
        help="Nombre descriptivo del troncal entrante.",
    )
    parser.add_argument(
        "--number",
        action="append",
        dest="numbers",
        default=[],
        help="Número DID en formato E.164 (repetible). Por defecto usa TWILIO_FROM_NUMBER.",
    )
    parser.add_argument(
        "--agent-type",
        choices=["intent", "rag"],
        default="intent",
        help="Tipo de agente por defecto para el Dispatch Rule (intent o rag).",
    )
    parser.add_argument(
        "--agent-name",
        default="",
        help="Nombre exacto del worker en LiveKit (opcional; se deriva de --agent-type).",
    )
    parser.add_argument(
        "--tenant-slug",
        default=os.getenv("DEFAULT_INBOUND_TENANT_SLUG", "synerjoy-demo"),
        help="Slug del tenant por defecto para llamadas entrantes de este troncal.",
    )
    parser.add_argument(
        "--room-prefix",
        default=os.getenv("LIVEKIT_SIP_INBOUND_ROOM_PREFIX", "inbound-"),
        help="Prefijo de sala LiveKit para llamadas entrantes.",
    )
    parser.add_argument(
        "--allowed-address",
        action="append",
        dest="allowed_addresses",
        default=[],
        help="IP/CIDR permitida para señalización SIP entrante (ej. rangos de Twilio o SBC/Asterisk).",
    )
    parser.add_argument(
        "--username",
        default=os.getenv("TWILIO_SIP_INBOUND_USERNAME", ""),
        help="Usuario SIP Auth opcional para llamadas entrantes.",
    )
    parser.add_argument(
        "--password",
        default=os.getenv("TWILIO_SIP_INBOUND_PASSWORD", ""),
        help="Contraseña SIP Auth opcional para llamadas entrantes.",
    )
    parser.add_argument("--delete-trunk", default="", help="Elimina un SIP Trunk por ID.")
    parser.add_argument("--delete-rule", default="", help="Elimina una Dispatch Rule por ID.")

    args = parser.parse_args()

    if args.list:
        asyncio.run(list_inbound_resources())
        return

    if args.delete_trunk or args.delete_rule:
        asyncio.run(
            delete_resources(
                trunk_id=args.delete_trunk or None,
                rule_id=args.delete_rule or None,
            )
        )
        return

    numbers = list(args.numbers)
    if not numbers and os.getenv("TWILIO_FROM_NUMBER"):
        numbers = [os.getenv("TWILIO_FROM_NUMBER", "").strip()]

    if not numbers:
        parser.error("Debes proporcionar al menos un --number E.164 o definir TWILIO_FROM_NUMBER.")

    default_agent_name = (
        os.getenv("LIVEKIT_AGENT_NAME_RAG", "synerjoy-voicebot-rag")
        if args.agent_type == "rag"
        else os.getenv("LIVEKIT_AGENT_NAME", "synerjoy-cobranza-agent")
    )
    agent_name = args.agent_name or default_agent_name

    asyncio.run(
        create_inbound_setup(
            name=args.name,
            numbers=numbers,
            agent_name=agent_name,
            agent_type=args.agent_type,
            tenant_slug=args.tenant_slug,
            room_prefix=args.room_prefix,
            allowed_addresses=args.allowed_addresses,
            auth_username=args.username,
            auth_password=args.password,
        )
    )


if __name__ == "__main__":
    main()
