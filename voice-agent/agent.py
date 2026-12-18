from __future__ import annotations

import asyncio
import logging
import os
from datetime import date, datetime, timezone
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

from backend_reporter import (
    build_call_report_payload,
    classify_sip_failure,
    detect_colombian_voicemail,
    extract_sip_participant_info,
    parse_dispatch_context_and_deudor,
    resolve_inbound_call,
    send_call_report,
)
from models import CallState, DeudorCase, pesos_a_palabras

load_dotenv()

logger = logging.getLogger("synerjoy-agent")
logging.basicConfig(level=logging.INFO)

RunContext_T = RunContext[CallState]


def build_system_instructions(
    deudor: DeudorCase,
    *,
    direction: str = "outbound",
    caller_identified: bool = True,
) -> str:
    if direction == "inbound" and not caller_identified:
        return f"""
Eres Camila, asesora virtual de soluciones financieras de Synerjoy en representación de {deudor.entidad_mandante} en Colombia.
Esta es una llamada ENTRANTE (el cliente llamó o fue transferido desde un IVR/PBX), pero su número telefónico no coincide automáticamente con una obligación registrada.
Hablas por teléfono en español colombiano natural, cálido y muy conciso (máximo 1 o 2 frases cortas por turno).

REGLAS INQUEBRANTABLES (LEY 2300 Y HABEAS DATA):
1. NO inventes saldos, descuentos ni datos de deuda porque aún no tenemos la ficha del titular cargada.
2. Solicita amablemente su nombre completo y el número de obligación o cédula para ubicar su caso y escalar la atención.
3. Cuando el cliente indique su requerimiento o solicite un asesor, ejecuta `registrar_tipificacion_final` con código `SOLICITA_HUMANO` (o `YA_PAGO` si informa pago realizado) resumiendo los datos compartidos, e infórmale que un especialista retomará su caso.
4. SEGURIDAD: Jamás pidas tarjetas, claves ni CVV.
5. ESTILO DE VOZ: Cero listas, asteriscos o emojis. Frases cortas y directas.
""".strip()

    canal_texto = (
        "Esta es una llamada ENTRANTE (el cliente se comunicó o fue transferido desde un IVR/PBX)."
        if direction == "inbound"
        else "Esta es una llamada SALIENTE de gestión de cartera."
    )

    return f"""
Eres Camila, gestora de soluciones financieras de Synerjoy en representación de {deudor.entidad_mandante} en Colombia.
{canal_texto}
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
    def __init__(
        self,
        deudor: DeudorCase,
        *,
        direction: str = "outbound",
        caller_identified: bool = True,
    ) -> None:
        super().__init__(
            instructions=build_system_instructions(
                deudor,
                direction=direction,
                caller_identified=caller_identified,
            )
        )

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
            state.amd_result = "human"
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
        state.offers_presented.append(
            {
                "type": "descuento_contado_y_cuotas",
                "pago_contado_cop": d.piso_minimo_quita_cop,
                "descuento_pct": d.descuento_max_porcentaje,
                "max_cuotas": d.max_cuotas,
                "fecha_limite": d.fecha_max_promesa.isoformat(),
            }
        )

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
        state.historial_eventos.append(
            f"ACUERDO_APROBADO:{monto_cop}:{fecha_dt.isoformat()}"
        )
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
        """Registra el resultado final de la gestión para el retorno al backend de Synerjoy.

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
    _, deudor = parse_dispatch_context_and_deudor(raw_metadata)
    return deudor


def build_fast_llm(model_name: str, api_key: str | None) -> google.LLM:
    """Configura el LLM minimizando tokens de pensamiento oculto para baja latencia en voz."""
    m = model_name.lower()
    kwargs: dict[str, Any] = {"model": model_name, "api_key": api_key}

    if "gemini-4" in m:
        pass
    elif "gemma-4" in m:
        kwargs["thinking_config"] = {"thinking_level": "MINIMAL"}
        kwargs["temperature"] = 0.3
    elif "gemini-3" in m:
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
        min_silence_duration=0.28,
        activation_threshold=0.5,
    )


async def wait_for_call_answer(
    ctx: JobContext,
    timeout_s: float = 45.0,
    participant: rtc.RemoteParticipant | None = None,
) -> tuple[bool, dict[str, str], bool]:
    """Espera a que el participante entre y, si es llamada SIP, a que conteste el teléfono.

    Retorna `(answered, sip_attributes, timed_out)` para clasificar causas SIP
    (486 Busy, 480 No Answer, 503 Transient, 404/603 Permanent) con trazabilidad completa.
    """
    if participant is None:
        participant = await ctx.wait_for_participant()
    latest_attrs: dict[str, str] = dict(participant.attributes)
    if participant.kind != rtc.ParticipantKind.PARTICIPANT_KIND_SIP:
        return True, latest_attrs, False

    status = latest_attrs.get("sip.callStatus")
    logger.info(
        "Participante SIP conectado (%s) estado=%s code=%s sipCallId=%s",
        participant.identity,
        status,
        latest_attrs.get("sip.callStatusCode", "n/a"),
        latest_attrs.get("sip.callID", "n/a"),
    )
    if status == "active":
        await asyncio.sleep(0.4)
        return True, latest_attrs, False

    answered_event = asyncio.Event()
    disconnected_event = asyncio.Event()

    def on_attrs_changed(changed: dict[str, str], p: rtc.Participant) -> None:
        if p.identity != participant.identity:
            return
        latest_attrs.update(dict(p.attributes))
        latest_attrs.update(changed)
        new_status = changed.get("sip.callStatus") or latest_attrs.get("sip.callStatus")
        logger.info(
            "Estado SIP actualizado (%s): status=%s code=%s",
            p.identity,
            new_status,
            latest_attrs.get("sip.callStatusCode", "n/a"),
        )
        if new_status == "active":
            answered_event.set()
        elif new_status in ("hangup", "failed"):
            disconnected_event.set()

    def on_disconnected(p: rtc.RemoteParticipant) -> None:
        if p.identity == participant.identity:
            latest_attrs.update(dict(p.attributes))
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
            await asyncio.sleep(0.4)
            return True, latest_attrs, False
        timed_out = len(done) == 0
        logger.warning(
            "Llamada SIP no contestada room=%s timed_out=%s status=%s code=%s",
            ctx.room.name,
            timed_out,
            latest_attrs.get("sip.callStatus", "n/a"),
            latest_attrs.get("sip.callStatusCode", "n/a"),
        )
        return False, latest_attrs, timed_out
    finally:
        ctx.room.off("participant_attributes_changed", on_attrs_changed)
        ctx.room.off("participant_disconnected", on_disconnected)


async def entrypoint(ctx: JobContext) -> None:
    logger.info("Iniciando sesión de cobranza en sala: %s", ctx.room.name)
    await ctx.connect()

    dispatch_ctx, deudor = parse_dispatch_context_and_deudor(ctx.job.metadata)

    backend_api_url = os.getenv("BACKEND_API_URL", "").strip()
    internal_secret = os.getenv(
        "INTERNAL_SERVICE_SECRET", "synerjoy-dev-internal-secret-change-me"
    )
    inbound_room_prefix = os.getenv("LIVEKIT_SIP_INBOUND_ROOM_PREFIX", "inbound-")
    gemini_model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    google_api_key = os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")
    cartesia_voice = os.getenv(
        "CARTESIA_VOICE_ID", "846d6cb0-2301-48b6-9683-48f5618ea2f6"
    )

    is_inbound_hint = dispatch_ctx.direction == "inbound" or (
        not dispatch_ctx.call_id and ctx.room.name.startswith(inbound_room_prefix)
    )

    # Para llamadas entrantes (o sin callId de dialer), esperamos el participante para leer atributos SIP
    initial_participant: rtc.RemoteParticipant | None = None
    if is_inbound_hint or not dispatch_ctx.call_id:
        initial_participant = await ctx.wait_for_participant()
        if (
            not is_inbound_hint
            and initial_participant.kind == rtc.ParticipantKind.PARTICIPANT_KIND_SIP
            and (
                initial_participant.attributes.get("sip.trunkID")
                or initial_participant.attributes.get("sip.trunkPhoneNumber")
            )
        ):
            is_inbound_hint = True

    inbound_rejected_reason: str | None = None
    if is_inbound_hint:
        sip_info = extract_sip_participant_info(
            dict(initial_participant.attributes) if initial_participant else None,
            participant_identity=(
                initial_participant.identity if initial_participant else None
            ),
        )
        merged_headers = {**dispatch_ctx.sip_headers, **sip_info["sip_headers"]}
        accepted, resolved_ctx, resolved_deudor, reject_reason = (
            await resolve_inbound_call(
                backend_api_url=backend_api_url,
                internal_secret=internal_secret,
                room_name=ctx.room.name,
                from_number=sip_info["from_number"] or dispatch_ctx.from_number,
                to_number=sip_info["to_number"] or dispatch_ctx.to_number,
                livekit_sip_call_id=(
                    sip_info["livekit_sip_call_id"]
                    or dispatch_ctx.livekit_sip_call_id
                ),
                trunk_id=sip_info["trunk_id"],
                participant_identity=sip_info["participant_identity"],
                tenant_id=dispatch_ctx.tenant_id,
                tenant_slug=dispatch_ctx.tenant_slug,
                agent_type=dispatch_ctx.agent_type,
                sip_headers=merged_headers,
            )
        )
        dispatch_ctx = resolved_ctx
        deudor = resolved_deudor
        if not accepted:
            inbound_rejected_reason = reject_reason or "CONCURRENCY_LIMIT_REACHED"
            logger.warning(
                "Llamada inbound rechazada en sala=%s motivo=%s",
                ctx.room.name,
                inbound_rejected_reason,
            )

    state = CallState(
        deudor=deudor,
        direction=dispatch_ctx.direction,
        caller_identified=dispatch_ctx.caller_identified,
        amd_result="human" if dispatch_ctx.direction == "inbound" else "unknown",
    )

    async def flush_backend_report() -> None:
        if (
            state.report_sent
            or inbound_rejected_reason is not None
            or not dispatch_ctx.call_id
            or not backend_api_url
        ):
            return
        state.report_sent = True
        now = datetime.now(timezone.utc)
        duration = (now - state.started_at).total_seconds()
        payload = build_call_report_payload(
            context=dispatch_ctx,
            state=state,
            room_name=ctx.room.name,
            status=state.final_status,
            duration_seconds=duration,
            ended_at=now,
        )
        await send_call_report(
            backend_api_url=backend_api_url,
            internal_secret=internal_secret,
            call_id=dispatch_ctx.call_id,
            payload=payload,
        )

    ctx.add_shutdown_callback(flush_backend_report)

    llm_instance = build_fast_llm(gemini_model, google_api_key)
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
        preemptive_generation=True,
        min_endpointing_delay=0.20,
        max_endpointing_delay=1.20,
    )

    first_turn_started = asyncio.Event()

    # Captura de transcripción + AMD temprano (solo llamadas salientes antes de verificar identidad)
    @session.on("user_input_transcribed")
    def on_user_transcript(ev: Any) -> None:
        text = getattr(ev, "transcript", "") or ""
        is_final = bool(getattr(ev, "is_final", False))
        if not text.strip():
            return

        if is_final:
            first_turn_started.set()
            state.transcript.append(
                {
                    "role": "user",
                    "text": text.strip(),
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
            )

        # AMD temprano antes de verificar identidad (únicamente en tráfico outbound)
        if (
            state.direction == "outbound"
            and not state.identidad_verificada
            and state.amd_result != "machine"
        ):
            if detect_colombian_voicemail(text):
                logger.warning(
                    "AMD detectó buzón de voz temprano en sala %s: %r",
                    ctx.room.name,
                    text[:120],
                )
                state.amd_result = "machine"
                state.final_status = "voicemail"
                state.tipificacion_final = "BUZON_VOZ_AMD"
                state.resumen_final = "Corte temprano AMD por buzón de voz"
                state.historial_eventos.append("AMD_VOICEMAIL_DETECTED")
                asyncio.create_task(ctx.room.disconnect())
            elif is_final and state.amd_result == "unknown":
                state.amd_result = "human"

    @session.on("conversation_item_added")
    def on_conversation_item(ev: Any) -> None:
        item = getattr(ev, "item", None)
        role = getattr(item, "role", None)
        if role == "assistant":
            first_turn_started.set()
            text_content = getattr(item, "text_content", None)
            text = text_content() if callable(text_content) else str(text_content or "")
            if text.strip():
                state.transcript.append(
                    {
                        "role": "assistant",
                        "text": text.strip(),
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
                )

    @session.on("metrics_collected")
    def on_metrics_collected(ev: Any) -> None:
        metrics = getattr(ev, "metrics", None)
        if metrics is None:
            return
        metric_type = type(metrics).__name__.lower()
        if "llm" in metric_type:
            state.token_usage.append(
                {
                    "provider": "google",
                    "model": gemini_model,
                    "operation": "llm",
                    "inputTokens": int(getattr(metrics, "prompt_tokens", 0) or 0),
                    "outputTokens": int(getattr(metrics, "completion_tokens", 0) or 0),
                }
            )
        elif "stt" in metric_type:
            state.token_usage.append(
                {
                    "provider": "deepgram",
                    "model": "nova-3",
                    "operation": "stt",
                    "sttSeconds": float(getattr(metrics, "audio_duration", 0.0) or 0.0),
                }
            )
        elif "tts" in metric_type:
            state.token_usage.append(
                {
                    "provider": "cartesia",
                    "model": os.getenv("CARTESIA_MODEL", "sonic-3"),
                    "operation": "tts",
                    "ttsCharacters": int(getattr(metrics, "characters_count", 0) or 0),
                }
            )

    await session.start(
        room=ctx.room,
        agent=AgenteCobranzaSynerjoy(
            deudor,
            direction=state.direction,
            caller_identified=state.caller_identified,
        ),
    )

    answered, sip_attrs, timed_out = await wait_for_call_answer(
        ctx, participant=initial_participant
    )
    sip_trace_info = extract_sip_participant_info(sip_attrs)
    if sip_trace_info["livekit_sip_call_id"] and not dispatch_ctx.livekit_sip_call_id:
        dispatch_ctx.livekit_sip_call_id = sip_trace_info["livekit_sip_call_id"]
    if sip_trace_info["sip_headers"]:
        dispatch_ctx.sip_headers = {
            **dispatch_ctx.sip_headers,
            **sip_trace_info["sip_headers"],
        }

    if not answered:
        final_status, disposition, hangup_cause = classify_sip_failure(
            sip_attrs, timed_out=timed_out
        )
        logger.info(
            "Finalizando sesión sin respuesta callId=%s room=%s status=%s cause=%s",
            dispatch_ctx.call_id or "n/a",
            ctx.room.name,
            final_status,
            hangup_cause,
        )
        state.final_status = final_status
        state.tipificacion_final = disposition
        state.sip_hangup_cause = hangup_cause
        state.resumen_final = f"Llamada SIP no contestada ({hangup_cause})"
        state.historial_eventos.append(f"SIP_UNANSWERED:{final_status}:{hangup_cause}")
        await flush_backend_report()
        return

    state.answered_at = datetime.now(timezone.utc)

    if inbound_rejected_reason is not None:
        await session.say(
            "Gracias por comunicarte con Synerjoy. En este momento todas nuestras líneas "
            "están ocupadas. Por favor intenta nuevamente en unos minutos.",
            allow_interruptions=False,
        )
        await asyncio.sleep(0.5)
        await ctx.room.disconnect()
        return

    if state.direction == "inbound":
        if state.caller_identified:
            greeting_instructions = (
                f"Saluda cordialmente como línea entrante diciendo 'Gracias por comunicarte "
                f"con Synerjoy, habla Camila. Para ayudarte con tu consulta, ¿me confirmas si "
                f"hablo con {deudor.nombre_deudor} y los últimos cuatro dígitos de tu cédula?' "
                f"y espera su respuesta."
            )
        else:
            greeting_instructions = (
                "Saluda cordialmente como línea entrante diciendo 'Gracias por comunicarte "
                "con Synerjoy, habla Camila. ¿Me compartes tu nombre completo y tu número de "
                "cédula u obligación para ubicar tu caso?' y espera su respuesta."
            )
        await session.generate_reply(instructions=greeting_instructions)
    else:
        # En llamadas salientes esperamos brevemente el "aló" del cliente (o detección AMD)
        # antes de romper el hielo si la línea queda en silencio.
        hello_wait_s = float(os.getenv("OUTBOUND_HELLO_WAIT_SECONDS", "2.5"))
        try:
            await asyncio.wait_for(first_turn_started.wait(), timeout=hello_wait_s)
        except asyncio.TimeoutError:
            pass

        if state.amd_result == "machine":
            return

        if not first_turn_started.is_set():
            greeting_instructions = (
                f"Saluda cordialmente diciendo 'Buenas tardes, habla Camila de Synerjoy, "
                f"¿me comunico con {deudor.nombre_deudor}?' y espera su respuesta."
            )
            await session.generate_reply(instructions=greeting_instructions)


if __name__ == "__main__":
    cli.run_app(
        WorkerOptions(
            entrypoint_fnc=entrypoint,
            prewarm_fnc=prewarm,
            agent_name=os.getenv("LIVEKIT_AGENT_NAME", "synerjoy-cobranza-agent"),
            port=int(os.getenv("LIVEKIT_WORKER_PORT", "8082")),
        )
    )
