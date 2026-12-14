# Documentación de Arquitectura C4 — Plataforma Base (Sprint 2)

Este documento describe la arquitectura **C4 (Niveles 1, 2 y 3)** de la plataforma base construida en el **Sprint 2** (`backend-api`, PostgreSQL 16 + `pgvector` con RLS multi-tenant, Redis 7 + BullMQ y conexión base con LiveKit Cloud SIP).

---

## Nivel 1 — Diagrama de Contexto del Sistema

Muestra cómo **Synerjoy Voice AI Platform** interactúa con supervisores/operadores, deudores telefónicos y servicios externos (LiveKit Cloud, proveedores de IA y troncal SIP).

```mermaid
flowchart LR
    Operator["Supervisor / Operación BPO\n(API / Swagger / Panel Web futuro)"]
    Debtor["Titular / Deudor\n(Teléfono celular / PSTN Colombia +57)"]

    subgraph System["Synerjoy Voice AI Platform"]
        Platform["Plataforma de Agentes de Voz IA\n(Orquestación, Multi-Tenant, Concurrencia y VoiceBots)"]
    end

    LiveKit["LiveKit Cloud\n(WebRTC SFU + SIP Bridge + Webhooks)"]
    SipTrunk["Troncal SIP\n(Twilio Elastic SIP / SBC Synerjoy)"]
    AI["Proveedores IA\n(Deepgram STT, Gemini LLM, Cartesia TTS)"]

    Operator -->|"Despacha llamadas, consulta estado\ny métricas (/calls, /health, /metrics)"| Platform
    Platform -->|"Crea sala, despacha agente\ny origina llamada SIP"| LiveKit
    LiveKit -->|"Webhooks firmados\n(participant_joined / left / room_finished)"| Platform
    LiveKit <-->|"SIP / RTP + Krisp NC"| SipTrunk
    SipTrunk <-->|"Voz PSTN (+57)"| Debtor
    Platform <-->|"Streaming STT / LLM / TTS"| AI
```

---

## Nivel 2 — Diagrama de Contenedores (Docker Compose + LiveKit Cloud)

Detalla los contenedores operativos de la plataforma base en desarrollo local ([docker-compose.yml](../../docker-compose.yml)) y su comunicación con el agente de voz PoC (`voice-agent`) y LiveKit Cloud.

```mermaid
flowchart TB
    Client["Cliente HTTP / Swagger UI / Prometheus"]

    subgraph Docker["Docker Compose Local (red: synerjoy-net)"]
        API["backend-api\n(NestJS 11 + TypeScript)\nPuerto 3000\nClean Architecture / Hexagonal"]
        PG[("postgres-pgvector\n(PostgreSQL 16 + pgvector)\nPuerto 5432\nRLS Multi-Tenant + Audit Inmutable")]
        Redis[("redis\n(Redis 7 Alpine)\nPuerto 6379\nBullMQ + Semáforos + Estado + Caché")]
    end

    VoiceAgent["voice-agent (PoC Python)\n(uv + livekit-agents)\nAgente de Cobranza Ley 2300"]
    LiveKit["LiveKit Cloud\n(SIP Outbound Trunk + Rooms)"]

    Client -->|"REST /api/docs, /health, /calls, /metrics"| API
    API -->|"Drizzle ORM + pg Pool (SET LOCAL app.current_tenant_id)"| PG
    API -->|"ioredis (estado en vivo, concurrencia, caché) + BullMQ"| Redis
    API -->|"LiveKit Server SDK (AgentDispatch + SipClient)"| LiveKit
    LiveKit -->|"POST /webhooks/livekit (firma HMAC/JWT)"| API
    LiveKit <-->|"WebRTC / Audio"| VoiceAgent
```

---

## Nivel 3 — Diagrama de Componentes (`backend-api`)

Organización interna de `backend-api` siguiendo **Clean Architecture** y **Arquitectura Hexagonal (Puertos y Adaptadores)** con **SOLID pragmático**:

```mermaid
flowchart TB
    subgraph HTTP["Capa de Entrada (Infrastructure / HTTP & Webhooks)"]
        CallsCtrl["CallsController\nPOST /calls/outbound\nGET /calls/:tenantId/:callId/state"]
        HealthCtrl["HealthController\nGET /health\nGET /health/ready"]
        WebhookCtrl["LiveKitWebhookController\nPOST /webhooks/livekit"]
        MetricsCtrl["MetricsController\nGET /metrics"]
        MetricsInt["HttpMetricsInterceptor"]
    end

    subgraph App["Capa de Aplicación (Use Cases)"]
        DispatchUC["DispatchOutboundCallUseCase\n(Valida E.164, idempotencia, estado y encola)"]
        ReadinessUC["CheckReadinessUseCase\n(Agrega estado de PostgreSQL y Redis)"]
    end

    subgraph Domain["Capa de Dominio (Núcleo sin frameworks)"]
        PhoneVO["PhoneNumberE164\n(Value Object)"]
        Ports["Puertos (Interfaces)\nTelephonyPort · CallQueuePort\nCallStateStorePort · ConcurrencyLimiterPort\nCachePort · HealthCheckerPort"]
    end

    subgraph Infra["Adaptadores de Salida (Infrastructure)"]
        BullAdapter["BullMqCallQueueAdapter"]
        OutboundProc["OutboundCallProcessor\n(Adquiere slot -> TelephonyPort -> métricas)"]
        PostCallProc["PostCallProcessingProcessor\n(Marca estado completed)"]
        LiveKitAdapter["LiveKitSipAdapter / MockTelephonyAdapter"]
        RedisAdapters["RedisCallStateAdapter\nRedisConcurrencyLimiterAdapter\nRedisCacheAdapter · RedisHealthAdapter"]
        DbAdapters["DatabaseModule (Drizzle ORM + pg)\nTenantContextService (RLS)\nDatabaseHealthAdapter"]
        MetricsSvc["MetricsService (prom-client)"]
    end

    CallsCtrl --> DispatchUC
    CallsCtrl --> RedisAdapters
    HealthCtrl --> ReadinessUC
    MetricsCtrl --> MetricsSvc
    MetricsInt --> MetricsSvc

    DispatchUC --> PhoneVO
    DispatchUC --> Ports
    ReadinessUC --> Ports

    Ports -.-> BullAdapter
    Ports -.-> LiveKitAdapter
    Ports -.-> RedisAdapters
    Ports -.-> DbAdapters

    BullAdapter --> OutboundProc
    OutboundProc --> LiveKitAdapter
    OutboundProc --> RedisAdapters
    OutboundProc --> MetricsSvc
    WebhookCtrl --> RedisAdapters
    WebhookCtrl --> BullAdapter
    WebhookCtrl --> MetricsSvc
    BullAdapter --> PostCallProc
    PostCallProc --> RedisAdapters
```

---

## Modelo de Datos Multi-Tenant (PostgreSQL 16 + `pgvector`)

Migraciones administradas con **Drizzle ORM** ([0000_init_core_schema.sql](../../backend-api/src/infrastructure/persistence/migrations/0000_init_core_schema.sql) y [0001_rls_and_audit_immutability.sql](../../backend-api/src/infrastructure/persistence/migrations/0001_rls_and_audit_immutability.sql)):

| Grupo | Tablas | Características Clave |
| :--- | :--- | :--- |
| **Multi-Tenant & SaaS** | `saas_plans`, `tenants`, `tenant_users` | Cuotas de concurrencia, minutos mensuales, presupuesto de tokens y agentes habilitados. |
| **Agentes & Flujos** | `agent_flows`, `agent_flow_versions` | Versionamiento `JSONB` de flujos para Agente 1 (Intenciones) y Agente 2 (RAG). |
| **Campañas & Contactos** | `campaigns`, `contacts`, `dnc_entries` | Ventanas Ley 2300, normalización `+57`, lista Do-Not-Call. |
| **Llamadas & Negociación** | `cdr_calls`, `negotiations`, `payment_agreements`, `token_usage_records` | Trazabilidad de CDR, promesas de pago y consumo detallado STT/LLM/TTS. |
| **Conocimiento RAG** | `knowledge_documents`, `knowledge_chunks` | Almacenamiento vectorial (`vector(768)`) con `pgvector` filtrado por `tenant_id`. |
| **Auditoría Inmutable** | `audit_logs` | Trigger SQL *append-only* que impide `UPDATE` y `DELETE` sobre registros históricos. |

- **Aislamiento RLS:** Todas las tablas operativas aplican *Row-Level Security* usando `current_setting('app.current_tenant_id', true)` gestionado transaccionalmente por `TenantContextService`.
