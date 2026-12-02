# Fase 1 — Agente de Voz IA de Cobranza (Synerjoy PoC)

Este proyecto contiene tu primer agente conversacional de cobranza en español colombiano con:
- **Oído (STT):** Deepgram Nova-3 (`es`)
- **Cerebro (LLM):** Google Gemini (`GEMINI_MODEL` configurable en `.env`)
- **Voz (TTS):** Cartesia Sonic-2 (`es`)
- **Detección de turno e interrupciones:** Silero VAD
- **Guardrails financieros en Python:** Validación de últimos 4 dígitos de cédula (Habeas Data), cálculo exacto de descuentos y validación estricta de montos/fechas antes de aprobar acuerdos.

---

## Paso 1: Configurar tus API Keys
Copia `.env.example` a `.env` y pega tus claves:
```powershell
Copy-Item .env.example .env
```
Necesitas crear cuentas gratuitas/prueba en:
1. **Deepgram** (`DEEPGRAM_API_KEY`) — incluye $200 USD gratis.
2. **Google AI Studio** (`GEMINI_API_KEY`) — para Gemini.
3. **Cartesia** (`CARTESIA_API_KEY`) — para la voz en español (puedes elegir la voz colombiana que más te guste en su panel y copiar su `CARTESIA_VOICE_ID`).
4. **LiveKit Cloud** (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) — solo obligatorio cuando vayas a llamar por teléfono real o usar el Playground web.

---

## Paso 2: Probar hablando por tu micrófono (Sin gastar en teléfono)
Desde la carpeta `voice-agent`:
```powershell
uv run python agent.py console
```
> **Datos del caso demo para probar:**
> - **Titular:** Carlos Andrés Gómez
> - **Últimos 4 dígitos cédula:** `8912`
> - **Deuda total:** `$1,850,000` (piso mínimo con descuento: `$1,480,000`, hasta 3 cuotas, máximo 5 días de plazo).
> - **Prueba de seguridad:** Intenta pedirle que te deje pagar `$500,000` o que te diga la deuda antes de dar `8912` para comprobar que el código Python la bloquea.

---

## Paso 3: Recibir tu primera llamada real al celular (SIP)
1. Registra tu troncal SIP saliente (por ejemplo, Twilio Elastic SIP Trunk) en LiveKit Cloud:
   ```powershell
   uv run python setup_sip_trunk.py --address TU_DOMINIO.pstn.twilio.com --number +1XXXXXXXXXX --username USUARIO --password CLAVE
   ```
   Copia el `SIP_OUTBOUND_TRUNK_ID=ST_...` generado en tu `.env`.
2. Enciende el worker conectado a LiveKit Cloud en una terminal:
   ```powershell
   uv run python agent.py dev
   ```
3. En otra terminal, dispara la llamada a tu celular:
   ```powershell
   uv run python make_call.py +573XXXXXXXXX
   ```
