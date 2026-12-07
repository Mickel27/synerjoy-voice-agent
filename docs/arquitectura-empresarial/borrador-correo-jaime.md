# Borrador de respuesta para el Ing. Jaime Chicaiza

**Para:** Jaime Uriel Chicaiza Araujo (`jaime.chicaiza@synerjoy.com`)  
**CC:** Alejandro Blanco Toro (`alejandro.blanco@synerjoy.com`)  
**Asunto:** RE: Avance agente de voz IA  
**Adjuntos recomendados:**
1. `diagrama-arquitectura-integral.png`
2. `diagrama-comparativa-despliegue.png`
*(Opcional: exportar `ARQUITECTURA-INTEGRAL.md` a PDF o enlazarlo directamente desde el repositorio en GitHub una vez aprobado el PR)*

---

Estimado ingeniero Jaime,

Muchas gracias por su retroalimentación. Adjunto los **dos diagramas de arquitectura** (vista integral de componentes/APIs y comparativa de despliegue gestionado vs. autohospedado) y dejo consolidado el documento completo de arquitectura, dimensionamiento y costos en el repositorio (sección `docs/arquitectura-empresarial/ARQUITECTURA-INTEGRAL.md`).

Le resumo las decisiones principales que estructuré para cubrir todos los puntos solicitados:

1. **Arquitectura Híbrida Desacoplada (Node.js/TypeScript + Python en Docker):**
   * **`web/` (Next.js):** Panel web multi-tenant separado exclusivamente para interfaz y administración de campañas/microclientes.
   * **`backend/` (NestJS + Drizzle ORM + BullMQ sobre Redis/Valkey):** API de administración, cargue masivo de listas (CSV/XLSX vía URL prefirmada a S3), motor del marcador *blaster* (control de CPS, concurrencia por troncal, ventanas horarias Ley 2300 y reintentos) y receptor de webhooks firmados. **Solo este servicio tiene acceso directo a PostgreSQL (con Row-Level Security multi-tenant).**
   * **`voice-agent/` (Python `uv` + `livekit-agents`):** Mantiene intacto el núcleo de voz con guardrails determinísticos, Silero VAD y detección de buzón de voz (AMD). Reporta resultados y acuerdos al backend por HTTP interno firmado dentro de red privada.

2. **Pipeline de IA Modular:**
   * Se mantiene **Deepgram Nova-3 (STT) + Gemini 2.5 Flash (LLM) + Cartesia Sonic-3 (TTS)** por su control determinístico en cobranza regulada y menor costo (~$0.0287 USD/min) frente a modelos *speech-to-speech* nativos, contemplando proveedores de respaldo (*fallback*) ante caídas.

3. **LiveKit Cloud (+ Programa Startups) vs. LiveKit Open Source (Self-Hosted):**
   * En el documento y el segundo diagrama detallo qué componentes se autohospedan (`livekit-server`, `livekit-sip`, `livekit-egress`, TURN/TLS y Redis HA) y sus implicaciones reales: apertura de rangos UDP/IP fija, carga operativa DevOps, nodos dedicados de CPU para grabación y la **pérdida de Krisp incluido** (cancelación de ruido de fondo en llamadas celulares, que en Self-Hosted requiere licencia comercial aparte o reemplazo por RNNoise).
   * Con el **Programa para Startups de LiveKit** (hasta ~$23,000 USD entre 1 año del plan Scale, $10,000 en créditos Cloud y $7,000 en inferencia), el escenario más eficiente para arrancar es **Híbrido Gestionado**: LiveKit Cloud + **Troncal SIP propio de Synerjoy (BYOC)** + backend/workers en **AWS (`us-east-1`)**, dejando toda la solución contenerizada en Docker (y compatible con MinIO/Vault/Prometheus) para poder migrar a infraestructura propia si el volumen supera los ~150k–200k min/mes o si un cliente exige despliegue 100% on-premise.

4. **Dimensionamiento, Costos y Seguridad:**
   * Incluí el dimensionamiento de cómputo (vCPU/RAM), almacenamiento (Audio-Only Egress en OGG/Opus ~0.22 MB/min con ciclo de vida S3), ancho de banda y costos mensuales para **10, 50 y 100 llamadas concurrentes** (entre **$0.047 y $0.058 USD/min** todo incluido usando troncal SIP de Synerjoy, frente a ~$0.182 USD/min de operación tradicional; además el mayor ahorro inmediato viene de pasar de Twilio al troncal SIP propio de Synerjoy).
   * En seguridad y observabilidad se incluyó: JWT en cookies `HttpOnly` + MFA + RBAC + PostgreSQL RLS (SSO Microsoft Entra ID en Fase 2), AWS Secrets Manager (o Vault/Infisical on-prem), SIP TLS/SRTP + VPN/IP Whitelist + bloqueo exclusivo a prefijo `+57`, cifrado AES-256, minimización de PII hacia IA con *No-Training*, `audit_logs` inmutable e instrumentación agnóstica con **OpenTelemetry**.

Quedo muy atento a sus comentarios y a los puntos técnicos que prefiera priorizar (especificaciones del troncal SIP de Synerjoy, preferencia entre AWS/Azure y políticas de retención de grabaciones) para agendar una revisión si lo considera oportuno.

Cordialmente,

**Miguel Ángel Blanco**
