# Synerjoy — Plataforma de Agentes de Voz IA para Cobranza

Plataforma modular multi-tenant y prueba de concepto (PoC) de agentes conversacionales de voz en español colombiano (**NestJS + PostgreSQL/`pgvector` + Redis/BullMQ + LiveKit Cloud SIP + Deepgram + Gemini + Cartesia**), orientada a gestión de cobranza bajo cumplimiento de la **Ley 2300 de 2023** y **Habeas Data (Ley 1581)**.

## Estructura del repositorio

- `backend-api/`: Plataforma base en **NestJS 11** (TypeScript, Clean Architecture / Hexagonal), dueño único de PostgreSQL (`pgvector` + Drizzle ORM + RLS multi-tenant), webhooks firmados, API interna HMAC (`/internal/dialer/authorize`, `/internal/inbound/resolve`, `/internal/calls/:callId/report`) y métricas Prometheus. Ver [backend-api/README.md](backend-api/README.md).
- `outbound-dialer/`: Contenedor independiente **#3** (Node.js/TypeScript + BullMQ Worker) dedicado a marcación saliente, defensa regulatoria **Ley 2300**, rate-limit CPS y pool de concurrencia compartida de 4 slots (`fixed_2_2` o `dynamic`).
- `voice-agent/`: Contenedor **#4 (`voicebot-intent`)** en Python (`uv`) con LiveKit Agents, soporte dual **Outbound + SIP Inbound** (`setup_inbound_sip.py` para SIP Inbound Trunks y Dispatch Rules), guardrails determinísticos, corte temprano AMD para buzones de Colombia y reporte firmado HMAC hacia `backend-api`. Ver [voice-agent/README.md](voice-agent/README.md).
- `docker/` & `docker-compose.yml`: Orquestación local de 5 servicios activos (`postgres-pgvector`, `redis`, `backend-api`, `outbound-dialer`, `voicebot-intent`).
- `docs/arquitectura-empresarial/`: Arquitectura integral empresarial v2.0, diagramas Mermaid/PNG y documentación C4 de la plataforma base ([C4-PLATAFORMA-BASE.md](docs/arquitectura-empresarial/C4-PLATAFORMA-BASE.md)).
- `docs/plan/`: Documentación técnica interactiva inicial (arquitectura y flujo, comparativa de modelos IA, calculadora de costos, roadmap y normativa/riesgos).
- `.github/workflows/ci.yml`: Pipeline CI (typecheck, build, pruebas unitarias Jest, migraciones PostgreSQL+`pgvector` y validación de Docker Compose / imagen de producción).

## Estado actual y hoja de ruta

- [x] **Fase 0 — Arquitectura y Planificación (`docs/plan-arquitectura`)**: Diseño de arquitectura, selección de stack de baja latencia, análisis de costos y cumplimiento normativo.
- [x] **Fase 1 — Agente de Voz PoC (`feat/voice-agent-poc`)**: Agente funcional en consola (`uv run python agent.py console`) con verificación de identidad, ofertas de descuento determinísticas y registro de acuerdos.
- [x] **Fase 2 — Llamada saliente independiente (`feat/outbound-sip-call`)**: Llamadas telefónicas reales a celular en Colombia mediante LiveKit SIP + Twilio Elastic SIP Trunk, con espera automática al contestar y cancelación de ruido Krisp.
- [x] **Sprint 2 — Plataforma Base (`feat/sprint2-base-platform`)**: Docker Compose (`postgres-pgvector`, `redis`, `backend-api`), NestJS Clean Architecture, esquema PostgreSQL + `pgvector` con Drizzle ORM y RLS multi-tenant, colas BullMQ + semáforos de concurrencia + estado en vivo en Redis, adaptador LiveKit Cloud SIP + webhooks firmados, observabilidad Prometheus/Pino, pruebas unitarias y documentación C4.
- [x] **Sprint 3 — Core Operativo (`feat/sprint3`)**: Contenedor independiente `#3 outbound-dialer` (BullMQ + Ley 2300 horarios/festivos Colombia + CPS + concurrencia 4 slots `fixed_2_2`/`dynamic`), flujo **SIP Inbound** completo (`setup_inbound_sip.py`, `POST /internal/inbound/resolve` con enrutamiento por cabeceras SIP/DID y lookup RLS de titular, webhooks LiveKit con correlación por sala y cupo compartido prioritario), endpoints internos firmados HMAC en `backend-api` con persistencia transaccional RLS (`cdr_calls`, `negotiations`, `agreements`, `token_usage`, `contacts`, `audit_logs` encadenado) y reintentos AMD/no contesta, más contenedor `#4 voicebot-intent` integrado de extremo a extremo.
- [ ] **Sprints siguientes**: `#8 rag-ingestion-worker` + `#5 voicebot-rag` (IA Generativa + RAG sobre Markdown/`pgvector`), panel administrativo `#1 web-admin` (Next.js) e integración con Troncal SIP corporativo de Synerjoy.

## Inicio rápido

### 1. Plataforma base (`backend-api` + PostgreSQL + Redis)

```bash
cp .env.example .env
docker compose up -d postgres-pgvector redis
cd backend-api
npm ci
npm run db:migrate
npm run db:seed
npm run start:dev
```

Swagger disponible en `http://localhost:3000/api/docs` y métricas Prometheus en `http://localhost:3000/metrics`. Consulta los detalles en [backend-api/README.md](backend-api/README.md).

### 2. Agente de voz PoC (`voice-agent`)

Consulta las instrucciones detalladas de configuración y ejecución en [voice-agent/README.md](voice-agent/README.md).
