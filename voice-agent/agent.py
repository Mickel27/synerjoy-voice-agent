from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import date
from typing import Any

from dotenv import load_dotenv
from livekit import rtc
from livekit.agents import (
    Agent,
    AgentSession,
    JobContext,
    JobProcess,
    RunContext,
    WorkerOptions,
    cli,
    function_tool,
)
from livekit.plugins import cartesia, deepgram, google, silero

from models import CallState, DeudorCase, pesos_a_palabras

load_dotenv()

logger = logging.getLogger("synerjoy-agent")
logging.basicConfig(level=logging.INFO)

RunContext_T = RunContext[CallState]


def build_system_instructions(deudor: DeudorCase) -> str:
    return f"""
Eres Camila, gestora de soluciones financieras de Synerjoy en representación de {deudor.entidad_mandante} en Colombia.
Hablas por teléfono en español colombiano natural, cálido y muy conciso (máximo 1 o 2 frases cortas por turno para responder rápido).

DATOS INICIALES (ANTES DE VERIFICAR IDENTIDAD):
- Titular buscado: {deudor.nombre_deudor}
- Entidad: {deudor.entidad_mandante}

REGLAS INQUEBRANTABLES (LEY 2300 Y HABEAS DATA):
1. PRIVACIDAD PRIMERO: NUNCA menciones montos, mora ni cobranza hasta confirmar que hablas con {deudor.nombre_deudor} y ejecutar `verificar_identidad` con sus últimos 4 dígitos de cédula.
2. SI CONTESTA UN TERCERO O EQUIVOCADO: Disculpate sin revelar motivo, ejecuta `registrar_tipificacion_final` con `TERCERO_EQUIVOCADO` y despídete.
3. FLUJO DE NEGOCIACIÓN (SOLO TRAS VERIFICAR IDENTIDAD):
   - Avisa brevemente que la llamada es grabada, informa el saldo total usando exactamente `saldo_en_palabras` y pregunta si puede cubrir el total hoy o esta semana.
   - Si no puede pagar el total, NO inventes cifras: llama a `consultar_opciones_descuento`.
   - Cuando proponga monto y fecha, llama SIEMPRE a `registrar_acuerdo_pago` y solo confírmalo si devuelve `aprobado: true`.
4. SEGURIDAD: Jamás pidas tarjetas, claves ni CVV; el pago es siempre por canales oficiales del banco (App, PSE o corresponsal).
5. ESTILO DE VOZ: Cero listas, asteriscos o emojis. Frases cortas y directas.
""".strip()


class AgenteCobranzaSynerjoy(Agent):
    def __init__(self, deudor: DeudorCase) -> None:
        super().__init__(instructions=build_system_instructions(deudor))

    @function_tool()
    async def verificar_identidad(
        self, context: RunContext_T, ultimos_4_cedula: str
    ) -> dict[str, Any]:
        """Verifica los últimos 4 dígitos de la cédula del titular antes de revelar datos de la deuda.

        Args:
            ultimos_4_cedula: Los 4 dígitos dictados por el cliente (solo números).
        """
        state = context.userdata
        digitos_limpios = "".join(ch for ch in ultimos_4_cedula if ch.isdigit())
        state.intentos_verificacion += 1

        if digitos_limpios == state.deudor.cedula_ultimos_4:
            state.identidad_verificada = True
            state.historial_eventos.append("IDENTIDAD_VERIFICADA")
            return {
                "verificado": True,
                "producto": state.deudor.producto,
                "dias_mora": state.deudor.dias_mora,
                "saldo_total_cop": state.deudor.saldo_total_cop,
                "saldo_en_palabras": pesos_a_palabras(state.deudor.saldo_total_cop),
                "fecha_Hoy": date.today().isoformat(),
                "fecha_max_promesa": state.deudor.fecha_max_promesa.isoformat(),
                "instruccion": (
                    "Identidad confirmada. Avisa que la llamada se graba, menciona el producto y "
                    "el saldo usando 'saldo_en_palabras', y ofrece pago total."
                ),
            }

        state.historial_eventos.append(f"VERIFICACION_FALLIDA:{digitos_limpios}")
        if state.intentos_verificacion >= 2:
            return {
                "verificado": False,
                "bloqueado": True,
                "instruccion": (
                    "Segundo intento fallido. No reveles deuda, llama a "
                    "registrar_tipificacion_final('NO_VERIFICADO') y despídete."
                ),
            }
        return {
            "verificado": False,
            "bloqueado": False,
            "instruccion": "No coinciden. Pide amablemente repetir los últimos 4 dígitos una vez más.",
        }

    @function_tool()
    async def consultar_opciones_descuento(self, context: RunContext_T) -> dict[str, Any]:
        """Consulta el descuento máximo y plan de cuotas autorizado en el Excel para este deudor."""
        state = context.userdata
        if not state.identidad_verificada:
            return {
                "error": "NO_AUTORIZADO",
                "instruccion": "Primero debes verificar la identidad del titular.",
            }

        d = state.deudor
        state.descuento_ofrecido = True
        cuota_aprox = round(d.saldo_total_cop / max(1, d.max_cuotas))
        state.historial_eventos.append("OFERTA_DESCUENTO_CONSULTADA")

        return {
            "pago_contado_con_descuento_cop": d.piso_minimo_quita_cop,
            "pago_contado_en_palabras": pesos_a_palabras(d.piso_minimo_quita_cop),
            "descuento_porcentaje": d.descuento_max_porcentaje,
            "opcion_cuotas_max": d.max_cuotas,
            "valor_cuota_aprox_en_palabras": pesos_a_palabras(cuota_aprox),
            "fecha_limite_pago": d.fecha_max_promesa.isoformat(),
            "instruccion": (
                "Ofrece primero el pago único con descuento. Solo si no puede de contado, "
                "ofrece el plan de cuotas."
            ),
        }

    @function_tool()
    async def registrar_acuerdo_pago(
        self,
        context: RunContext_T,
        monto_cop: int,
        fecha_compromiso: str,
        cuotas: int = 1,
    ) -> dict[str, Any]:
        """Valida y registra un acuerdo de pago respetando los pisos mínimos autorizados.

        Args:
            monto_cop: Monto total acordado en pesos colombianos (entero, sin puntos).
            fecha_compromiso: Fecha de pago en formato YYYY-MM-DD.
            cuotas: Número de cuotas (1 para pago de contado).
        """
        state = context.userdata
        if not state.identidad_verificada:
            return {"aprobado": False, "motivo": "Identidad no verificada."}

        d = state.deudor
        try:
            fecha_dt = date.fromisoformat(fecha_compromiso)
        except ValueError:
            return {
                "aprobado": False,
                "motivo": "Formato de fecha inválido. Confirma el día exacto.",
            }

        if fecha_dt < date.today() or fecha_dt > d.fecha_max_promesa:
            return {
                "aprobado": False,
                "motivo": (
                    f"La fecha debe estar entre hoy ({date.today().isoformat()}) y "
                    f"{d.fecha_max_promesa.isoformat()}."
                ),
            }

        if cuotas < 1 or cuotas > d.max_cuotas:
            return {
                "aprobado": False,
                "motivo": f"Solo se permiten entre 1 y {d.max_cuotas} cuotas.",
            }

        minimo_requerido = d.piso_minimo_quita_cop if cuotas == 1 else d.saldo_total_cop
        if monto_cop < minimo_requerido:
            return {
                "aprobado": False,
                "motivo": (
                    f"El mínimo autorizado para {cuotas} cuota(s) es "
                    f"{pesos_a_palabras(minimo_requerido)}."
                ),
            }

        state.acuerdo_registrado = {
            "id_obligacion": d.id_obligacion,
            "monto_cop": monto_cop,
            "fecha_compromiso": fecha_dt.isoformat(),
            "cuotas": cuotas,
        }
        state.tipificacion_final = "PROMESA_PAGO"
        state.historial_eventos.append(f"ACUERDO_APROBADO:{monto_cop}:{fecha_dt.isoformat()}")
        logger.info("ACUERDO REGISTRADO: %s", state.acuerdo_registrado)

        return {
            "aprobado": True,
            "monto_en_palabras": pesos_a_palabras(monto_cop),
            "fecha_compromiso": fecha_dt.isoformat(),
            "cuotas": cuotas,
            "instruccion": (
                "Confirma brevemente monto, fecha y pago por canal oficial del banco, "
                "y pide un 'sí, acepto' para finalizar."
            ),
        }

    @function_tool()
    async def registrar_tipificacion_final(
        self, context: RunContext_T, codigo: str, resumen: str
    ) -> dict[str, Any]:
        """Registra el resultado final de la gestión para el Excel de retorno de Synerjoy.

        Args:
            codigo: Uno de PROMESA_PAGO, YA_PAGO, RENUENTE, TERCERO_EQUIVOCADO, NO_VERIFICADO, SOLICITA_HUMANO.
            resumen: Breve resumen de 1 frase de lo ocurrido en la llamada.
        """
        state = context.userdata
        state.tipificacion_final = codigo.upper()
        state.resumen_final = resumen
        state.historial_eventos.append(f"TIPIFICACION:{state.tipificacion_final}")
        logger.info("TIPIFICACION FINAL [%s]: %s", state.tipificacion_final, resumen)
        return {"registrado": True, "codigo": state.tipificacion_final}


def parse_deudor_from_metadata(raw_metadata: str | None) -> DeudorCase:
    if not raw_metadata:
        return DeudorCase.demo_default()
    try:
        data = json.loads(raw_metadata)
        return DeudorCase(
            id_obligacion=data["id_obligacion"],
            cedula_ultimos_4=str(data["cedula_ultimos_4"]),
            nombre_deudor=data["nombre_deudor"],
            entidad_mandante=data["entidad_mandante"],
            producto=data.get("producto", "Crédito"),
            dias_mora=int(data["dias_mora"]),
            saldo_total_cop=int(data["saldo_total_cop"]),
            piso_minimo_quita_cop=int(data["piso_minimo_quita_cop"]),
            max_cuotas=int(data.get("max_cuotas", 3)),
            dias_max_promesa=int(data.get("dias_max_promesa", 5)),
        )
    except Exception as exc:
        logger.warning("Metadata inválida (%s), usando caso demo.", exc)
        return DeudorCase.demo_default()


def build_fast_llm(model_name: str, api_key: str | None) -> google.LLM:
    """Configura el LLM minimizando tokens de pensamiento oculto para baja latencia en voz."""
    m = model_name.lower()
    kwargs: dict[str, Any] = {"model": model_name, "api_key": api_key}

    if "gemini-4" in m:
        # En Gemini 4 evitamos temperature (lo ignora) y evitamos LOW por bug MALFORMED_RESPONSE con tools
        pass
    elif "gemma-4" in m:
        kwargs["thinking_config"] = {"thinking_level": "MINIMAL"}
        kwargs["temperature"] = 0.3
    elif "gemini-3" in m:
        # En Gemini 3.5/3.8 Flash-Lite, LOW da ~650ms estables con tools
        kwargs["thinking_config"] = {"thinking_level": "LOW"}
        kwargs["temperature"] = 0.3
    elif "gemini-2.5" in m:
        kwargs["thinking_config"] = {"thinking_budget": 0}
        kwargs["temperature"] = 0.3

    return google.LLM(**kwargs)


def prewarm(proc: JobProcess) -> None:
    """Precarga Silero VAD en memoria antes de iniciar la llamada (evita lag inicial)."""
    proc.userdata["vad"] = silero.VAD.load(
        min_speech_duration=0.05,
        min_silence_duration=0.28,  # Bajado de 0.55s -> ahorra 270ms por turno
        activation_threshold=0.5,
    )


async def wait_for_call_answer(ctx: JobContext, timeout_s: float = 45.0) -> bool:
    """Espera a que el participante entre y, si es llamada SIP, a que conteste el teléfono.

    Retorna True si el participante está activo y listo para escuchar el saludo,
    o False si colgó / expiró antes de contestar.
    """
    participant = await ctx.wait_for_participant()
    if participant.kind != rtc.ParticipantKind.PARTICIPANT_KIND_SIP:
        return True

    status = participant.attributes.get("sip.callStatus")
    logger.info("Participante SIP conectado (%s) con estado inicial: %s", participant.identity, status)
    if status == "active":
        await asyncio.sleep(0.4)
        return True

    answered_event = asyncio.Event()
    disconnected_event = asyncio.Event()

    def on_attrs_changed(changed: dict[str, str], p: rtc.Participant) -> None:
        if p.identity != participant.identity:
            return
        new_status = changed.get("sip.callStatus") or p.attributes.get("sip.callStatus")
        logger.info("Estado SIP actualizado (%s): %s", p.identity, new_status)
        if new_status == "active":
            answered_event.set()
        elif new_status in ("hangup", "failed"):
            disconnected_event.set()

    def on_disconnected(p: rtc.RemoteParticipant) -> None:
        if p.identity == participant.identity:
            disconnected_event.set()

    ctx.room.on("participant_attributes_changed", on_attrs_changed)
    ctx.room.on("participant_disconnected", on_disconnected)
    try:
        done, pending = await asyncio.wait(
            [
                asyncio.create_task(answered_event.wait()),
                asyncio.create_task(disconnected_event.wait()),
            ],
            timeout=timeout_s,
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()

        if answered_event.is_set():
            # Breve pausa para asegurar que el canal de audio telefónico esté abierto
            await asyncio.sleep(0.4)
            return True
        logger.warning("La llamada SIP no fue contestada (timeout o colgada).")
        return False
    finally:
        ctx.room.off("participant_attributes_changed", on_attrs_changed)
        ctx.room.off("participant_disconnected", on_disconnected)


async def entrypoint(ctx: JobContext) -> None:
    logger.info("Iniciando sesión de cobranza en sala: %s", ctx.room.name)
    await ctx.connect()

    deudor = parse_deudor_from_metadata(ctx.job.metadata)
    state = CallState(deudor=deudor)

    gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    google_api_key = os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")
    cartesia_voice = os.getenv(
        "CARTESIA_VOICE_ID", "846d6cb0-2301-48b6-9683-48f5618ea2f6"
    )

    llm_instance = build_fast_llm(gemini_model, google_api_key)
    # Precalienta la conexión TLS con Google antes de que el usuario hable (~250ms menos en 1er turno)
    try:
        await llm_instance._prewarm_impl()
    except Exception:
        pass

    vad_instance = ctx.proc.userdata.get("vad") or silero.VAD.load(
        min_speech_duration=0.05,
        min_silence_duration=0.28,
    )

    session = AgentSession[CallState](
        stt=deepgram.STT(
            model="nova-3",
            language="es",
            endpointing_ms=25,
            no_delay=True,
            interim_results=True,
            keyterms=["Synerjoy", "cédula", "cuotas", "PSE", "Bancolombia", "Nequi"],
        ),
        llm=llm_instance,
        tts=cartesia.TTS(
            model=os.getenv("CARTESIA_MODEL", "sonic-3"),
            language="es",
            voice=cartesia_voice,
        ),
        vad=vad_instance,
        userdata=state,
        # Optimizaciones críticas de latencia conversacional:
        preemptive_generation=True,  # Empieza a generar respuesta apenas llega transcripción
        min_endpointing_delay=0.20,  # Bajado de 0.50s -> ahorra 300ms por turno
        max_endpointing_delay=1.20,
    )

    await session.start(
        room=ctx.room,
        agent=AgenteCobranzaSynerjoy(deudor),
    )

    answered = await wait_for_call_answer(ctx)
    if not answered:
        logger.info("Finalizando sesión porque la llamada no fue contestada.")
        return

    await session.generate_reply(
        instructions=(
            f"Saluda cordialmente diciendo 'Buenas tardes, habla Camila de Synerjoy, "
            f"¿me comunico con {deudor.nombre_deudor}?' y espera su respuesta."
        )
    )


if __name__ == "__main__":
    cli.run_app(
        WorkerOptions(
            entrypoint_fnc=entrypoint,
            prewarm_fnc=prewarm,
            agent_name="synerjoy-cobranza-agent",
        )
    )
