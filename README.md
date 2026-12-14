# Synerjoy — Plataforma de Agentes de Voz IA para Cobranza

Plataforma modular multi-tenant y prueba de concepto (PoC) de agentes conversacionales de voz en español colombiano (**NestJS + PostgreSQL/`pgvector` + Redis/BullMQ + LiveKit Cloud SIP + Deepgram + Gemini + Cartesia**), orientada a gestión de cobranza bajo cumplimiento de la **Ley 2300 de 2023** y **Habeas Data (Ley 1581)**.

## Estructura del repositorio

- `backend-api/`: Plataforma base en **NestJS 11** (TypeScript, Clean Architecture / Hexagonal), dueño único de PostgreSQL (`pgvector` + Drizzle ORM + RLS multi-tenant), colas BullMQ en Redis, control de concurrencia, adaptador LiveKit Cloud SIP, webhooks firmados y métricas Prometheus. Ver [backend-api/README.md](backend-api/README.md).
- `voice-agent/`: Implementación PoC del agente de voz en Python (`uv`) con LiveKit Agents, guardrails determinísticos en Python y script de marcación saliente SIP. Ver [voice-agent/README.md](voice-agent/README.md).
- `docker/` & `docker-compose.yml`: Orquestación local con `postgres-pgvector`, `redis` y `backend-api`.
- `docs/arquitectura-empresarial/`: Arquitectura integral empresarial v2.0, diagramas Mermaid/PNG y documentación C4 de la plataforma base ([C4-PLATAFORMA-BASE.md](docs/arquitectura-empresarial/C4-PLATAFORMA-BASE.md)).
- `docs/plan/`: Documentación técnica interactiva inicial (arquitectura y flujo, comparativa de modelos IA, calculadora de costos, roadmap y normativa/riesgos).
- `.github/workflows/ci.yml`: Pipeline CI (typecheck, build, pruebas unitarias Jest, migraciones PostgreSQL+`pgvector` y validación de Docker Compose / imagen de producción).

## Estado actual y hoja de ruta

- [x] **Fase 0 — Arquitectura y Planificación (`docs/plan-arquitectura`)**: Diseño de arquitectura, selección de stack de baja latencia, análisis de costos y cumplimiento normativo.
- [x] **Fase 1 — Agente de Voz PoC (`feat/voice-agent-poc`)**: Agente funcional en consola (`uv run python agent.py console`) con verificación de identidad, ofertas de descuento determinísticas y registro de acuerdos.
- [x] **Fase 2 — Llamada saliente independiente (`feat/outbound-sip-call`)**: Llamadas telefónicas reales a celular en Colombia mediante LiveKit SIP + Twilio Elastic SIP Trunk, con espera automática al contestar y cancelación de ruido Krisp.
- [x] **Sprint 2 — Plataforma Base (`feat/sprint2-base-platform`)**: Docker Compose (`postgres-pgvector`, `redis`, `backend-api`), NestJS Clean Architecture, esquema PostgreSQL + `pgvector` con Drizzle ORM y RLS multi-tenant, colas BullMQ + semáforos de concurrencia + estado en vivo en Redis, adaptador LiveKit Cloud SIP + webhooks firmados, observabilidad Prometheus/Pino, pruebas unitarias y documentación C4.
- [ ] **Sprints siguientes**: Motor `outbound-dialer` desacoplado con Ley 2300/AMD, `rag-ingestion-worker` + Agente 2 (IA Generativa + RAG), panel administrativo `web-admin` (Next.js) e integración con Troncal SIP corporativo de Synerjoy.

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
