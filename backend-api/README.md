# `@synerjoy/backend-api`

API central y orquestador multi-tenant de la plataforma de agentes de voz IA de **Synerjoy BPO**, construido con **NestJS 11**, **TypeScript**, **Clean Architecture / Hexagonal**, **PostgreSQL 16 + `pgvector` (Drizzle ORM + RLS)**, **Redis 7 + BullMQ**, **LiveKit Cloud SIP** y observabilidad con **Pino + Prometheus**.

> Consulta los diagramas C4 (Contexto, Contenedores y Componentes) en [docs/arquitectura-empresarial/C4-PLATAFORMA-BASE.md](../docs/arquitectura-empresarial/C4-PLATAFORMA-BASE.md).

---

## Requisitos previos

- **Node.js 22+** y `npm`
- **Docker** y **Docker Compose** (para PostgreSQL + `pgvector` y Redis)

---

## Arranque rápido (Desarrollo Local)

1. Copia el archivo de entorno en la raíz del repositorio:

```bash
cp .env.example .env
```

2. Levanta `postgres-pgvector` y `redis` (o todo el stack con Docker Compose):

```bash
docker compose up -d postgres-pgvector redis
```

3. Instala dependencias, ejecuta migraciones y carga el seed inicial:

```bash
cd backend-api
npm ci
npm run db:migrate
npm run db:seed
```

4. Inicia el servidor en modo desarrollo:

```bash
npm run start:dev
```

- **Swagger / OpenAPI:** `http://localhost:3000/api/docs`
- **Health (Liveness):** `GET http://localhost:3000/health`
- **Readiness (PG + Redis):** `GET http://localhost:3000/health/ready`
- **Métricas Prometheus:** `GET http://localhost:3000/metrics`

---

## Endpoints principales

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/health` | Liveness probe del servicio. |
| `GET` | `/health/ready` | Readiness probe verificando conectividad a PostgreSQL (`pgvector`) y Redis (`200` / `503`). |
| `GET` | `/metrics` | Métricas Prometheus (`synerjoy_http_requests_total`, latencias HTTP, despachos, concurrencia y webhooks). |
| `POST` | `/calls/outbound` | Valida teléfono E.164, aplica idempotencia en Redis y encola la llamada saliente en BullMQ (`202 Accepted`). |
| `GET` | `/calls/:tenantId/:callId/state` | Consulta el estado efímero en vivo de una llamada en Redis (`queued`, `dialing`, `in_progress`, `completed`, `failed`). |
| `POST` | `/webhooks/livekit` | Recibe y verifica firma de webhooks de LiveKit Cloud (`participant_joined`, `participant_left`, `room_finished`), actualiza estado/concurrencia y encola post-procesamiento. |

---

## Variables de entorno clave

Configuradas y validadas con **Zod** al arrancar ([env.schema.ts](src/infrastructure/config/env.schema.ts)):

| Variable | Default | Descripción |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `3000` | Puerto HTTP del backend |
| `DATABASE_URL` | — | Conexión PostgreSQL 16 + `pgvector` |
| `REDIS_HOST` / `REDIS_PORT` | `localhost` / `6379` | Conexión a Redis 7 |
| `TELEPHONY_PROVIDER` | `mock` | `mock` (local/CI) \| `livekit` (LiveKit Cloud SIP) |
| `LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | — | Requeridas cuando `TELEPHONY_PROVIDER=livekit` |
| `LIVEKIT_SIP_OUTBOUND_TRUNK_ID` | — | ID del troncal SIP saliente en LiveKit Cloud |
| `LIVEKIT_AGENT_NAME` | `synerjoy-cobranza-agent` | Nombre del worker de agente LiveKit a despachar |

---

## Scripts disponibles

```bash
npm run typecheck   # Verificación estricta TypeScript (tsc --noEmit)
npm run build       # Compila a dist/main.js (nest build)
npm run test        # Ejecuta pruebas unitarias Jest
npm run test:ci     # Pruebas unitarias en modo CI (--ci --runInBand)
npm run test:cov    # Pruebas unitarias con reporte de cobertura
npm run db:generate # Genera migraciones SQL desde esquemas Drizzle
npm run db:migrate  # Aplica migraciones en PostgreSQL
npm run db:seed     # Inserta plan SaaS, tenant demo, campaña y contacto de prueba
```
