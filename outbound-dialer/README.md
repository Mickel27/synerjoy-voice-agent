# Synerjoy Outbound Dialer (`#3 outbound-dialer`)

Contenedor independiente (Node.js/TypeScript + BullMQ Worker) responsable exclusivamente de la **marcación saliente** en la plataforma Synerjoy Voice AI.

> **Frontera arquitectónica estricta:** `outbound-dialer` valida reglas regulatorias, adquiere cupo de concurrencia y origina la llamada SIP hacia LiveKit Cloud; **no accede directamente a PostgreSQL ni administra la conversación** (esa responsabilidad pertenece a `backend-api` y a los contenedores `voicebot-*`).

## Capacidades principales

1. **Defensa regulatoria Ley 2300 (Colombia):**
   - Consulta autorización firmada con HMAC-SHA256 a `POST /internal/dialer/authorize` en `backend-api` (DNC, tope de intentos, contacto efectivo semanal, políticas multi-tenant y metadata del contacto).
   - Aplica una segunda barrera local de horario legal Colombia (`America/Bogota`, L–V `07:00–19:00`, Sáb `08:00–15:00`, bloqueo de domingos y los 18 festivos oficiales Ley 51/Emiliani + Pascua).
   - Diferimiento automático al próximo inicio de ventana legal en BullMQ cuando una llamada cae fuera de horario.
2. **Control CPS y Semáforo de Concurrencia en Redis:**
   - Límite de llamadas por segundo (CPS) por campaña mediante script Lua atómico.
   - Semáforo distribuido con leases TTL para el pool de **4 llamadas simultáneas** en dos modos:
     - `dynamic`: pool unificado (`pool:shared:calls`) compartido entre Inbound y Outbound, con reserva prioritaria opcional para Inbound (`INBOUND_RESERVED_SLOTS`).
     - `fixed_2_2`: pools separados por tipo de agente (`pool:agent:intent` y `pool:agent:rag`).
3. **Observabilidad:**
   - `GET /health` en `DIALER_HEALTH_PORT` (default `3001`) verificando conectividad con Redis.
   - `GET /metrics` exponiendo contadores e histogramas Prometheus (`synerjoy_dialer_*`).

## Comandos locales

```bash
npm ci
npm run typecheck
npm run build
npm run test:ci
npm run start:dev
```
