# Arquitectura Integral Empresarial — Plataforma de Agentes de Voz IA (Synerjoy BPO)

**Autor:** Miguel Ángel Blanco  
**Dirigido a:** Ing. Jaime Uriel Chicaiza Araujo — Director de Tecnología, Synerjoy BPO  
**Copia:** Alejandro Blanco Toro — CEO y Gerente General, Synerjoy BPO  
**Fecha:** Diciembre 2026  
**Versión:** 2.0 *(Ajustada con los lineamientos y requerimientos de Dirección de Tecnología)*

---

## 1. Resumen Ejecutivo

Este documento define la **arquitectura integral a nivel empresarial** para evolucionar el PoC del agente de voz IA ([voice-agent/](../../voice-agent/README.md)) hacia una plataforma modular, segura, **multi-tenant** (preparada para planes SaaS) y escalable para **Synerjoy BPO**, incorporando las precisiones funcionales y operativas acordadas con Dirección de Tecnología:

1. **Despliegue pragmático por fases:**
   * **Fase Actual (Arranque y Desarrollo Local):** Operación sobre **LiveKit Cloud** con servicios corriendo localmente en PC mediante **Docker Compose**, estructurados inicialmente en **8 contenedores independientes** para facilitar depuración y pruebas integrales.
   * **Fase Posterior (Escalamiento y Producción):** Migración a **AWS (`us-east-1`)**, integración con **Asterisk PBX / SBC propio de Synerjoy** y evaluación de **LiveKit Open Source (Self-Hosted)** en nube o infraestructura propia. En futuras consolidaciones de contenedores, el **Motor de Marcación Outbound permanecerá siempre independiente**.
2. **Arquitectura de Dos Agentes de Voz + RAG:**
   * **VoiceBot Agente 1 (Intenciones):** Conserva el agente determinístico actual de cobranza con guardrails estrictos.
   * **VoiceBot Agente 2 (IA Generativa + RAG):** Incorpora un agente conversacional enriquecido mediante **RAG** sobre **PostgreSQL + `pgvector`** alimentado por un **`RAG Ingestion Worker`** que procesa documentación en **Markdown** (guiones, objeciones, negociación, políticas y procedimientos).
3. **Operación Dual Inbound y Outbound con Concurrencia Compartida:**
   * Soporta llamadas **Outbound** (originadas por nuestro marcador) y llamadas **Inbound** (transferidas desde otras plataformas, PBX o IVR). El marcador **únicamente origina y conecta llamadas con el VoiceBot; no administra conversaciones**.
   * Arranca con **4 llamadas simultáneas**, configurables como **2 por agente** o mediante **balanceo dinámico** compartiendo capacidad entre **Inbound y Outbound**, con diseño listo para escalar concurrencia añadiendo cómputo, workers y cuotas de proveedores **sin modificar la lógica principal de negocio**.
4. **Gobierno, GUI Avanzada y Diseño Limpio:**
   * Panel web en **Next.js** contemplando **diseñador visual de flujos para agentes IA**, **consumo de tokens**, **CDR** y **dashboard de reportes**, además de gestión de conocimiento Markdown y auditoría.
   * Aplicación pragmática de **Clean Architecture**, **arquitectura hexagonal (puertos y adaptadores)** y principios **SOLID**, sin introducir complejidad innecesaria.
   * Cumplimiento de **Ley 2300 de 2023**, protección de datos personales (**Ley 1581 / Habeas Data**), conservación segura de grabaciones/transcripciones y trazabilidad inmutable de negociaciones y acuerdos de pago.

---

## 2. Diagramas de Arquitectura

### 2.1 Diagrama de Arquitectura Integral (8 Contenedores, Dos Agentes + RAG, Inbound/Outbound y Gobierno)

![Diagrama de Arquitectura Integral](./diagrama-arquitectura-integral.png)

> Código fuente editable en Mermaid: [diagrama-arquitectura-integral.mmd](./diagrama-arquitectura-integral.mmd)

### 2.2 Hoja de Ruta y Comparativa de Despliegue: Fase Actual (Local + LiveKit Cloud) vs. Fase Posterior (AWS / Self-Hosted / Asterisk PBX)

![Comparativa de Despliegue LiveKit Cloud vs Self-Hosted](./diagrama-comparativa-despliegue.png)

> Código fuente editable en Mermaid: [diagrama-comparativa-despliegue.mmd](./diagrama-comparativa-despliegue.mmd)

---

## 3. Topología de Contenedores, Principios de Diseño y Componentes

### 3.0 Topología Inicial: 8 Contenedores Docker (Desarrollo Local con Docker Compose)

Para facilitar la depuración, el aislamiento de fallos y la trazabilidad por servicio durante la fase actual, la plataforma se ejecuta en **8 contenedores Docker separados** bajo `docker-compose.yml`:

| # | Contenedor Docker | Tecnología / Stack | Responsabilidad Principal | Regla de Consolidación Futura |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **`web-admin`** | **Next.js** (React + TS) | Panel administrativo multi-tenant, diseñador visual de flujos, consumo de tokens, CDR, dashboard/reportes y gestión Markdown. | Consolidable a despliegue web estático/contenedor ligero en Fase Posterior. |
| **2** | **`backend-api`** | **NestJS** (TS + Drizzle ORM) | API REST/OpenAPI, orquestador central, dueño único de PostgreSQL, reglas multi-tenant/SaaS, webhooks firmados y consulta RAG filtrada por tenant. | Mantiene rol de plano de control principal. |
| **3** | **`outbound-dialer`** | **BullMQ Worker** (Node.js/TS) | **Motor de marcación Outbound:** colas, rate-limit CPS, ventanas Ley 2300, reintentos y despacho SIP. **Solo origina y conecta llamadas; no administra conversaciones.** | **DEBE PERMANECER SIEMPRE INDEPENDIENTE** *(no se consolida con API ni con agentes).* |
| **4** | **`voicebot-intent`** | **Python (`uv` + `livekit-agents`)** | **VoiceBot Agente 1 (Intenciones):** flujo determinístico actual de cobranza, verificación de identidad, ofertas y guardrails. | Escala horizontalmente por réplicas según concurrencia. |
| **5** | **`voicebot-rag`** | **Python (`uv` + `livekit-agents`)** | **VoiceBot Agente 2 (IA Generativa + RAG):** manejo avanzado de objeciones, negociación y respuestas respaldadas por base de conocimiento Markdown. | Escala horizontalmente por réplicas según concurrencia. |
| **6** | **`postgres-pgvector`** | **PostgreSQL 16 + `pgvector`** | Persistencia transaccional con **Row-Level Security (RLS)**, CDR, acuerdos, `audit_logs` inmutable y almacenamiento vectorial para RAG. | Migra a Amazon RDS PostgreSQL + `pgvector` en Fase Posterior. |
| **7** | **`redis`** | **Redis / Valkey** | Broker de colas `BullMQ`, semáforos de concurrencia compartida (Inbound/Outbound), *rate limiting* y caché de contexto RAG. | Migra a Amazon ElastiCache en Fase Posterior. |
| **8** | **`rag-ingestion-worker`** | **Worker (Node.js o Python + BullMQ)** | Ingesta asíncrona de documentos **Markdown** (guiones, objeciones, negociación, políticas y procedimientos), *chunking* semántico y generación de *embeddings* hacia `pgvector`. | Consolidable opcionalmente con workers de procesamiento batch en Fase Posterior. |

> **Regla de evolución de contenedores:** En fases posteriores de producción se podrán consolidar procesos secundarios por eficiencia operativa, **con la excepción obligatoria del Motor de Marcación Outbound (`#3 outbound-dialer`), que permanecerá siempre independiente** para aislar picos de marcación, colas de reintentos y control regulatorio del resto de la plataforma.

---

### 3.1 Principios de Arquitectura Empresarial (Clean Architecture, Hexagonal y SOLID Pragmático)

Se conservan los patrones y tecnologías propuestos aplicando **Clean Architecture**, **arquitectura hexagonal (puertos y adaptadores)** y principios **SOLID** donde aportan valor real, **evitando sobre-ingeniería y abstracciones innecesarias**:

* **Núcleo de Dominio desacoplado (`domain/`):** Reglas de cobranza, validación de ventanas **Ley 2300**, lógica de verificación de identidad, cálculo de acuerdos de pago, cuotas de planes SaaS y asignación de concurrencia. No depende de NestJS, Drizzle, LiveKit ni AWS.
* **Puertos y Adaptadores (`ports/` & `adapters/`):**
  * `TelephonyPort`: hoy implementado con **LiveKit Cloud** (`LiveKitSipAdapter`), preparado para conectar **Asterisk PBX / SBC Synerjoy** o **LiveKit Self-Hosted** en Fase Posterior sin alterar casos de uso.
  * `StoragePort`: almacenamiento local/MinIO compatible con S3 en Fase Actual → **AWS S3** en Fase Posterior con solo cambiar el adaptador de configuración.
  * `KnowledgeBasePort`: consultas semánticas filtradas por `tenant_id` sobre **PostgreSQL + `pgvector`**.
  * `AiProviderPorts` (`SttPort`, `LlmPort`, `TtsPort`, `EmbeddingPort`): respaldados por `FallbackAdapter` para intercambiar proveedores IA sin tocar flujos conversacionales.
* **SOLID pragmático:** Responsabilidad única clara entre contenedores (ej. `outbound-dialer` marca y conecta; `voicebot-*` conversa; `backend-api` persiste y gobierna; `rag-ingestion-worker` indexa Markdown), sin multiplicar capas vacías ni boilerplate innecesario.

---

### 3.2 LiveKit Cloud y Telefonía: Operación Dual Inbound y Outbound

* **Rol:** Servidor de medios en tiempo real (WebRTC SFU) y pasarela telefónica SIP (`livekit-sip`) que conecta llamadas telefónicas (PSTN, PBX o IVR externos) con las salas donde atienden los dos VoiceBots.
* **Fase Actual:** **LiveKit Cloud** (conectado a troncal SIP de pruebas / Twilio).
* **Fase Posterior:** Integración directa con **Asterisk PBX / SBC corporativo de Synerjoy (BYOC)** mediante SIP TLS (5061) + SRTP, VPN/IP Whitelist y restricción exclusiva a prefijo `+57` (Colombia), además de evaluación de **LiveKit Open Source**.
* **Flujo Outbound (Marcación Saliente):**
  1. `outbound-dialer` (`#3`) toma un contacto elegible (validado por Ley 2300 y lista DNC) y verifica cupo disponible en el semáforo de concurrencia en `redis` (`#7`).
  2. Crea la sala, despacha al agente asignado (`voicebot-intent` `#4` o `voicebot-rag` `#5`) con el contexto mínimo en `metadata` y origina la llamada SIP (`livekit-server-sdk`).
  3. **Frontera estricta de responsabilidad:** Una vez conectada la llamada con el VoiceBot, **`outbound-dialer` finaliza su trabajo y no administra la conversación**.
* **Flujo Inbound (Llamadas Entrantes y Transferidas):**
  1. La plataforma recibe llamadas entrantes o **transferidas desde otras plataformas, PBX corporativos o IVR** a través de *SIP Inbound Trunks* y *Dispatch Rules* de LiveKit.
  2. El enrutamiento identifica el `tenant_id`, el número DID o cabeceras SIP (ej. `X-Synerjoy-Campaign`, `X-Agent-Type`, documento consultado en IVR) y despacha la llamada al **Agente 1 (Intenciones)** o al **Agente 2 (IA Generativa + RAG)**.
  3. Las llamadas Inbound consumen un slot del **mismo pool de concurrencia compartida** (con prioridad configurable sobre Outbound para evitar rechazar clientes que llaman o son transferidos).

---

### 3.3 Motor de Marcación Outbound (`#3 outbound-dialer`), Concurrencia Inicial y Escalabilidad

* **Stack:** **Node.js / TypeScript (`BullMQ` sobre Redis `#7`)** ejecutándose en su propio contenedor independiente.
* **Concurrencia Inicial (Arranque — 4 Llamadas Simultáneas):**
  * Se configura un techo inicial de **4 llamadas simultáneas** compartidas entre **Inbound y Outbound**, administradas mediante contadores atómicos/semáforos en `redis` (`#7`) y configurables desde el panel web en dos modos:
    * **Modo Asignación Fija (2 + 2):** 2 slots reservados para **Agente 1 (Intenciones)** y 2 slots para **Agente 2 (IA Generativa + RAG)**.
    * **Modo Balanceo Dinámico:** Pool unificado de 4 slots que se asignan dinámicamente entre Inbound/Outbound y entre ambos agentes según demanda activa, prioridad Inbound y cuotas del tenant.
  * **Multi-tenant SaaS:** Cada tenant cuenta con cuotas configurables (concurrencia máxima asignada, minutos mensuales, presupuesto de tokens y agentes habilitados) pensando en futuros planes SaaS.
* **Escalabilidad sin modificar la lógica de negocio:**
  * Pasar de **4 → 10 → 50 → 100+ llamadas concurrentes** se resuelve exclusivamente mediante:
    1. Ajuste de parámetros de concurrencia y límites CPS por tenant/troncal en configuración.
    2. Escalamiento horizontal de réplicas de contenedores (`voicebot-intent`, `voicebot-rag`, `outbound-dialer`, `backend-api`).
    3. Incremento de capacidad de cómputo (PC/Servidor → AWS ECS/EC2) y ampliación de cuotas en proveedores (LiveKit, SIP Trunk, Deepgram, Gemini, Cartesia).
  * **Cero cambios en el núcleo de reglas de negocio o código de conversación.**
* **Controles críticos integrados en el Marcador:**
  * **Motor de cumplimiento Ley 2300:** Valida ventanas horarias en Colombia (L-V 7:00 a. m. – 7:00 p. m., Sáb 8:00 a. m. – 3:00 p. m., bloqueo de domingos/festivos) y topes de intentos por titular.
  * **Detección de Buzón de Voz (AMD):** Detección temprana en los primeros 2–3 segundos para liberar el slot de inmediato sin consumir LLM/TTS innecesario y programar reintento controlado en `BullMQ`.

---

### 3.4 Dos Agentes de Voz (`#4` y `#5`) y Pipeline de Ingesta RAG (`#8`)

La plataforma opera **dos contenedores especializados de VoiceBot** compartiendo los adaptadores de voz (`Silero VAD`, `Deepgram Nova-3`, `Gemini 2.5 Flash`, `Cartesia Sonic-3`), pero con estrategias conversacionales complementarias:

| Aspecto | `#4` VoiceBot Agente 1: Intenciones | `#5` VoiceBot Agente 2: IA Generativa + RAG |
| :--- | :--- | :--- |
| **Propósito** | Conservar el agente actual basado en **intenciones y flujos guiados**. | Atender conversaciones más complejas, objeciones variadas, negociación flexible y dudas sobre políticas. |
| **Control del Flujo** | Máquina de estados / intenciones con guardrails determinísticos y herramientas (`function_tool`) estrictas. | Generación asistida por contexto recuperado (**RAG**) + guardrails de negocio (límites de descuento, fechas válidas y prohibiciones). |
| **Fuente de Conocimiento** | Definición estructurada de estados/flujos (gestionable desde el diseñador visual en `web-admin`). | Documentación **Markdown** (guiones, objeciones, negociación, políticas y procedimientos) indexada en **PostgreSQL + `pgvector`**. |
| **Casos de Uso Típicos** | Recordatorios, cobranza temprana estructurada, confirmación rápida de promesas de pago, campañas outbound estandarizadas. | Cartera de mayor complejidad, manejo profundo de objeciones, negociaciones multi-opción y llamadas inbound/transferidas desde IVR/PBX. |

* **Flujo del `#8 RAG Ingestion Worker` (Documentos Markdown):**
  1. Desde `web-admin` (`#1`), un supervisor sube o edita archivos **Markdown (`.md`)** categorizados por `tenant_id`, campaña y tipo (`guion`, `objecion`, `negociacion`, `politica`, `procedimiento`).
  2. `backend-api` (`#2`) guarda la versión del documento y encola un job en `redis` (`#7`, cola `rag-ingestion`).
  3. **`rag-ingestion-worker` (`#8`)** procesa el Markdown aplicando *chunking* semántico respetando encabezados (`#`, `##`, `###`) y contexto de sección, calcula *embeddings* y actualiza los vectores e índices HNSW en **`postgres-pgvector` (`#6`)** con versionamiento atómico.
  4. Durante la llamada, **`voicebot-rag` (`#5`)** consulta el contexto relevante (con latencia objetivo `< 50 ms` vía API interna de `backend-api` + caché en `redis`) estrictamente filtrado por `tenant_id` y vigencia del documento, garantizando respuestas consistentes con las políticas vigentes y registrando qué fragmentos respaldaron la respuesta.

---

### 3.5 Backend API y Orquestador (`#2 backend-api` — NestJS + Drizzle ORM)

* **Stack:** **NestJS (TypeScript)** + **Drizzle ORM** + **OpenAPI / Swagger**.
* **Principio de dueño único de datos:** Solo `backend-api` accede a **PostgreSQL + `pgvector` (`#6`)** con aislamiento **Row-Level Security (RLS)** por `tenant_id`. Los contenedores Python (`#4` y `#5`) no almacenan credenciales de BD: reciben contexto mínimo en el despacho y reportan resultados, transcripciones, consumo de tokens, CDR y acuerdos mediante **HTTP POST interno firmado (HMAC / Service Token)**.
* **Módulos principales:**
  * Gestión Multi-Tenant y **Planes SaaS** (límites de concurrencia, minutos, tokens, agentes habilitados).
  * Orquestación de **diseñador visual de flujos** (almacenamiento versionado en `JSONB` y publicación hacia los agentes).
  * Cargue masivo de listas CSV/XLSX (validación E.164 `+57`, deduplicación y lista DNC).
  * Servicio interno de consulta **RAG** (`/internal/rag/search`) con filtrado RLS y caché en Redis.
  * Receptor de **Webhooks firmados** (LiveKit SIP/Room/Egress) y registro automático de **CDR**.
  * Consolidación de **consumo de tokens**, costos por llamada, trazabilidad de negociaciones y acuerdos de pago.

---

### 3.6 Interfaz Web de Administración (`#1 web-admin` — Next.js)

* **Stack:** **Next.js (React + TypeScript + Tailwind CSS + shadcn/ui)** compartiendo tipos y contratos con `backend-api` (`packages/shared/`). No aloja colas ni workers persistentes.
* **Módulos funcionales contemplados en la GUI:**
  1. **Diseñador Visual de Flujos para Agentes IA:** Canvas interactivo (ej. React Flow) para crear, editar, versionar y publicar flujos de intenciones, nodos de verificación, reglas de negociación, manejo de objeciones, condiciones de transferencia y prompts del sistema sin tocar código.
  2. **Monitoreo de Consumo de Tokens y Costos:** Visualización detallada de tokens de entrada/salida (LLM), minutos STT, caracteres TTS y embeddings por llamada, por agente (`Agente 1` vs `Agente 2`), por campaña y por tenant/plan SaaS.
  3. **Módulo CDR (*Call Detail Records*):** Registro auditable de cada llamada **Inbound y Outbound** (timestamp, dirección, origen/destino, agente asignado, duración total/efectiva, causa de colgado SIP, detección AMD, tipificación, acuerdo cerrado, costo estimado y acceso directo a grabación + transcripción).
  4. **Dashboard Operativo y Otros Reportes:** KPIs en tiempo real (llamadas concurrentes sobre los 4 slots iniciales o cuota contratada, tasa de contestación, contactabilidad, acuerdos de pago, monto recuperado proyectado, latencia por turno, distribución Inbound/Outbound) y exportación a Excel/CSV/CRM.
  5. **Gestor de Base de Conocimiento Markdown (RAG):** Carga, edición, previsualización, categorización y estado de indexación de guiones, objeciones, políticas y procedimientos consumidos por `rag-ingestion-worker`.
  6. **Gestión Multi-Tenant, Campañas y Auditoría:** Administración de carteras/microclientes, cargue de listas, configuración de concurrencia (fija 2+2 o balanceo dinámico), reproductor seguro de grabaciones y línea de tiempo de negociaciones/acuerdos.

---

### 3.7 Base de Datos, Almacenamiento y Caché (`#6` y `#7`)

| Motor | Fase Actual (Local Docker Compose) | Fase Posterior (Cloud AWS / On-Premise) | Uso Principal |
| :--- | :--- | :--- | :--- |
| **PostgreSQL 16 + `pgvector` (`#6`)** | Contenedor Docker `pgvector/pgvector:pg16` con volumen persistente | Amazon RDS for PostgreSQL (Multi-AZ) + `pgvector` *(o servidor dedicado On-Prem)* | Entidades multi-tenant con **RLS** (`tenants`, `saas_plans`, `flows`, `campaigns`, `contacts`, `cdr_calls`, `negotiations`, `agreements`, `token_usage`, `audit_logs`) + tabla de `knowledge_chunks` vectoriales (índice HNSW). |
| **Redis / Valkey (`#7`)** | Contenedor Docker `redis:7-alpine` / `valkey` | Amazon ElastiCache *(o Redis HA On-Prem)* | Colas `BullMQ` (`outbound-dialer`, `campaign-ingest`, `call-retries`, `rag-ingestion`, `post-call`), semáforos de concurrencia (Inbound/Outbound) y caché RAG. |
| **Object Storage (Grabaciones y Archivos)** | Volumen local cifrado / **MinIO** compatible con S3 *(o bucket S3 para LiveKit Egress)* | **Amazon S3** (SSE-KMS + Lifecycle Glacier) *(o MinIO On-Prem)* | Grabaciones de audio **OGG/Opus** (~0.22 MB/min vía LiveKit Audio-Only Egress), transcripciones cifradas, archivos CSV/XLSX y respaldos de documentos Markdown. |

* **Optimización y Retención:** Audio en formato **OGG/Opus (~24–32 kbps, ~0.22 MB/min)** — ~10× más liviano que WAV. En Fase Posterior en AWS S3: 30 días en *S3 Standard* → transición automática a *S3 Glacier Instant Retrieval* (1–5 años según mandante) → borrado seguro automatizado por **Habeas Data**.

---

### 3.8 Pipeline de IA: STT, LLM, TTS, VAD, Cancelación de Ruido y Embeddings

Se mantiene el **pipeline modular en cascada (STT → Guardrails / RAG → LLM → TTS)** por su control determinístico en cobranza regulada, baja latencia y costo competitivo frente a modelos *speech-to-speech* nativos:

| Capa | Proveedor y Modelo Primario | Configuración Clave | Respaldo (*Fallback*) |
| :--- | :--- | :--- | :--- |
| **VAD** | **Silero VAD** (local CPU en worker) | Precalentado en `prewarm()`, `min_silence_duration=0.28s` | N/A (local) |
| **Cancelación de Ruido** | **Krisp** (incluido en LiveKit Cloud SIP) | `krisp_enabled=True` en troncal SIP | **RNNoise / DeepFilterNet** o licencia Krisp *(en Self-Hosted)* |
| **STT** | **Deepgram Nova-3 (`es`)** | Streaming `endpointing_ms=25`, `no_delay=True`, `keyterms` Colombia | Azure AI Speech (`es-CO`) / Google STT v2 |
| **LLM** | **Google Gemini 2.5 Flash** *(o Flash-Lite)* | `thinking_budget=0/LOW`, `temperature=0.3`, `preemptive_generation=True`, `function_tool` | OpenAI `GPT-4o-mini` / `GPT-4.1-mini` |
| **TTS** | **Cartesia Sonic-3 (`es`)** | Streaming WebSocket (~40–90 ms TTFB) | ElevenLabs Flash v2.5 / Azure Neural TTS (`es-CO`) |
| **Embeddings (RAG)** | **Google `gemini-embedding-001`** *(o `text-embedding-004`)* | Vectores almacenados en `pgvector` (HNSW), costo casi despreciable (~$0.0001/consulta) | OpenAI `text-embedding-3-small` / modelo local (`bge-m3`) |

* **Resiliencia:** Uso de `FallbackAdapter` en `livekit-agents` para conmutación automática ante timeouts o errores 5xx sin detener campañas ni atención Inbound.

---

### 3.9 Tratamiento de Datos, Seguridad, Auditoría y Observabilidad

* **Protección de Datos Personales (Ley 1581 / Habeas Data):**
  * **Minimización de PII hacia IA:** Al LLM solo se envía el contexto estrictamente necesario (nombre de pila, saldo/oferta y validación de últimos dígitos mediante herramienta local); nunca cédula completa, direcciones ni datos sensibles innecesarios. Uso de APIs bajo contratos **Zero Data Retention / No-Training**.
  * **Aislamiento Multi-Tenant estricto:** **PostgreSQL Row-Level Security (RLS)** en tablas transaccionales y vectores `pgvector` por `tenant_id`, impidiendo fugas de información o de guiones entre microclientes.
  * **Enmascaramiento en logs:** Logs estructurados en JSON (`pino` en NestJS, `structlog` en Python) correlacionados por `call_id`, `tenant_id` y `agent_type`, enmascarando cédulas y teléfonos.
* **Conservación Segura de Grabaciones y Transcripciones:**
  * Cifrado en tránsito (**TLS 1.3 / SIP TLS / SRTP**) y en reposo (**AES-256** en BD y Object Storage).
  * Acceso desde `web-admin` exclusivamente autenticado (**JWT `HttpOnly` + MFA + RBAC**, con **SSO Microsoft Entra ID** en Fase Posterior) mediante **URLs prefirmadas de expiración corta** (ej. 5 minutos), registrando cada reproducción o descarga.
* **Trazabilidad Inmutable de Negociaciones y Acuerdos de Pago:**
  * Tabla `audit_logs` (*append-only*) y modelo estructurado `negotiations` / `agreements` que registran de forma encadenada e inmutable: verificación de identidad, ofertas presentadas, objeciones detectadas, fragmentos RAG consultados (en Agente 2), aceptación del titular, monto/cuotas/fechas pactadas, `call_id` (CDR), transcripción y enlace criptográfico a la grabación de respaldo.
* **Gestión de Secretos y Observabilidad:**
  * **Fase Actual (Local):** Variables inyectadas únicamente en tiempo de ejecución vía Docker Compose (nunca versionadas en Git; `.env` en `.gitignore`) + **OpenTelemetry** + **Bull Board** + trazas de consumo de tokens en PostgreSQL.
  * **Fase Posterior (Producción):** **AWS Secrets Manager** (o **Vault / Infisical** on-prem), **Sentry**, **Grafana + Prometheus + Loki** (o CloudWatch) y **Langfuse** opcional para auditoría detallada de prompts y RAG.

---

### 3.10 Infraestructura y Evolución por Fases (Local → AWS / Asterisk PBX / Self-Hosted)

| Fase | Infraestructura de Aplicación | Plataforma de Voz / Medios | Telefonía | Estado |
| :--- | :--- | :--- | :--- | :--- |
| **Fase 1 (Actual)** | **PC / Servidor Local con Docker Compose** *(8 contenedores separados)* | **LiveKit Cloud** | Troncal SIP pruebas / Twilio *(Inbound + Outbound, 4 concurrentes)* | **En ejecución / prioridad inmediata** |
| **Fase 2 (Posterior — Producción Cloud)** | **AWS (`us-east-1`)**: ECS Fargate/EC2 + RDS PostgreSQL (`pgvector`) + ElastiCache Redis + S3 + Secrets Manager | **LiveKit Cloud** *(con opción Programa Startups)* | **Asterisk PBX / SBC propio de Synerjoy (BYOC)** + Twilio Failover *(10–100+ concurrentes)* | **Fase posterior planificada** |
| **Fase 3 (Posterior — Evaluación Self-Hosted / On-Prem)** | AWS EC2 o Clúster local Synerjoy (**K3s** + PostgreSQL/`pgvector` + Redis HA + MinIO + Vault) | **LiveKit Open Source** (`livekit-server` + `livekit-sip` + `livekit-egress` + TURN) | **Asterisk PBX / SBC Synerjoy** en red local/VPN | **Sujeto a dimensionamiento real** |

---

## 4. Comparativa: LiveKit Cloud vs. LiveKit Open Source (Self-Hosted)

### 4.1 Resumen Ejecutivo de Decisión (Fase Actual vs. Fase Posterior)

| Concepto | LiveKit Cloud *(Fase Actual)* | LiveKit Self-Hosted *(Fase Posterior)* |
| :--- | :--- | :--- |
| **Costo VoiceBot COP/min** | **\$163 a \$201 COP/min estimados** *(~$0.039 – $0.048 USD/min @ TRM \$4,150)* | **Pendiente de dimensionar** *(requiere pruebas de carga y costo operativo real)* |
| **Esfuerzo de desarrollo** | **Menor** *(SDK + SIP + Egress + Krisp listos)* | **Mayor** *(integración de red, TURN, Egress, monitoreo propio)* |
| **Esfuerzo de despliegue** | **Bajo** | **Alto** *(IP fija, rangos UDP 50000–60000, certificados TLS, HA)* |
| **Esfuerzo de operación** | **Bajo** | **Alto** *(DevOps/SRE, parches, escalado manual y soporte 24/7)* |
| **Escalabilidad** | **Gestionada parcialmente por LiveKit** *(plano de medios SFU/SIP)* | **Administrada internamente** |

### 4.2 Qué queda Gestionado vs. Autohospedado y Consideraciones Técnicas

| Componente | LiveKit Cloud *(Fase Actual y Fase 2 Cloud)* | LiveKit Self-Hosted *(Fase Posterior)* |
| :--- | :--- | :--- |
| **LiveKit Server (WebRTC SFU)** | Gestionado (autoescalado + TURN + telemetría) | Autohospedado (`livekit-server` Go + TURN/TLS + UDP 50000–60000) |
| **LiveKit SIP Bridge** | Gestionado (Inbound y Outbound) | Autohospedado (`livekit-sip` + puertos SIP 5060/5061 + RTP 10000–20000) |
| **Grabación (Audio Egress)** | Gestionado (OGG/Opus directo a S3/compatible) | Autohospedado (`livekit-egress` en nodos CPU dedicados para evitar jitter) |
| **Cancelación de Ruido (Krisp)** | **Incluido nativamente** (NC + BVC) | **No incluido gratis:** requiere licencia comercial Krisp o **RNNoise / DeepFilterNet** |
| **Redis interno de LiveKit** | Gestionado por LiveKit | Obligatorio mantener Redis/Valkey en Alta Disponibilidad (HA) |
| **8 Contenedores de Synerjoy** | Corren en **Docker Compose local** (Fase 1) o **AWS** (Fase 2) | Corren en **AWS EC2** o **servidores locales On-Premise** |

> **Oportunidad estratégica — LiveKit Startup Program:** Para la etapa de escalamiento en Cloud (Fase 2), si el producto SaaS para microclientes califica al programa de Startups de LiveKit (hasta **~$23,000 USD** entre 1 año del Plan Scale, $10,000 en créditos Cloud y $7,000 en inferencia), se puede operar el primer año de producción casi sin costo de plataforma antes de asumir la complejidad de autohospedar.

---

## 5. Dimensionamiento, Escalabilidad y Proyección de Costos

### 5.1 Escenario de Arranque (4 Concurrentes) y Proyección de Escalamiento (Fase Posterior)

*Supuestos operativos para escenarios de producción (10–100 concurrentes): 24 días hábiles/mes, ~8 h/día, utilización pico promedio ~65%, duración media ~1.8 min, TRM referencia `$4,150 COP/USD`.*

| Parámetro | **Fase 1 (Arranque Local)**<br/>**4 Concurrentes** *(2+2 o Dinámico)* | Fase Posterior: Piloto Cloud<br/>**10 Concurrentes** | Fase Posterior: Operación Media<br/>**50 Concurrentes** | Fase Posterior: Gran Escala BPO<br/>**100 Concurrentes** |
| :--- | :---: | :---: | :---: | :---: |
| **Entorno** | **PC Local (Docker Compose — 8 cont.) + LiveKit Cloud** | AWS (`us-east-1`) + LiveKit Cloud | AWS (`us-east-1`) + LiveKit Cloud | AWS (`us-east-1`) + LiveKit Cloud *(o evaluar Self-Hosted)* |
| **Tráfico Inbound / Outbound** | Compartido (4 slots dinámicos o 2+2) | Compartido (12 canales SIP) | Compartido (60 canales SIP) | Compartido (120 canales SIP) |
| **Volumen estimado (min/mes)** | Pruebas / Piloto inicial *(hasta ~10k min/mes)* | ~25,000 min/mes | ~125,000 min/mes | ~250,000 min/mes |
| **Cómputo — App + API + Marcador + RAG Worker** | **Incluido en PC Local** *(4–8 vCPU / 16 GB RAM totales para los 8 contenedores)* | 2 vCPU / 4 GB RAM *(ECS)* | 4 vCPU / 8 GB RAM *(ECS)* | 8 vCPU / 16 GB RAM *(Auto Scaling)* |
| **Cómputo — VoiceBots (`#4` + `#5`)** *(~0.25 vCPU y 350 MB por llamada)* | ~1–2 vCPU / 2 GB RAM *(en el mismo PC local)* | 4 vCPU / 8 GB RAM *(2 cont.)* | 16 vCPU / 32 GB RAM *(4+ cont.)* | 32 vCPU / 64 GB RAM *(8+ cont.)* |
| **BD (`PostgreSQL + pgvector`) + `Redis`** | Contenedores `#6` y `#7` locales | RDS `t4g.small` + Redis `t4g.micro` | RDS `t4g.medium` Multi-AZ + `t4g.small` | RDS `r6g.large` Multi-AZ + `r6g.large` |
| **Almacenamiento mensual (Audio OGG + BD/Vectores)** | < 2.5 GB / mes | ~6.6 GB / mes | ~33 GB / mes | ~66 GB / mes |
| **Ancho de banda recomendado (simétrico)** | **5–10 Mbps** estables *(RTT < 80 ms, pérdida < 0.5%)* | 10 Mbps *(sede SIP)* | 30 Mbps *(sede SIP)* | 50+ Mbps *(sede SIP + failover)* |

### 5.2 Costos Unitarios de Referencia por Minuto (LiveKit Cloud)

| Componente | Costo Referencia (USD / min) | Costo Referencia (COP / min @ \$4,150) | Notas |
| :--- | :---: | :---: | :--- |
| **STT — Deepgram Nova-3 (`es`)** | $0.0077 | ~$32 COP | Streaming monolingüe (`keyterms` cobranza). |
| **LLM — Google Gemini 2.5 Flash** *(+ Embeddings RAG)* | $0.0030 – $0.0040 | ~$12 – $17 COP | El Agente 2 con RAG suma ~400–800 tokens de contexto (~$0.0005/min extra). |
| **TTS — Cartesia Sonic-3 (`es`)** | $0.0180 | ~$75 COP | ~400 caracteres hablados por el agente por min de llamada. |
| **LiveKit Cloud (SIP + WebRTC + Audio Egress)** | $0.0060 – $0.0080 | ~$25 – $33 COP | Plan Ship/Scale sobre excedentes *(cubierto en Año 1 si aplica Plan Startups)*. |
| **Subtotal VoiceBot IA + LiveKit Cloud (sin telefonía)** | **$0.035 – $0.038 / min** | **~$145 – $158 COP/min** | Base técnica del motor de voz IA. |
| **Telefonía — Asterisk PBX / Troncal SIP Synerjoy (BYOC)** *(Fase Posterior)* | **$0.0120 / min** | **~$50 COP/min** | **Total todo incluido estimado: ~$0.047 – $0.049 USD/min (~$195 – $201 COP/min).** |
| **Telefonía — Twilio Elastic SIP (Piloto)** | $0.0360 / min | ~$149 COP/min | Solo piloto rápido o microclientes sin troncal local. |

> **Nota sobre rango de costo VoiceBot:** El rango ejecutivo de **$163 a $201 COP/min** en **LiveKit Cloud** refleja la operación del VoiceBot con **troncal SIP corporativo** (variando entre Agente 1 de intenciones y Agente 2 con contexto RAG + grabación Egress). El costo equivalente de **LiveKit Self-Hosted** queda **pendiente de dimensionar** en Fase Posterior mediante pruebas reales de infraestructura, consumo CPU de Egress, licenciamiento de cancelación de ruido y horas de operación DevOps.

### 5.3 Proyección Mensual Referencial en Fase Posterior (AWS + LiveKit Cloud + SIP Synerjoy)

| Rubro Mensual (USD) | 10 Concurrentes *(25k min/mes)* | 50 Concurrentes *(125k min/mes)* | 100 Concurrentes *(250k min/mes)* |
| :--- | :---: | :---: | :---: |
| **1. Pipeline IA** *(Agentes 1 y 2 + RAG @ ~$0.0295/min promedio)* | $738 | $3,688 | $7,375 |
| **2. Telefonía SIP Synerjoy** *(BYOC @ $0.012/min)* | $300 | $1,500 | $3,000 |
| **3. AWS Core** *(ECS + RDS/pgvector + Redis + S3 + Secrets + Logs)* | $270 | $810 | $1,500 |
| **4. LiveKit Cloud** *(Sin créditos Startups)* | $170 | $980 | $1,850 |
| **TOTAL MENSUAL ESTIMADO (USD)** | **$1,478 / mes** *(**$0.059 / min**)* | **$6,978 / mes** *(**$0.056 / min**)* | **$13,725 / mes** *(**$0.055 / min**)* |
| **TOTAL CON LIVEKIT STARTUPS (AÑO 1)** | **$1,308 / mes** *(**$0.052 / min**)* | **$5,998 / mes** *(**$0.048 / min**)* | **$11,875 / mes** *(**$0.048 / min**)* |

*Frente a la referencia humana tradicional en BPO Colombia (~$3.5M COP/mes ≈ $840 USD para ~4,600 min efectivos = **~$0.182 USD/min** / ~$755 COP/min), la arquitectura proyecta una reducción de costo por minuto efectivo del **67% al 74%**, habilitando modelos comerciales SaaS altamente competitivos.*

---

## 6. Hoja de Ruta Actualizada de Implementación

### Fase 1 (Actual) — Plataforma Modular Local (Docker Compose + LiveKit Cloud, 4 Concurrentes)
1. **Orquestación local de los 8 contenedores** en `docker-compose.yml` siguiendo el flujo de ramas `feature/*` → `develop` en `SynerjoyBPO/synervozia`:
   * `#6 postgres-pgvector` + `#7 redis` con esquema Drizzle ORM, **RLS multi-tenant**, tablas de CDR, negociaciones, acuerdos, consumo de tokens, `audit_logs` y tabla vectorial `knowledge_chunks`.
   * `#2 backend-api` (NestJS bajo Clean Architecture / Hexagonal / SOLID pragmático) + `#8 rag-ingestion-worker` para ingesta de documentos **Markdown** (guiones, objeciones, negociación, políticas y procedimientos).
   * `#3 outbound-dialer` independiente (BullMQ) con control de **4 llamadas simultáneas** (modo 2+2 y balanceo dinámico compartiendo **Inbound + Outbound**), Ley 2300 y AMD.
   * `#4 voicebot-intent` (Agente 1 actual integrado al backend) + `#5 voicebot-rag` (Agente 2 de IA Generativa + RAG).
   * `#1 web-admin` (Next.js) con **diseñador visual de flujos**, monitor de **consumo de tokens**, **CDR**, **dashboard/reportes**, cargue de campañas, gestor Markdown y reproductor/trazabilidad de grabaciones y acuerdos.
2. Validación integral de flujos **Outbound** (marcador → VoiceBot) e **Inbound** (llamadas entrantes/transferidas desde PBX/IVR → VoiceBot) sobre **LiveKit Cloud** con pruebas controladas de 4 llamadas simultáneas.

### Fase 2 (Posterior) — Producción en AWS, Asterisk PBX y Escalamiento SaaS
1. Migración de los contenedores a **AWS (`us-east-1`)** (ECS + RDS PostgreSQL/`pgvector` + ElastiCache + S3 con SSE-KMS/Lifecycle + AWS Secrets Manager), manteniendo `#3 outbound-dialer` siempre desacoplado.
2. Integración telefónica con **Asterisk PBX / SBC propio de Synerjoy** (SIP TLS/SRTP + VPN/Whitelist + restricción `+57`) para llamadas Inbound (transferencias desde PBX/IVR) y Outbound.
3. Activación de **SSO Microsoft Entra ID**, planes comerciales **Multi-tenant SaaS** y escalamiento horizontal a **10–50+ llamadas concurrentes** ajustando cómputo, workers y cuotas sin tocar la lógica de negocio.

### Fase 3 (Posterior) — Dimensionamiento y Evaluación de LiveKit Open Source (Self-Hosted)
1. Con métricas reales de tráfico, consumo de tokens y calidad de audio en producción, ejecutar el **dimensionamiento técnico y financiero real de LiveKit Self-Hosted** (EC2 u On-Premise), incluyendo pruebas de `livekit-egress`, alternativa a Krisp y carga operativa SRE, para decidir si conviene migrar el plano de medios o continuar en LiveKit Cloud.

---

## 7. Próximos Insumos Técnicos para Arrancar la Fase 1

Para iniciar de inmediato la implementación de la Fase 1 sobre `develop` una vez aprobada esta versión de la arquitectura:
1. **Documentación base en Markdown (Agente 2 — RAG):** Contar con un primer paquete de documentos de ejemplo (guión base, matriz de objeciones frecuentes, reglas de negociación y políticas/procedimientos de cobranza) para validar el `rag-ingestion-worker` y las pruebas de recuperación semántica.
2. **Reglas de transferencia Inbound:** Confirmar qué cabeceras SIP o criterios (ej. DID o extensión) usarán los PBX/IVR externos al transferir llamadas hacia LiveKit Cloud para enrutar entre el Agente 1 y el Agente 2.
3. **Campos mínimos del CDR y Reportes:** Confirmar las columnas exactas que requiere Operación/Gerencia en la vista CDR y en el dashboard inicial de reportes para alinear el esquema inicial de PostgreSQL.
