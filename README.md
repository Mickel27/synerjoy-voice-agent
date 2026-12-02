# Synerjoy — Agente de Voz IA para Cobranza

Prueba de concepto (PoC) y arquitectura técnica para un agente conversacional de voz en español colombiano (LiveKit + Deepgram + Gemini + Cartesia) orientado a gestión de cobranza bajo cumplimiento de la Ley 2300 y Habeas Data.

## Estructura del repositorio

- `docs/plan/`: Documentación técnica interactiva (arquitectura y flujo, comparativa de modelos IA, calculadora de costos, plan de desarrollo y normativa/riesgos).
- `voice-agent/`: Implementación del agente de voz en Python (`uv`) con LiveKit Agents, guardrails determinísticos en Python y script de marcación saliente SIP.

## Estado actual y hoja de ruta

- [x] **Fase 0 — Arquitectura y Planificación (`docs/plan-arquitectura`)**: Diseño de arquitectura, selección de stack de baja latencia, análisis de costos y cumplimiento normativo.
- [x] **Fase 1 — Agente de Voz PoC (`feat/voice-agent-poc`)**: Agente funcional en consola (`uv run python agent.py console`) con verificación de identidad, ofertas de descuento determinísticas y registro de acuerdos.
- [ ] **Fase 2 — Llamada saliente independiente (`feat/outbound-sip-call`)**: Realizar llamadas telefónicas reales a celular usando un troncal SIP de pruebas independiente al troncal SIP de Synerjoy.
- [ ] **Fase 3 — Integración con Troncal SIP de Synerjoy**: Conectar el agente directamente al troncal SIP corporativo de Synerjoy.

## Inicio rápido

Consulta las instrucciones detalladas de configuración y ejecución en [voice-agent/README.md](voice-agent/README.md).
