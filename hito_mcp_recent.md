# hito_mcp_recent.md

SCOPE: LAST_10_HITOS  
ROLE: HISTORICAL_CONTEXT  
SOURCE: hito_mcp.md

NOTE:  
Este archivo es un recorte operativo de los últimos 10 hitos.  
No reemplaza el historial completo.

recent_hitos_count: 10

## 1. INFRA-DEMO-SAAS-ASTRA-PROVISIONING-01

- `external_operational_change` / `operating_environment_cutover` / `solo_hito`.
- `technical_commit: not_applicable`, `commit_hash: not_applicable`, `technical_push: not_applicable`. Guardian validó la evidencia externa.
- `BegaIA_SaaS` en estado Frozen tras una inicialización y siete recuperaciones con ocho autorizaciones independientes. Guardian verificó 18 objetos, 33 registros y 67 índices en lectura.
- Cuota efectiva y causas de los fallos en `UNKNOWN`. KB operacional, despliegue y habilitación comercial sin acreditar. Sin cutover de aplicación. [Evidencia y límites](hito_mcp.md#infra-demo-saas-astra-provisioning-01).

## 2. INFRA-DEMO-SAAS-ASTRA-BOOTSTRAP-OBSERVABILITY-01

- `existing_repo_change` / `hito_plus_evolucion`. Commit técnico `848cca05c822b7bd6248b3290a8aa29988a9c82b` y push confirmado en `origin/main`.
- Diagnóstico sanitizado de `TARGET_OBJECT_CREATE_FAILED` en el bootstrap Astra V2. Pasaron 138/138 pruebas locales y 20/20 controles independientes.
- Al cierre de observabilidad, la causa remota era `UNKNOWN`, el aprovisionamiento estaba suspendido y la recuperación aún no tenía autorización. [Evidencia local y contexto histórico](hito_mcp.md#infra-demo-saas-astra-bootstrap-observability-01).

## 3. KB-DEMO-SAAS-CONSUMER-COMPATIBILITY-FIX-01

- `existing_repo_change` / `hito_plus_evolucion`. Commit técnico `f316b8d26cc13dbfa890bd0f82d9fc296ed4ea55` y push confirmado en `origin/main`.
- Compatibilidad local de consumidores KB con Astra V2. El índice de versiones conserva la autoridad de publicación y se exige identidad física para la recuperación pública.
- 539/539 pruebas y 25/25 documentos publicados y recuperados en simulación. KB operacional y readiness comercial sin acreditar. [Evidencia y límites](hito_mcp.md#kb-demo-saas-consumer-compatibility-fix-01).

## 4. INFRA-DEMO-SAAS-ASTRA-BOOTSTRAP-ADAPTATION-01

- `existing_repo_change` / `hito_plus_evolucion`. Commit técnico `ea9950c906e212082ccc3961a90a7f0e2404092f` y push confirmado en `origin/main`.
- Bootstrap V2 local para `BegaIA_SaaS` con nueve colecciones, nueve tablas, 33 registros sintéticos, autorización de uso único, control de capacidad y recuperación no destructiva.
- 110/110 pruebas aprobadas en local. Cuota desconocida y aprovisionamiento real sin autorización. [Evidencia del bootstrap V2](hito_mcp.md#infra-demo-saas-astra-bootstrap-adaptation-01).

## 5. KB-DEMO-SAAS-CANONICAL-SOURCE-PARITY-01

- `existing_repo_change` / `solo_hito`. Commit técnico `2fb13fb1b5e7930a45575cad96c1f315fec7c25c` y push confirmado en `origin/main`.
- Twin se incorpora a la configuración sintética de `hotel999` para uso visual. Su disponibilidad para reservas sigue diferida.
- 32/32 pruebas aprobadas. Vista previa local con el handler POST real y persistencia simulada. Sin acreditación de KB operacional ni de Demo SaaS Cloud.
- La generación de 25 documentos no habilita su ingestión automática. [Huellas, evidencia y resoluciones BR1–BR4](hito_mcp.md#kb-demo-saas-canonical-source-parity-01).

## 6. SEC-SAAS-CONFIG-READ-AUTHZ-01

- `existing_repo_change` / `hito_plus_evolucion`. Commit técnico `6f440d0a8929c14beaaccd7af342c4a02651a51c` y push confirmado en `origin/main`.
- Acceso por hotel, proyección sin credenciales almacenadas y actualización selectiva. Se conserva el esquema de roles.
- El Asistente Técnico informó 135 pruebas en 15 archivos. Guardian verificó 122 en 15 archivos y reportó 7 focales de eventos. Persistencia simulada y serialización offline, sin acreditación operacional en Astra.
- AGPT autorizó una base documental con tres personalizaciones locales excluidas. [Evidencia, límites y conciliación](hito_mcp.md#sec-saas-config-read-authz-01).

## 7. PIPELINE-GRAPH-CREATE-LATERAL-CLOSURE-01

- `existing_repo_change` / `hito_plus_evolucion`. Commit técnico `ff0de8c508260f8600e2978ce79872240d580b18` y push confirmado.
- FIX04 pasó 285/285 pruebas. Los cuatro recorridos distinguieron disponibilidad de Wi-Fi e inclusión en tarifa, conservaron seis facetas en T1 y retomaron Create en T2.
- Autoría focal de `mhFlowGraph.plan` (34/34). Sigue abierto `missing_original_prompt_key` en C2/E2. Graph global desactivado y causalidad formal SIN-RDA sin establecer.
- [Matriz operacional y límites](hito_mcp.md#pipeline-graph-create-lateral-closure-01).

## 8. LAB-SIN-RDA-06-ORIGINAL-PREP

- Clasificación: `external_operational_change` / `experimental_evidence_validation` / `solo_hito`. Commit, hash y push técnicos: `not_applicable`.
- El original SIN V2 acreditado permitió revisar el intento preservado. Un revisor independiente no ciego respaldó la admisión lateral y la conservación propuesta. Se cumplieron los 17 predicados.
- El bloque formal RDA permanece idéntico, con veredicto `indeterminate`. Siguen pendientes la fuente hotelera y la atribución causal exclusiva. Sin habilitación operacional ni extensión de custodia.
- [Balance, referencias y limitaciones](hito_mcp.md#lab-sin-rda-06-original-prep).

## 9. OPS-EXPERIMENTAL-EVIDENCE-PROFILES-CUTOVER-01

- Clasificación: `external_operational_change` / `operating_environment_cutover` / `solo_hito`. Commit, hash y push técnicos: `not_applicable`.
- El 25/12/2026, Guardian validó la recuperación de ambos perfiles al estado aprobado con soporte para `experimental_evidence_validation`. El rollback volvió a ser aplicable y quedó sin ejecutar.
- Los perfiles conservan `gpt-6.2-sol / low`. La validación favorable se limita a `gpt-6.3-astra / medium`. Se preservan los rechazos incorrectos históricos y la causa sigue indeterminada.
- [Huellas, pruebas y limitaciones](hito_mcp.md#ops-experimental-evidence-profiles-cutover-01).

## 10. GOV-EXPERIMENTAL-EVIDENCE-CLOSURE-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `6e5d71688338448d3ee4da7e146b6486274cc33a`. Push confirmado en `origin/main`.
- El Operating Model incorporó `experimental_evidence_validation` a `external_operational_change`. Al documentar ese hito, la activación quedó pendiente porque los perfiles externos de `repo_guardian` y `hdoc` solo admitían `operating_environment_cutover`.
- AH debe autorizar acciones, datos y custodia antes de cada operación. AGPT autoriza la admisión documental. El veredicto de evidencia carece de efecto habilitante operacional.
- [Requisitos de evidencia y límites de activación](hito_mcp.md#gov-experimental-evidence-closure-01).
