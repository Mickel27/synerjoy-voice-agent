# Arquitectura Integral Empresarial — Plataforma de Agentes de Voz IA (Synerjoy BPO)

**Autor:** Miguel Ángel Blanco  
**Dirigido a:** Ing. Jaime Uriel Chicaiza Araujo — Director de Tecnología, Synerjoy BPO  
**Copia:** Alejandro Blanco Toro — CEO y Gerente General, Synerjoy BPO  
**Fecha:** Diciembre 2026  
**Versión:** 1.0 (Propuesta para revisión técnica)

---

## 1. Resumen Ejecutivo

Este documento presenta la **arquitectura integral a nivel empresarial** para evolucionar el PoC funcional del agente de voz IA ([voice-agent/](../../voice-agent/README.md)) hacia una plataforma escalable, segura y **multi-tenant**, capaz de:

1. Operar campañas masivas salientes (*blaster*) sobre las carteras de **Synerjoy BPO** cumpliendo la **Ley 2300 de 2023** y **Habeas Data (Ley 1581)**.
2. Replicarse de forma ágil y aislada para **decenas o cientos de microclientes** del sector real con guiones, carteras, numeración y reportes independientes.
3. Desplegarse de manera portable mediante **Docker**, comparando dos modelos de operación de LiveKit: **Escenario A (Híbrido Gestionado: LiveKit Cloud / Plan Startups + AWS)** frente a **Escenario B (Autohospedado: LiveKit Open Source en AWS o Infraestructura Propia On-Premise)**.

> **Recomendación ejecutiva:** Adoptar una arquitectura desacoplada **Node.js/TypeScript (Plano de Control y Marcador Blaster) + Python (Plano de Voz e IA)** sobre **AWS (`us-east-1`)**, iniciando la fase de piloto y escalamiento temprano con **LiveKit Cloud bajo el Programa de Startups** (hasta **~$23,000 USD** en beneficios entre 1 año del plan Scale, $10,000 USD en créditos Cloud y $7,000 USD en inferencia) conectado al **Troncal SIP propio de Synerjoy (BYOC)**. Una vez superado el volumen de punto de equilibrio (>150,000–200,000 min/mes) o ante una exigencia contractual de infraestructura 100% local, la plataforma puede migrar a **LiveKit Open Source + MinIO** sin reescribir la lógica de negocio.

---

## 2. Diagramas de Arquitectura

### 2.1 Diagrama de Arquitectura Integral (Componentes, APIs, Librerías y Protocolos)

![Diagrama de Arquitectura Integral](./diagrama-arquitectura-integral.png)

> Código fuente editable en Mermaid: [diagrama-arquitectura-integral.mmd](./diagrama-arquitectura-integral.mmd)

### 2.2 Comparativa Visual de Despliegue: LiveKit Cloud (Híbrido) vs. LiveKit Self-Hosted (Open Source)

![Comparativa de Despliegue LiveKit Cloud vs Self-Hosted](./diagrama-comparativa-despliegue.png)

> Código fuente editable en Mermaid: [diagrama-comparativa-despliegue.mmd](./diagrama-comparativa-despliegue.mmd)

---

## 3. Desglose Detallado de los 13 Componentes de la Arquitectura

### 3.1 LiveKit y su Integración con Telefonía (Twilio / SIP Trunk)
* **Rol:** Servidor de medios en tiempo real (WebRTC SFU) y pasarela telefónica SIP (`livekit-sip`) que conecta la red telefónica pública (PSTN) con las salas donde operan los agentes IA.
* **Integración actual (PoC):** LiveKit Cloud + Twilio Elastic SIP Trunk (`setup_sip_trunk.py` / `make_call.py`) con cancelación de ruido **Krisp** habilitada a nivel de troncal (`krisp_enabled=True`) y espera de contestación (`wait_until_answered=True`).
* **Integración producción:** Soporta múltiples troncales simultáneos (`SIP_OUTBOUND_TRUNK_ID` por tenant/cartera):
  * **Troncal SIP propio de Synerjoy** para carteras corporativas (reduciendo el costo de telefonía de ~$0.034/min en Twilio a ~$0.012/min local).
  * **Twilio Elastic SIP Trunk** como respaldo (*failover*) o para microclientes externos que requieran numeración rápida independiente.

### 3.2 Backend del Marcador *Blaster* — Decisión: Híbrido Node.js/TypeScript + Python
* **Decisión arquitectónica:** Separar el **plano de control y marcación masiva** en **Node.js / TypeScript (`NestJS + BullMQ`)** y mantener el **plano de voz e IA** en **Python (`uv + livekit-agents`)**.
* **Justificación técnica frente a solo Python o solo Node.js:**
  * **`BullMQ` sobre Redis** ofrece control nativo de alta precisión para un marcador *blaster*: *rate limiting* (CPS — llamadas por segundo), control estricto de concurrencia por troncal SIP y por microcliente, colas con retardo para reintentos (*backoff*) y programación por ventanas horarias (**Ley 2300**).
  * **`livekit-server-sdk` (TypeScript)** es SDK oficial de primera clase para crear salas, despachar agentes (`AgentDispatchClient`) y disparar llamadas SIP (`SipClient`).
  * **Se conserva intacto `voice-agent/` en Python**, donde el ecosistema de `livekit-agents`, plugins de audio/IA y guardrails determinísticos es más maduro y ya está validado en producción de prueba.
  * **Aislamiento y escalabilidad independiente:** El *blaster* (I/O ligero) y los *voice workers* (audio + streaming concurrente) escalan con reglas y recursos distintos en contenedores Docker separados.
* **Funciones críticas integradas en el *Blaster*:**
  * **Motor de cumplimiento Ley 2300:** Valida automáticamente antes de encolar/marcar la ventana horaria legal en Colombia (L-V 7:00 a. m. – 7:00 p. m., Sáb 8:00 a. m. – 3:00 p. m., bloqueo de domingos/festivos) y el límite de contactos semanales por titular.
  * **Detección de Buzón de Voz (AMD — *Answering Machine Detection*):** En cobranza en Colombia, entre el 40% y 60% de las llamadas salientes caen a buzón. Se aplica detección temprana (vía señalización SIP/Twilio y/o heurística acústica y transcripción de los primeros 2–3 segundos en el worker) para colgar de inmediato sin consumir tokens de LLM ni síntesis TTS, reprogramando el reintento en `BullMQ`.

### 3.3 Backend de Administración y APIs (`backend/`)
* **Stack:** **NestJS (TypeScript)** + **Drizzle ORM** + documentación **OpenAPI / Swagger** autogenerada.
* **Principio de dueño único de datos:** **Solo el backend NestJS escribe y consulta PostgreSQL.** El worker de Python **no tiene credenciales de base de datos**:
  1. NestJS le entrega al agente únicamente el contexto mínimo de la llamada vía `metadata` en el despacho de LiveKit (`createDispatch`).
  2. Al finalizar la llamada (o registrar un acuerdo/tipificación), Python envía un **HTTP POST interno autenticado (HMAC / Service Token)** hacia NestJS dentro de la red privada (VPC), y NestJS persiste el resultado, la transcripción y el evento en `audit_logs`.
* **Módulos principales:** Gestión Multi-Tenant (carteras y microclientes), Campañas y Listas, Configuración de Guiones/Reglas de Negocio (topes de descuento, cuotas, fechas), Receptor de Webhooks (LiveKit/SIP/Egress), Reportes y Exportación a CRM/Excel.

### 3.4 Interfaz Web de Administración (`web/`)
* **Stack:** **Next.js (React + TypeScript + Tailwind CSS + shadcn/ui)** en un monorepo compartiendo contratos/tipos con `backend/` (`packages/shared/`).
* **Separación estricta:** Next.js actúa exclusivamente como interfaz de usuario (UI) y capa de presentación — **no aloja workers de BullMQ ni lógica persistente del marcador**, evitando limitaciones de procesos largos y timeouts.
* **Capacidades clave:**
  * Panel multi-tenant con vistas separadas para **SuperAdmin Synerjoy**, **Supervisores de Cartera** y **Microclientes**.
  * Monitor en vivo de campañas (llamadas activas, contactabilidad, acuerdos cerrados, reintentos y pausa de emergencia).
  * Reproductor seguro de grabaciones (vía URLs prefirmadas de S3) sincronizado con la transcripción y los eventos de auditoría (verificación de cédula, oferta aprobada).

### 3.5 Cargue y Gestión de Listas de Contactos y Campañas
* **Flujo optimizado para archivos grandes (500 a 100,000+ registros diarios):**
  1. El usuario sube el CSV/XLSX desde `web/` directamente a **AWS S3** mediante una **URL prefirmada** (evitando saturar el servidor API).
  2. NestJS dispara un job asíncrono en `BullMQ` que lee el archivo por *streaming*, valida columnas obligatorias, normaliza teléfonos a formato **E.164 (`+57...`)**, deduplica registros, cruza contra listas de exclusión (*Do-Not-Call* / Habeas Data) y bloquea prefijos no autorizados.
  3. Genera un reporte inmediato de registros válidos vs. rechazados antes de activar la campaña.

### 3.6 Colas, Workers, Procesos en Background y Webhooks
* **Colas `BullMQ` (sobre Redis/Valkey):**
  * `campaign-ingest`: Parseo, validación y carga masiva de CSV/XLSX.
  * `outbound-dialer`: Despacho controlado de llamadas con *rate-limiting* (CPS), límites de concurrencia por troncal/tenant y pausas por horario Ley 2300.
  * `call-retries`: Reintentos automáticos con *backoff* diferenciado (No contesta, Ocupado, Buzón AMD, Fallo SIP).
  * `post-call-processing`: Conciliación de grabaciones S3, consolidación de costos por llamada y notificaciones/exportaciones hacia sistemas del cliente.
* **Workers de Voz (`voice-agent/`):** Pool de contenedores Python (`livekit-agents`) que se registran automáticamente contra LiveKit mediante WebSocket persistente y toman trabajos de llamadas concurrentes según disponibilidad de CPU/memoria.
* **Webhooks:**
  * **Entrantes (LiveKit / Twilio → NestJS):** Eventos `room_started`, `participant_joined`, `egress_ended`, `room_finished`, todos validados mediante firma criptográfica (JWT/HMAC).
  * **Internos (Python → NestJS):** Reporte de tipificación, acuerdos de pago y métricas de latencia por llamada.

### 3.7 Base de Datos, Almacenamiento y Caché
| Motor | Servicio en AWS (Cloud) | Equivalente On-Premise / Self-Hosted | Uso Principal |
| :--- | :--- | :--- | :--- |
| **PostgreSQL 16** | Amazon RDS for PostgreSQL (Multi-AZ en prod) | PostgreSQL en Docker / Servidor dedicado | Entidades transaccionales (`tenants`, `campaigns`, `contacts`, `calls`, `agreements`, `audit_logs`), configuraciones `JSONB` y aislamiento multi-tenant vía **Row-Level Security (RLS)** gestionado con **Drizzle ORM**. |
| **Redis / Valkey** | Amazon ElastiCache (Valkey/Redis) | Valkey/Redis en Docker | Broker de `BullMQ`, semáforos de concurrencia SIP en tiempo real, *rate limiting* y coordinación interna de **LiveKit Server** (obligatorio en Self-Hosted). |
| **Object Storage (S3)** | **Amazon S3** (SSE-KMS + Lifecycle) | **MinIO** (API 100% compatible con S3) | Grabaciones de audio (**OGG/Opus** generadas por **LiveKit Audio-Only Egress**), archivos CSV/XLSX de campañas y respaldos de transcripciones. |

* **Política de retención y optimización de almacenamiento:**
  * Formato **OGG/Opus a ~24–32 kbps** (voz telefónica nítida): **~0.22 MB por minuto** (aproximadamente 10× más liviano que WAV sin compresión).
  * **S3 Lifecycle:** 30 días en *S3 Standard* (auditoría inmediata) → transición automática a *S3 Glacier Instant Retrieval* (retención regulatoria/contractual de 1 a 5 años) → expiración/borrado seguro automatizado conforme a políticas de **Habeas Data**.

### 3.8 Pipeline de IA: LLM, STT, TTS, VAD y Cancelación de Ruido
Se mantiene el **pipeline modular en cascada (STT → Guardrails Python → LLM → TTS)** validado en el PoC (`voice-agent/agent.py`), priorizando **control determinístico en cobranza regulada**, baja latencia y costo predecible frente a modelos *speech-to-speech* nativos (que hoy tienen mayor costo por minuto y menor control auditable sobre cifras y promesas de pago).

| Capa | Proveedor y Modelo Primario (Actual en PoC) | Configuración Clave de Baja Latencia | Proveedor de Respaldo (*Fallback*) |
| :--- | :--- | :--- | :--- |
| **VAD (Detección de Voz)** | **Silero VAD** (Open Source local en CPU) | Precalentado en `prewarm()`, `min_silence_duration=0.28s` | N/A (corre local dentro del worker) |
| **Cancelación de Ruido** | **Krisp** (incluido en LiveKit Cloud SIP) | Activado en troncal SIP (`krisp_enabled=True`) | **RNNoise / DeepFilterNet** (en Self-Hosted) o licencia comercial Krisp |
| **STT (Voz a Texto)** | **Deepgram Nova-3** (`es`) | Streaming `endpointing_ms=25`, `no_delay=True`, `keyterms` de cobranza Colombia | Azure AI Speech (`es-CO`) / Google Cloud STT v2 |
| **LLM (Razonamiento)** | **Google Gemini 2.5 Flash** (o `Flash-Lite` según caso) | `thinking_budget=0` / `LOW`, `temperature=0.3`, precalentamiento TLS + `preemptive_generation=True`, `function_tool` determinísticos | OpenAI `GPT-4o-mini` / `GPT-4.1-mini` |
| **TTS (Texto a Voz)** | **Cartesia Sonic-3** (`es`) | Streaming por WebSocket (~40–90 ms al primer byte de audio) | ElevenLabs Flash v2.5 / Azure Neural TTS (`es-CO`) |

* **Estrategia de resiliencia ante fallos de proveedores IA:** `livekit-agents` soporta `FallbackAdapter` para conmutar automáticamente al proveedor secundario si el primario devuelve timeout o error 5xx, evitando detener una campaña masiva.

### 3.9 Integración con Telefonía Propia (Synerjoy), Numeración y SIP Trunk
* **Modo Piloto / Microclientes sin troncal propio:** **Twilio Elastic SIP Trunk** con numeración DID dedicada por cliente (o pool de DIDs locales Colombia para mejorar tasa de contestación).
* **Modo Producción Corporativa (Synerjoy BYOC):** Conexión directa del **SBC / PBX de Synerjoy** (Asterisk, FreeSWITCH, Issabel, Avaya o SBC del operador local) hacia LiveKit SIP mediante:
  * Señalización cifrada **SIP sobre TLS (puerto 5061)** y audio cifrado **SRTP**.
  * Conectividad protegida por **VPN Site-to-Site (AWS Site-to-Site VPN)** o **IP Whitelisting estricto** en ambos extremos.
  * **Bloqueo duro de marcación internacional:** Solo se autorizan destinos `+57` (Colombia) a nivel de validación de NestJS, reglas del troncal SIP y SBC corporativo, previniendo fraude telefónico (*toll fraud*).
  * Migración sin cambios en el agente: en el código actual basta asignar el `SIP_OUTBOUND_TRUNK_ID` del troncal corporativo por cartera/tenant.

### 3.10 Monitoreo, Logs, Métricas y Manejo de Errores (Observabilidad)
Se adopta una instrumentación **agnóstica basada en OpenTelemetry** para evitar *vendor lock-in* y permitir pasar de nube a monitoreo corporativo on-premise sin reescribir código:
* **Logs estructurados en JSON sin PII:** `pino` en NestJS y `structlog` en Python, correlacionados siempre por `call_id`, `campaign_id` y `tenant_id`. Cédulas, nombres completos y teléfonos se enmascaran antes de emitir logs.
* **Métricas clave de negocio y voz (OpenTelemetry):**
  * Latencia extremo a extremo por turno (`STT` + `LLM TTFT` + `TTS TTFB` — objetivo `< 900 ms`).
  * Concurrencia activa por troncal SIP, tasa de contestación, % de buzón (AMD), % de verificación de identidad y % de acuerdos logrados.
  * Consumo y costo estimado en tiempo real por llamada y por microcliente.
* **Stack operativo (MVP/Cloud → Producción/On-Prem):**
  * **Errores y excepciones:** **Sentry** (captura inmediata de fallos en NestJS y Python).
  * **Salud de colas:** **Bull Board** embebido y protegido por RBAC en NestJS.
  * **Métricas y logs:** **Grafana Cloud (Loki + Prometheus)** y/o **AWS CloudWatch** en fase inicial; en infraestructura propia, el mismo colector OpenTelemetry exporta a **Prometheus + Grafana + Loki** locales.
  * **Auditoría conversacional IA (Opcional recomendado):** **Langfuse** (open source, desplegable en Docker) para revisar trazas de prompts, llamadas a herramientas y costo exacto de tokens por cliente.

### 3.11 Seguridad, Autenticación y Gestión de Secretos
| Dimensión | Implementación Definida |
| :--- | :--- |
| **Autenticación y Autorización** | **NestJS JWT** almacenado en cookies **`HttpOnly` + `Secure` + `SameSite`** + **MFA obligatorio (TOTP)** + **RBAC** (`SuperAdmin`, `Supervisor`, `Auditor`, `Microcliente`). En Fase 2: integración **SSO corporativo con Microsoft Entra ID** (compatible con el entorno Microsoft 365 de Synerjoy). |
| **Aislamiento Multi-Tenant** | **PostgreSQL Row-Level Security (RLS)** reforzado por `tenant_id` en cada consulta (impide fugas cruzadas entre microclientes incluso ante errores de aplicación). |
| **Seguridad entre Servicios** | Servicios internos en **VPC / subredes privadas** sin exposición pública; validación criptográfica en todos los webhooks; **`voice-agent/` sin acceso directo ni credenciales de PostgreSQL**. |
| **Gestión de Secretos** | **AWS Secrets Manager** en nube (rotación automática de credenciales de BD y API keys; cero archivos `.env` en producción). Equivalente on-premise: **HashiCorp Vault** o **Infisical** (con compatibilidad hacia **Azure Key Vault** si se integra con Entra ID). |
| **Protección de Datos y IA** | Cifrado en reposo **AES-256** (RDS y S3 SSE-KMS) y en tránsito **TLS 1.3 / SRTP**. Acceso a grabaciones únicamente por **URLs prefirmadas de corta duración** (ej. 5 min). **Minimización de PII** enviada al LLM (solo nombre, últimos 4 dígitos para validación en herramienta local y saldo; nunca cédula completa ni direcciones) bajo contratos API con cláusula **Zero Data Retention / No-Training**. |
| **Auditoría Inmutable** | Tabla `audit_logs` (*append-only*) registrando quién subió listas, quién reprodujo grabaciones, cambios en topes de descuento, intentos de verificación de identidad y acuerdos confirmados. |

### 3.12 Infraestructura y Despliegue (Cloud AWS vs. Hardware Local On-Premise)
* **Empaquetado unificado:** Cada componente (`web`, `backend-api`, `backend-blaster`, `voice-agent`) cuenta con su propio `Dockerfile` optimizado y pipeline CI/CD (GitHub Actions → Amazon ECR).
* **Región Cloud recomendada — AWS `us-east-1` (N. Virginia):**
  * **Menor latencia desde Colombia (~50–65 ms)** vía cables submarinos del Caribe frente a `sa-east-1` (São Paulo, que suele enrutar hacia EE. UU. primero o presentar mayor jitter).
  * **Proximidad directa (<15 ms)** con los endpoints de LiveKit US-East, Deepgram, Cartesia y Gemini, reduciendo los saltos de red del pipeline de voz.
  * **Costo ~30–40% inferior** en cómputo y almacenamiento frente a `sa-east-1`.
* **Topología Cloud (AWS):**
  * `web/` y `backend/` en **Amazon ECS Fargate** detrás de Application Load Balancer (ALB) + WAF.
  * `voice-agent/` en **Amazon ECS (Fargate o EC2 `c7g`/`c7i` con Auto Scaling)** escalando por número de llamadas concurrentes / CPU.
  * Datos en **RDS PostgreSQL**, **ElastiCache Valkey/Redis** y **Amazon S3**.
* **Topología Hardware Local (On-Premise Synerjoy):**
  * **Piloto / hasta 25 concurrentes:** 1 servidor físico dedicado Linux (ej. 16 vCPU / 32 GB RAM / NVMe + **Docker Compose**).
  * **Producción empresarial (50–100+ concurrentes):** Clúster mínimo de **2–3 nodos físicos Linux con K3s (Kubernetes ligero)** en alta disponibilidad, separando: Nodo 1 (LiveKit SFU + SIP + TURN + Redis), Nodo 2 (Voice Workers Python + Egress), Nodo 3 (NestJS + Next.js + PostgreSQL + MinIO), protegidos detrás de firewall corporativo/DMZ con IP pública estática y doble canal de Internet dedicado.

### 3.13 Internet / Banda Ancha, Concurrencia y Dependencias Externas
* **Cálculo de ancho de banda por llamada concurrente:**
  * Tramo SIP/RTP (G.711 PCMU/PCMA 64 kbps + overhead IP/UDP/SRTP): **~87–100 kbps por sentido** (~200 kbps bidireccional).
  * Tramo WebRTC (Opus 32–48 kbps + overhead): **~65–80 kbps por sentido**.
  * Tramo hacia APIs IA (audio PCM 16 kHz a Deepgram ~256 kbps subida + audio TTS de Cartesia ~64–128 kbps bajada + JSON LLM): **~0.35 Mbps**.
  * **Total conservador con margen de seguridad (factor 2× para picos y señalización):** **~0.50 – 0.65 Mbps simétricos por llamada concurrente** en escenario Self-Hosted/On-Premise (si los workers corren en AWS y LiveKit está en Cloud, el enlace local de Synerjoy solo consume ~0.18 Mbps por llamada del troncal SIP).
* **Requisitos de calidad de red (QoS) para voz en tiempo real:**
  * Latencia (RTT) al media server: `< 80 ms` (óptimo `< 60 ms`).
  * Jitter: `< 20 ms`.
  * Pérdida de paquetes (*Packet Loss*): `< 0.5%` (crítico para no degradar STT ni generar cortes).
  * En despliegue On-Premise: **Enlace empresarial dedicado simétrico 1:1** con IP pública fija, puertos UDP abiertos para RTP/WebRTC y **canal de respaldo (failover BGP/SD-WAN)** de segundo operador.
* **Dependencias externas críticas:**
  * Proveedores IA (Deepgram, Google Gemini, Cartesia — mitigado con `FallbackAdapter`).
  * Operador de telefonía (Troncal SIP Synerjoy / Twilio — mitigado con failover entre troncales).
  * LiveKit Cloud (solo en Escenario A; eliminado en Escenario B Self-Hosted).

---

## 4. Comparativa Profunda: LiveKit Cloud (+ Plan Startups) vs. LiveKit Open Source (Self-Hosted)

Esta tabla responde directamente la consulta sobre **qué componentes se pueden autohospedar, qué limitaciones aparecen y qué costos ocultos o dependencias existen** al comparar ambos escenarios:

### 4.1 Qué queda Gestionado vs. Autohospedado en cada Escenario

| Componente | Escenario A: Híbrido Gestionado *(Recomendado Fase 1–2)* | Escenario B: LiveKit Self-Hosted (AWS EC2 / On-Premise) |
| :--- | :--- | :--- |
| **LiveKit Server (WebRTC SFU)** | **Gestionado en LiveKit Cloud** (autoescalado global + TURN incluidos) | **Autohospedado** (binario Go + certificados TLS + puertos UDP 50000–60000 + IP pública fija) |
| **LiveKit SIP Bridge** | **Gestionado en LiveKit Cloud** | **Autohospedado** (`livekit-sip` en Docker/K8s + puerto SIP 5060/5061 + RTP 10000–20000) |
| **Grabación (LiveKit Egress)** | **Gestionado en LiveKit Cloud** (escribe directo a tu AWS S3) | **Autohospedado** (servicio `livekit-egress` dedicado en contenedores con CPU reservada → S3/MinIO) |
| **Cancelación de ruido Krisp** | **Incluido nativamente** en LiveKit Cloud (NC + BVC en troncal SIP) | **NO incluido gratis.** Requiere licencia comercial aparte con Krisp o reemplazar por **RNNoise / DeepFilterNet** (menor calidad en ambientes ruidosos) |
| **Redis para coordinación LiveKit** | Gestionado internamente por LiveKit Cloud | **Obligatorio provisionar y mantener** (Valkey/Redis HA) |
| **Telemetría / Analítica de llamadas** | Incluida (panel de sesiones, calidad WebRTC/SIP, logs) | **Debes construirla** (Prometheus + Grafana + OpenTelemetry) |
| **Workers de Voz (`voice-agent/`)** | **En tu AWS ECS/EC2** (evita pagar $0.01/min de *Managed Agents* en volumen, o en LiveKit Cloud durante los créditos Startups) | **En tu AWS EC2 o servidores locales de Synerjoy** |
| **Backend (`NestJS`), UI (`Next.js`), BD y S3** | **En tu AWS** (100% propiedad de Synerjoy) | **En tu AWS o 100% On-Premise Synerjoy** (Postgres + Redis + MinIO) |

### 4.2 Limitaciones y Dependencias Adicionales del Autohospedado (Self-Hosted)
1. **Pérdida de Krisp BVC/NC incluido:** En cobranza telefónica en Colombia, muchos deudores contestan en la calle, transporte público o locales con ruido. Krisp en LiveKit Cloud evita falsos cortes del VAD y mejora notablemente la precisión de Deepgram. En Self-Hosted hay que asumir el costo de licenciar Krisp o aceptar menor calidad con filtros open source.
2. **Complejidad de red (NAT / Firewall / TURN / Puertos UDP):** Autohospedar WebRTC + SIP exige IPs públicas estáticas, apertura de rangos altos de puertos UDP, configuración correcta de `node_ip` / NAT 1:1 en firewall o SBC, y servidor **TURN/TLS** si hay clientes web detrás de firewalls corporativos estrictos.
3. **Carga operativa (DevOps / SRE):** Actualizaciones de seguridad de `livekit-server`, `livekit-sip` y `livekit-egress`, monitoreo de caídas, dimensionamiento manual ante picos de campaña y gestión de alta disponibilidad (HA).
4. **CPU dedicada para Egress:** Grabar decenas de llamadas simultáneas en Self-Hosted requiere aislar `livekit-egress` en nodos dedicados para que los picos de codificación no introduzcan jitter en las llamadas activas.

### 4.3 Oportunidad del Programa LiveKit Startups
LiveKit ofrece un **Programa para Startups** orientado a proyectos tempranos que elimina casi por completo el costo de plataforma durante el primer año:
* **Valor aproximado total:** **~$23,000 USD** combinados:
  * **1 año gratis del Plan Scale** ($500/mes × 12 = **$6,000 USD** ahorrados, incluye 50,000 min/mes de sesiones y preparación SOC 2 / HIPAA).
  * **$10,000 USD adicionales en créditos de LiveKit Cloud** (aplicables a minutos SIP, WebRTC, Egress y hosting de agentes).
  * **$7,000 USD en créditos de inferencia** en socios integrados (ej. Deepgram y otros modelos soportados vía LiveKit Inference).
* **Implicación estratégica para Synerjoy:** Si el proyecto se postula bajo una iniciativa/producto nuevo (por ejemplo, la nueva línea SaaS para microclientes planteada por Gerencia), **el primer año de LiveKit Cloud sale prácticamente a $0 USD**, permitiendo validar operación real, ajustar latencia y medir contactabilidad antes de decidir si justifica invertir en infraestructura y operación DevOps para autohospedar LiveKit.

> **Nota sobre elegibilidad:** Conviene verificar en la postulación si Synerjoy aplica directamente o a través de un spin-off/unidad nueva del producto de microclientes, ya que el programa suele estar dirigido a empresas/startups tempranas con menos de cierto tiempo de constitución o financiación. Incluso **sin** el plan Startups, el Plan **Ship ($50/mes)** cubre cómodamente el piloto inicial.

---

## 5. Dimensionamiento Empresarial, Escalabilidad y Matriz de Costos

### 5.1 Supuestos Operativos del Modelado
Para dimensionar con realismo una operación de cobranza en Colombia bajo **Ley 2300**:
* **Jornada operativa:** 24 días hábiles/mes, ~8 horas efectivas de marcación/día (~192 horas/mes).
* **Factor de utilización promedio sobre concurrencia pico:** ~65% (las campañas tienen picos al inicio de la mañana y final de la tarde, y valles al mediodía).
* **Duración promedio de llamada contestada:** 1.8 minutos (conversación natural con verificación + negociación).
* **Relación llamadas contestadas vs. buzón/AMD:** Se asume ~30% de tiempo adicional de señalización/AMD corto (3–5 seg) sobre llamadas no contestadas, ya contemplado en el margen de telefonía.
* **Referencia TRM:** `$4,150 COP / USD`.

### 5.2 Dimensionamiento Técnico por Escenario de Concurrencia

| Parámetro | Escenario 1: Piloto / Microclientes (**10 Concurrentes**) | Escenario 2: Operación Media (**50 Concurrentes**) | Escenario 3: Gran Escala BPO (**100 Concurrentes**) |
| :--- | :---: | :---: | :---: |
| **Volumen estimado (min efectivos / mes)** | **~25,000 min/mes** *(~580 llamadas/día)* | **~125,000 min/mes** *(~2,900 llamadas/día)* | **~250,000 min/mes** *(~5,800 llamadas/día)* |
| **Equivalencia aprox. en gestores humanos** | ~5 – 6 gestores | ~27 – 30 gestores | ~55 – 60 gestores |
| **Canales SIP simultáneos requeridos** | 12 canales (margen 20%) | 60 canales | 120 canales |
| **Cómputo — `web/` + `backend/` (NestJS + BullMQ)** | 2 vCPU / 4 GB RAM *(2 tareas Fargate)* | 4 vCPU / 8 GB RAM *(2+2 tareas)* | 8 vCPU / 16 GB RAM *(Auto Scaling)* |
| **Cómputo — `voice-agent/` (Python Workers)** *(~0.25 vCPU y 350 MB por llamada activa)* | 4 vCPU / 8 GB RAM *(1–2 contenedores)* | 16 vCPU / 32 GB RAM *(4 contenedores de 4 vCPU)* | 32 vCPU / 64 GB RAM *(8 contenedores de 4 vCPU)* |
| **Cómputo ADICIONAL solo si LiveKit es Self-Hosted** *(SFU + SIP + Audio Egress + TURN)* | +4 vCPU / 8 GB RAM *(1 nodo `c7i.xlarge`)* | +12 vCPU / 24 GB RAM *(SFU/SIP `c7i.xlarge` + Egress `c7i.2xlarge`)* | +24 vCPU / 48 GB RAM *(Clúster HA: 2× SFU/SIP + 2× Egress)* |
| **PostgreSQL (RDS) + Redis (ElastiCache)** | `db.t4g.small` (2 vCPU/2 GB) + `cache.t4g.micro` | `db.t4g.medium` Multi-AZ + `cache.t4g.small` | `db.r6g.large` Multi-AZ + `cache.r6g.large` |
| **Almacenamiento mensual (Grabaciones OGG + Logs/BD)** *(~0.22 MB/min + 20% transcripts/logs)* | **~6.6 GB / mes** *(~80 GB / año)* | **~33 GB / mes** *(~400 GB / año)* | **~66 GB / mes** *(~800 GB / año)* |
| **Ancho de banda — Escenario A (Cloud AWS + SIP Synerjoy)** | **5 Mbps simétricos** en sede Synerjoy *(mín. 10 Mbps rec.)* | **15 Mbps simétricos** en sede Synerjoy *(mín. 30 Mbps rec.)* | **30 Mbps simétricos** en sede Synerjoy *(mín. 50 Mbps rec.)* |
| **Ancho de banda — Escenario B (100% On-Premise Synerjoy)** | **10 Mbps dedicados** *(mín. 20 Mbps rec.)* | **35 Mbps dedicados** *(mín. 60 Mbps rec.)* | **70 Mbps dedicados** *(mín. 100+ Mbps simétricos + respaldo)* |

---

### 5.3 Desglose de Costos Unitarios por Proveedor (Por Minuto Efectivo)

> *Nota clave sobre Cartesia TTS:* En una conversación telefónica bilateral, el agente habla aproximadamente el 45–50% del tiempo (~350–420 caracteres por minuto total de llamada). Con planes pagos de volumen (Startup/Scale), esto equivale a **~$0.016 – $0.020 USD por minuto total de llamada** (en el tier Pro inicial de pruebas puede subir a ~$0.030/min).

| Componente / Proveedor | Costo Unitario Referencia (USD / min) | Notas y Supuestos |
| :--- | :---: | :--- |
| **STT — Deepgram Nova-3 (`es` streaming)** | **$0.0077** *(~$0.0065 en Growth)* | Tarifa PAYG streaming monolingüe. |
| **LLM — Google Gemini 2.5 Flash** | **$0.0030** *(~$0.002–$0.004)* | $0.30/1M input + $2.50/1M output (`thinking_budget=0`, turnos cortos de cobranza). |
| **TTS — Cartesia Sonic-3 (`es`)** | **$0.0180** *(~$0.016–$0.022 en volumen)* | ~400 chars hablados por el agente por min total de llamada. |
| **Subtotal Pipeline IA (STT + LLM + TTS)** | **$0.0287 / min** | **Fijo independiente de LiveKit Cloud vs. Self-Hosted.** |
| **Telefonía — Opción 1: Troncal SIP Synerjoy (BYOC)** | **$0.0120 / min** *(~$50 COP/min)* | Tarifa mayorista típica a celular Colombia (incluye margen ~10% de AMD cortos). |
| **Telefonía — Opción 2: Twilio Elastic SIP (Colombia Móvil)** | **$0.0360 / min** *(base $0.0337 + AMD)* | Ideal para piloto rápido o microclientes sin troncal local. |
| **LiveKit Cloud (Media SIP + WebRTC + Audio Egress)** *(Workers Python corriendo en tu AWS)* | **~$0.006 – $0.008 / min** *(sobre excedentes)* | Plan Ship ($50/mes, 5k min SIP) o Scale ($500/mes, 50k min SIP; $0.003/min SIP + ~$0.001–0.004/min track/audio egress + ~$0.0005 WebRTC). **Con Plan Startups: $0 el Año 1.** |

---

### 5.4 Comparativa Mensual Total por Escenario (USD / mes)

Asumiendo operación productiva con **Troncal SIP propio de Synerjoy ($0.012/min)** y **Workers Python en AWS** *(se muestra en nota el diferencial si se usa Twilio)*:

| Rubro Mensual (USD) | 10 Concurrentes *(25k min/mes)* | 50 Concurrentes *(125k min/mes)* | 100 Concurrentes *(250k min/mes)* |
| :--- | :---: | :---: | :---: |
| **1. Pipeline IA** *(Deepgram + Gemini + Cartesia @ $0.0287/min)* | $718 | $3,588 | $7,175 |
| **2. Telefonía SIP Synerjoy** *(BYOC @ $0.012/min)* | $300 | $1,500 | $3,000 |
| **3. AWS Core** *(ECS Web/API/Workers + RDS + Redis + S3 + Secrets + Logs)* | $260 | $780 | $1,450 |
| **4A. LiveKit Cloud (Escenario A — Sin créditos Startups)** | $170 *(Ship + excedentes)* | $980 *(Scale + excedentes)* | $1,850 *(Scale + excedentes)* |
| **4A*. LiveKit Cloud (Escenario A — Con Plan Startups Año 1)** | **$0** *(cubierto por créditos)* | **$0** *(cubierto por créditos)* | **$0** *(~6–8 meses cubiertos)* |
| **4B. Infra Extra LiveKit Self-Hosted (Escenario B en AWS EC2)** *(Sin incluir costo salarial DevOps ni licencia comercial Krisp)* | $155 *(1× `c7i.xlarge` + tráfico)* | $520 *(SFU + Egress + tráfico + LB)* | $1,050 *(Clúster HA + tráfico + LB)* |
| | | | |
| **TOTAL ESCENARIO A (LiveKit Cloud Estándar + AWS)** | **$1,448 / mes** *(**$0.058 / min**)* | **$6,848 / mes** *(**$0.055 / min**)* | **$13,475 / mes** *(**$0.054 / min**)* |
| **TOTAL ESCENARIO A* (LiveKit Startups Año 1 + AWS)** | **$1,278 / mes** *(**$0.051 / min**)* | **$5,868 / mes** *(**$0.047 / min**)* | **$11,625 / mes** *(**$0.047 / min**)* |
| **TOTAL ESCENARIO B (LiveKit Self-Hosted + AWS)** | **$1,433 / mes** *(**$0.057 / min**)* | **$6,388 / mes** *(**$0.051 / min**)* | **$12,675 / mes** *(**$0.051 / min**)* |
| *Diferencial si se usa Twilio ($0.036/min) en vez de SIP Synerjoy* | *+$600 / mes* | *+$3,000 / mes* | *+$6,000 / mes* |

> **Lectura financiera clave para Gerencia y TI:**
> 1. **El mayor ahorro no está en autohospedar LiveKit al inicio, sino en conectar el Troncal SIP propio de Synerjoy:** pasar de Twilio a SIP Synerjoy ahorra **$3,000 USD/mes** en 50 concurrentes (vs. ~$460 USD/mes de ahorro bruto al autohospedar LiveKit, que además exige tiempo de ingeniería DevOps y sacrifica Krisp incluido).
> 2. **Comparación frente a operación humana tradicional:** Un gestor humano en BPO en Colombia cuesta en promedio ~$3.5M COP/mes (~$840 USD) para ~4,600 minutos efectivos hablados (**~$0.182 USD/min**). La plataforma IA opera entre **$0.047 y $0.058 USD/min** todo incluido (**reducción del 68% al 74% del costo por minuto efectivo**), con escalabilidad instantánea y viabilidad comercial clara para ofrecer paquetes de costo fijo a microclientes.

---

## 6. Hoja de Ruta Recomendada de Implementación

1. **Fase 2.5 — Integración Cloud y Troncal SIP Synerjoy (Semanas 1–2):**
   * Postular al **LiveKit Startup Program** (o activar plan Ship).
   * Contenerizar `voice-agent/` en Docker y desplegarlo en **AWS ECS (`us-east-1`)** con **AWS Secrets Manager**.
   * Conectar el **Troncal SIP de Synerjoy** (SIP TLS/SRTP + VPN/Whitelist + restricción `+57`) en ambiente de pruebas controlado con datos sintéticos.
2. **Fase 3 — MVP del Marcador *Blaster*, API y Panel Multi-Tenant (Semanas 3–6):**
   * Construir `backend/` (**NestJS + Drizzle + PostgreSQL RLS + BullMQ + Redis**) con cargue CSV/XLSX a S3, motor **Ley 2300**, detección **AMD** y webhooks firmados.
   * Construir `web/` (**Next.js**) con autenticación JWT `HttpOnly` + MFA + RBAC, monitoreo de campañas y reproductor de grabaciones (S3 prefirmadas).
   * Habilitar **LiveKit Audio-Only Egress → S3 (OGG/Opus)** y observabilidad (**OpenTelemetry + Sentry + Bull Board + Grafana/CloudWatch**).
3. **Fase 4 — Piloto Controlado y Escalado a Microclientes (Mes 2–3):**
   * Piloto real a **10–25 llamadas concurrentes** sobre una cartera acotada de Synerjoy; medición de latencia, tasa de acuerdos y costo real por minuto.
   * Integración **SSO Microsoft Entra ID** y habilitación del primer lote de microclientes bajo aislamiento RLS.
   * Evaluación con métricas reales (>150k min/mes) de mantener **LiveKit Cloud** o migrar el plano de medios a **LiveKit Self-Hosted** en AWS/On-Premise.

---

## 7. Puntos a Definir con el Área de Tecnología (Synerjoy)

Para aterrizar los accesos y el piloto controlado, sería muy útil confirmar con el equipo de Ingeniería:
1. **Telefonía:** Especificaciones del SBC/PBX de Synerjoy (soporte SIP TLS/SRTP, canales disponibles para piloto y si prefieren VPN Site-to-Site o IP Whitelist hacia LiveKit/AWS).
2. **Nube corporativa:** Confirmar si Synerjoy ya tiene cuenta corporativa en **AWS** (o si prefieren estandarizar el despliegue cloud en **Azure** por su ecosistema Microsoft 365 / Entra ID — la arquitectura Docker + Postgres + Redis + OpenTelemetry es 100% portable entre ambas nubes).
3. **Retención de grabaciones y cumplimiento:** Tiempo exacto de retención legal/contractual exigido por las entidades mandantes para configurar las reglas de ciclo de vida en S3/MinIO.
4. **LiveKit Startup Program:** Validar si conviene aplicar como nueva unidad/iniciativa de producto para microclientes y aprovechar la bolsa de créditos del primer año.
