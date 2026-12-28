// Path: .runtime-analysis/runtime-map-v1/00-box-index.md

# Runtime Map V1 — Box Index

## Propósito

Este archivo define las cajas conceptuales estables del Runtime Map V1.

Está pensado para dos usos:

```text
1. Lectura humana
   Para entender responsabilidades, riesgos y fronteras conceptuales.

2. Uso machine-friendly
   Para que AGPT, agente técnico, Guardian y HDOC puedan referirse a zonas del runtime
   mediante `box_id`, `risk_tags`, `code_refs` y alcance explícito.
```

Este archivo no autoriza refactor.  
No modifica arquitectura.  
No define módulos físicos obligatorios.  
No reemplaza tests.

---

## Regla principal

```text
box_id = estable
code_refs = recalculables
```

Los `box_id` deben mantenerse estables.

Los `code_refs` pueden quedar desactualizados si cambia `messageHandler.ts`, por lo que deben refrescarse con el `00-code-index.md` antes de usarlos como evidencia exacta en un hito técnico.

---

## Refresh focal vigente — PIPELINE-GRAPH-CREATE-LATERAL-CLOSURE-01

```yaml
hito_id: PIPELINE-GRAPH-CREATE-LATERAL-CLOSURE-01
commit_base: ff0de8c508260f8600e2978ce79872240d580b18
technical_push: confirmed
previous_snapshot_commit: 84fa344707dfb6108503e007ffe948400f1dc8b5
messageHandler_lines: 16202
previous_messageHandler_lines: 16175
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6312-L6525
  bodyLLM: L7818-L15104
  posLLM: L15599-L15640
  handleIncomingMessage: L15652-L15654
  handleIncomingMessageWithPlanner: L15702-L16202
```

Las cajas impactadas son `turnDecision` y `faqPoliciesAmenities`. Entre las siete revisadas, `reservation.create`, `graphClassifierPolicy` y `persistenceReply` conservan sus responsabilidades. El lateral trata el recibo del escritor sin modificarlo. Se mantienen los `box_id`. [Auditoría de cajas](00-snapshot.md#refresh-focal-vigente--pipeline-graph-create-lateral-closure-01).

<a id="refresh-focal-vigente--exp-sin-rda-turn-lifecycle-01"></a>

## Refresh focal histórico — EXP-SIN-RDA-TURN-LIFECYCLE-01

```yaml
hito_id: EXP-SIN-RDA-TURN-LIFECYCLE-01
commit_base: 84fa344707dfb6108503e007ffe948400f1dc8b5
technical_push: confirmed
previous_snapshot_commit: 975450adbacefcdb4c75e5452d6f6157c4a8824b
messageHandler_lines: 16175
previous_messageHandler_lines: 16158
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6310-L6523
  bodyLLM: L7816-L15077
  posLLM: L15572-L15613
  handleIncomingMessage: L15625-L15627
  handleIncomingMessageWithPlanner: L15675-L16175
```

Guardian registró una caja tocada y cinco revisadas. Se conservan los identificadores y las referencias internas quedan en `needs_refresh`. [Auditoría de cajas](00-snapshot.md#refresh-focal-vigente--exp-sin-rda-turn-lifecycle-01).

<a id="refresh-focal-vigente--lab-sin-rda-05-prep"></a>

## Refresh focal histórico — LAB-SIN-RDA-05-PREP

```yaml
hito_id: LAB-SIN-RDA-05-PREP
commit_base: 975450adbacefcdb4c75e5452d6f6157c4a8824b
technical_push: confirmed
previous_snapshot_commit: 63c6f8927572f98c55b98021d8fd5212fe9480ad
messageHandler_lines: 16158
previous_messageHandler_lines: 16142
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6310-L6523
  bodyLLM: L7816-L15077
  posLLM: L15572-L15613
  handleIncomingMessage: L15625-L15627
  handleIncomingMessageWithPlanner: L15675-L16158
  persistCreateLateralCategoryIfNeeded: L2490-L2512
```

El refresh conserva los IDs de caja. Los rangos acreditados corresponden a funciones. Las demás referencias internas por caja quedan en `needs_refresh`. [Scan y auditoría de cajas](00-snapshot.md#refresh-focal-vigente--lab-sin-rda-05-prep).

<a id="refresh-focal-vigente--lab-sin-rda-04-prep"></a>

## Refresh focal histórico — LAB-SIN-RDA-04-PREP

```yaml
hito_id: LAB-SIN-RDA-04-PREP
commit_base: 63c6f8927572f98c55b98021d8fd5212fe9480ad
technical_push: confirmed
previous_snapshot_commit: bcc7907474f660f5484c3980bbe186adb8bf3d95
messageHandler_lines: 16142
previous_messageHandler_lines: 16098
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6310-L6523
  bodyLLM: L7816-L15070
  posLLM: L15565-L15606
  handleIncomingMessage: L15618-L15620
  handleIncomingMessageWithPlanner: L15663-L16142
```

El refresh conserva los IDs de caja. El scan acredita rangos de función y las referencias internas por caja quedan en `needs_refresh`. [Scan y auditoría de cajas](00-snapshot.md#refresh-focal-vigente--lab-sin-rda-04-prep).

<a id="refresh-focal-vigente--pipeline-graph-create-lateral-01"></a>

## Refresh focal histórico — PIPELINE-GRAPH-CREATE-LATERAL-01

```yaml
hito_id: PIPELINE-GRAPH-CREATE-LATERAL-01
commit_base: bcc7907474f660f5484c3980bbe186adb8bf3d95
technical_push: confirmed
previous_snapshot_commit: 086937b56556814a5bb54513fe89f209a5eac497
messageHandler_lines: 16098
previous_messageHandler_lines: 15998
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6310-L6523
  bodyLLM: L7816-L15065
  posLLM: L15560-L15601
  handleIncomingMessage: L15613-L15615
  handleIncomingMessageWithPlanner: L15622-L16098
```

El refresh conserva los IDs de caja. Los rangos de función corresponden al scan acreditado. Las referencias internas por caja quedan en `needs_refresh`. [Scan y auditoría de cajas](00-snapshot.md#refresh-focal-vigente--pipeline-graph-create-lateral-01).

<a id="refresh-focal-vigente--exp-sin-rda-observation-boundary-01"></a>

## Refresh focal histórico — EXP-SIN-RDA-OBSERVATION-BOUNDARY-01

```yaml
hito_id: EXP-SIN-RDA-OBSERVATION-BOUNDARY-01
commit_base: 086937b56556814a5bb54513fe89f209a5eac497
technical_push: confirmed
previous_snapshot_commit: f2293b1f816ba7a98e7d732bc6e20134ac53003f
messageHandler_lines: 15998
previous_messageHandler_lines: 15994
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
focal_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6290-L6503
  bodyLLM: L7783-L14979
  posLLM: L15474-L15515
  handleIncomingMessage: L15519-L15998
```

Los rangos internos fuera del refresh focal conservan el estado `needs_refresh`. [Auditoría de cajas](00-snapshot.md#refresh-focal-vigente--exp-sin-rda-observation-boundary-01) y [referencias focales](00-code-index.md#refresh-focal-vigente--exp-sin-rda-observation-boundary-01).

<a id="refresh-focal-vigente--exp-begaia-sin-rda-observational-pilot-01"></a>

## Refresh focal histórico — EXP-BEGAIA-SIN-RDA-OBSERVATIONAL-PILOT-01

```yaml
hito_id: EXP-BEGAIA-SIN-RDA-OBSERVATIONAL-PILOT-01
commit_base: f2293b1f816ba7a98e7d732bc6e20134ac53003f
technical_push: confirmed
previous_snapshot_commit: af84493f23432486291060f3171ea7de260b37be
messageHandler_lines: 15994
previous_messageHandler_lines: 15620
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
focal_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6285-L6498
  bodyLLM: L7778-L14977
  posLLM: L15472-L15513
  handleIncomingMessage: L15517-L15994
focal_refs:
  getObjectiveContext: L1002-L1088
  getRecentHistorySafe: L4481-L4490
  getRecentHistory: L4535-L4569
  labC05Log: L6111-L6144
  labC05Decision: L6187-L6217
```

Guardian acreditó los cuatro rangos de función y las cinco referencias focales
sobre el commit técnico publicado. Las demás referencias internas del handler
requieren recálculo y conservan el estado `needs_refresh`.

## Refresh focal histórico — FIX-MULTICHANNEL-CREATE-CHECKOUT-CONTINUITY-F3-01

```yaml
hito_id: FIX-MULTICHANNEL-CREATE-CHECKOUT-CONTINUITY-F3-01
commit_base: af84493f23432486291060f3171ea7de260b37be
technical_push: confirmed
previous_snapshot_commit: 81bca3930e9cbaf4cd1baa67625115984e3a42f1
messageHandler_lines: 15620
previous_messageHandler_lines: 15596
scanned_file: lib/handlers/messageHandler.ts
top_level_code_refs_status: fresh
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
functions:
  preLLM: L6062-L6274
  bodyLLM: L7548-L14687
  posLLM: L15182-L15223
  handleIncomingMessage: L15227-L15620
focal_refs:
  contextual_checkout_guard: L8364-L8388
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
  reviewed:
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - F3 multicanal, Chrono activo e inactivo y fronteras de elegibilidad.
      - Reparación temporal, F2, A1, cotización y confirmación.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

F3 añade 24 líneas netas en `bodyLLM`. Guardian acreditó los cuatro rangos de función y el rango focal del guard de checkout contextual. Las demás referencias internas requieren recálculo antes de usarse sobre este commit.

## Snapshot base histórico

```yaml
map_id: runtime-map-v1
repo: /home/marcelo/begasist
base_file: lib/handlers/messageHandler.ts
commit_base: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
messageHandler_lines: 15554
knowledgeBaseAgent_lines: 158
working_tree_status: expected_untracked_residual_present
analysis_scope: focal_refresh_fix_conversational_context_kb_fastpath_01_at_28e23cc4bf8235b940df44bbac72d3ac56e48e10
baseline_status: fix_conversational_context_kb_fastpath_01_focal_evidence_refreshed
global_freshness_claim_allowed: false
```

Snapshot focal anterior preservado:

```yaml
commit_base: 3234f6456ccb93b93214eeb3742fc254455bce90
messageHandler_lines: 14592
analysis_scope: focal_refresh_fix_demo_m6_discard_object_scope_01_at_3234f6456ccb93b93214eeb3742fc254455bce90
provenance: historical_focal_snapshot_preserved
```

## Auditoría histórica: FIX-CONVERSATIONAL-CONTEXT-KB-FASTPATH-01

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
  reviewed:
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Recall explicito, antecedente, roles y limite verificados
      - FAQ normal, clasificacion y retrieval preservados
      - Aislamiento multicanal y guards transaccionales cubiertos
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
runtime_map:
  applies: true
  conceptual_change: false
  evidence_refresh: true
  top_level_code_refs_status: fresh
  internal_code_refs_status: needs_refresh
  global_freshness_claim_allowed: false
top_level_code_refs:
  preLLM: L6062-L6274
  bodyLLM: L7548-L14621
  posLLM: L15116-L15157
  handleIncomingMessage: L15161-L15554
focal_code_refs:
  explicit_recall_history: L6324-L6356
  kb_fastpath_propagation: L13305-L13314
  knowledge_agent_contract: L28-L35
  knowledge_agent_messages: L129-L133
```

Los 19 `box_id`, sus responsabilidades, relaciones y taxonomia permanecen
intactos. Los rangos top-level y focales entregados por Guardian quedan
frescos; `handleIncomingMessage` termina en EOF L15554 pese a la subestimacion
del scanner por su firma multilinea. Los demas internos conservan estado
`needs_refresh` y no se desplazan por inferencia.

## Auditoría histórica preservada: FIX-MODIFY-CANCEL-PRECEDENCE-01

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.canonicalReservationReadPath
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
    - runtime.messageHandler.bodyLLM.channelCopyCorridor
    - runtime.graph
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Exclusion mutua modify/cancel y confirmacion obsoleta bloqueada
      - Target explicito, referencia ambigua y conflicto fail-closed cubiertos
      - Continuidad FAQ, modify normal y restauracion de slots canonicos cubiertas
  conceptual_change: false
  evidence_refresh: true
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
runtime_map:
  applies: true
  conceptual_change: false
  evidence_refresh: true
  code_refs_status: focal_fresh_global_unasserted
  refresh_required: true
  global_freshness_claim_allowed: false
```

Evidencia física focal histórica de modify preview:

```yaml
hito_id: REF-RUNTIME-MAP-MODIFY-PREVIEW-01
repository_baseline_head: 0a413160c4e44a2632f0b4ff054ebc113048fef9
source_code_commit: 0da07bc606a962a0ce39c9e924e158435a520e83
repository_baseline_blob: 64dced354cb0fc46b04f43c9104b2ef2c6d5b473
source_code_blob: 64dced354cb0fc46b04f43c9104b2ef2c6d5b473
source_blob_matches_repository_baseline: true
focal_refresh_complete: true
runtime_map_refresh_required: true
refresh_required: true
global_freshness_claim_allowed: false
top_level_code_refs:
  preLLM: L5021-L5233
  bodyLLM: L6248-L12975
  posLLM: L13470-L13511
  handleIncomingMessage: L13515-L13844
focal_internal_code_refs:
  preview_composition: L1294-L1420
  preview_persistence: L1533-L1581
  modify_ingress_state: L12002-L12187
  modify_execution_context: L2310-L2326
  modify_execution: L2383-L2450
  canonical_merge: L2605-L2657
  last_proposal_text_cas: lib/db/convState.ts:L550-L582
  early_confirmation_arbitration: L8009-L8272
  late_confirmation_arbitration: L10890-L10991
internal_code_refs_status: focal_fresh_global_unasserted
generated_scan_limitations:
  - function-size-map reports 13845 split entries for a 13844-line file with trailing newline
  - handleIncomingMessage is undercounted because its signature contains a multiline type literal
  - canonical output contains Markdown hard-break spaces and a final blank line
remaining_stale_references:
  - non-focal code refs were not recalculated
  - non-focal persistenceReply ranges remain needs_refresh
  - availabilityInquiry refs marked needs_refresh remain unchanged
  - fallbackLocal ref marked needs_refresh remains unchanged
```

Provider/MCP permanece fuera de la taxonomía de boxes; las referencias listadas
como `physical_dependencies` son sólo boundaries físicos. Astra se registra
como dependencia externa materializada y verificada, sin ejecutar cambios:

```yaml
external_dependency:
  keyspace: hotel_data
  table: demo_cm_reservations
  column: num_guests
  type: int
  nullable: true
  default: none
  backfill: none
  materialized: true
  verified: true
```

## Cierre diferido registrado

El cierre de `FIX-RUNTIME-RESERVATION-SNAPSHOT-COMPLETENESS-AFTER-MODIFY-01`
conserva los `box_id` existentes. La evidencia se refiere al commit
`3bb821a3240fcf92aebae3424ebde4ba92699780`; el snapshot operativo actual se
mantiene en su descendiente `0da07bc606a962a0ce39c9e924e158435a520e83`.

```yaml
historical_audit:
  modified_boxes:
    - runtime.messageHandler.bodyLLM
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.canonicalReservationReadPath
    - runtime.graph.reservationSnapshot
  invariants:
    - modify hydration uses evidence from the same reservationId
    - current confirmed reservation dominates guest-wide fallback
    - canonical reads do not merge different reservationIds
    - no conversational state cloning
  verdict: valid
```

---

## Convenciones

### kind

```yaml
kind:
  runtime_host: runtime principal
  runtime_stage: etapa interna del runtime
  sub_runtime: runtime interno dominante
  decision_gate: compuerta de decisión / precedencia
  domain_group: agrupación funcional
  operational_corridor: ruta operacional
  cross_cutting_corridor: corredor transversal
  state_boundary: frontera de estado
  output_boundary: frontera de respuesta / salida
  semantic_layer: capa semántica / probabilística / policy
  fallback_layer: último recurso seguro
```

### confidence

```yaml
confidence:
  high: rango detectado por firma clara de función o evidencia directa
  medium: rango inferido por densidad de markers y coherencia conceptual
  low: rango probable pero mezclado con otras responsabilidades
  needs_refresh: requiere recomposición contra código actual
```

### risk_tags

Los `risk_tags` ayudan a diseñar hitos y auditar diffs.

Ejemplos:

```text
precedence
temporal_repair
slot_attribution
confirmation_gating
quote_gating
target_resolution
fallback_permission
state_preservation
channel_copy
ux_regression
```

---

# Boxes

```yaml
boxes:
  - box_id: runtime.messageHandler
    label: messageHandler.ts
    level: 1
    parent: runtime
    kind: runtime_host
    human_summary: >
      Runtime conversacional principal vigente. Recibe el turno normalizado,
      coordina etapas internas y produce una salida hacia el canal.
    responsibilities:
      - host del runtime conversacional principal
      - coordinar preLLM, bodyLLM y posLLM
      - conectar entrada normalizada con salida al canal
      - mantener continuidad conversacional
    risk_tags:
      - regression_sensitive
      - large_file
      - shared_state
      - routing
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L1-L15994
        confidence: high
    related_boxes:
      - runtime.messageHandler.preLLM
      - runtime.messageHandler.bodyLLM
      - runtime.messageHandler.posLLM
      - runtime.messageHandler.handleIncomingMessage
    forbidden_assumptions:
      - No asumir que todo messageHandler.ts debe refactorizarse.
      - No pedir fixes genéricos sobre todo el archivo.
      - No tratar este archivo como un único corredor.

  - box_id: runtime.messageHandler.handleIncomingMessage
    label: handleIncomingMessage
    level: 1
    parent: runtime.messageHandler
    kind: runtime_stage
    human_summary: >
      Entrypoint público del runtime conversacional.
    responsibilities:
      - recibir entrada normalizada
      - iniciar el flujo interno del runtime
      - actuar como frontera pública de entrada
    risk_tags:
      - entrypoint
      - runtime_boundary
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L15517-L15994
        confidence: high
    related_boxes:
      - runtime.messageHandler
      - runtime.messageHandler.preLLM
    forbidden_assumptions:
      - No confundir con handleChannelMessage.
      - No confundir con bodyLLM.

  - box_id: runtime.messageHandler.preLLM
    label: preLLM
    level: 1
    parent: runtime.messageHandler
    kind: runtime_stage
    human_summary: >
      Etapa previa que prepara contexto, estado conversacional, historial y señales
      necesarias para bodyLLM.
    responsibilities:
      - preparar contexto
      - recuperar conv_state
      - preparar historial
      - construir señales previas
      - alimentar bodyLLM
    risk_tags:
      - context_loading
      - state_input
      - history
      - pre_runtime
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L6285-L6498
        confidence: high
    related_boxes:
      - runtime.messageHandler.bodyLLM
      - runtime.messageHandler.bodyLLM.turnDecision
    forbidden_assumptions:
      - No asumir que preLLM decide la ruta final.
      - No mezclar preparación de contexto con ejecución transaccional.

  - box_id: runtime.messageHandler.bodyLLM
    label: bodyLLM
    level: 2
    parent: runtime.messageHandler
    kind: sub_runtime
    human_summary: >
      Sub-runtime dominante dentro de messageHandler.ts. Concentra decisión de turno,
      corredores operacionales, estado compartido, fallback, graph/classifier/policy
      y respuesta candidata.
    responsibilities:
      - decidir ruta operacional dominante
      - coordinar corredores internos
      - leer y preservar estado conversacional
      - aplicar compuertas de seguridad
      - generar respuesta candidata
      - activar fallback o capa semántica cuando corresponde
    risk_tags:
      - regression_sensitive
      - precedence
      - shared_state
      - early_return
      - routing
      - temporal_repair
      - fallback
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L7778-L14977
        confidence: high
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors
      - runtime.messageHandler.persistenceReply
    forbidden_assumptions:
      - No asumir que bodyLLM es solamente una llamada LLM.
      - No extraer sin tests de paridad.
      - No corregir un corredor sin revisar corredores relacionados.
      - No tocar bodyLLM de forma genérica sin declarar cajas impactadas.

  - box_id: runtime.messageHandler.bodyLLM.turnDecision
    label: Decisión de turno
    level: 3
    parent: runtime.messageHandler.bodyLLM
    kind: decision_gate
    human_summary: >
      Router / árbitro / precedencia. Decide qué ruta domina para el turno actual
      a partir del mensaje, estado previo, slots, foco, target, historial,
      structured analyze, graph/classifier/policy y fallback permitido.
    responsibilities:
      - arbitrar señales
      - decidir ruta dominante
      - bloquear rutas inseguras
      - preservar estado relevante
      - evitar acciones sensibles sin target o confirmación
      - decidir si fallback queda permitido
    risk_tags:
      - precedence
      - temporal_repair
      - slot_attribution
      - confirmation_gating
      - reference_resolution
      - domain_lock
      - fallback_permission
      - routing
    code_refs:
      - file: lib/handlers/messageHandler.ts
        label: early_modify_confirmation_arbitration
        range: L8009-L8272
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: late_modify_confirmation_arbitration
        range: L10890-L10991
        confidence: needs_refresh
      - file: lib/agents/classify/keywords.ts
        range: L6-L6
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.operationalCorridors
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
      - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
      - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    forbidden_assumptions:
      - No tratar esta caja como dominio de negocio.
      - No ejecutar acciones transaccionales conceptualmente aquí.
      - No permitir que fallback gane antes que guards críticos.
      - No asumir que structured analyze decide sin arbitraje.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors
    label: Corredores operacionales
    level: 3
    parent: runtime.messageHandler.bodyLLM
    kind: domain_group
    human_summary: >
      Conjunto de rutas internas posibles dentro de bodyLLM una vez que la decisión
      de turno eligió o habilitó un camino.
    responsibilities:
      - agrupar rutas operacionales
      - separar familias de comportamiento
      - exponer riesgos de solapamiento
      - orientar lectura y auditoría de fixes
    risk_tags:
      - duplicated_logic
      - shared_state
      - corridor_overlap
      - regression_sensitive
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L6248-L12975
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation
      - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
      - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
      - runtime.messageHandler.bodyLLM.operationalCorridors.billingSupport
      - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
      - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
    forbidden_assumptions:
      - No asumir que los corredores existen como módulos físicos.
      - No aplicar un fix a un corredor sin revisar corredores relacionados.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.reservation
    label: Reservation
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors
    kind: domain_group
    human_summary: >
      Agrupa corredores relacionados con reservas: create, modify, cancel y snapshot.
      Es el dominio transaccional más sensible del runtime.
    responsibilities:
      - agrupar create, modify, cancel y snapshot
      - proteger acciones sensibles
      - preservar continuidad de reserva
      - separar acciones transaccionales de consultas informativas
    risk_tags:
      - transactional_state
      - shared_slots
      - target_resolution
      - confirmation_gating
      - reservation_context
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L6248-L12975
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    forbidden_assumptions:
      - No tratar Reservation como sinónimo de Create.
      - No aplicar reglas transaccionales sin target o confirmación.
      - No mezclar snapshot con create por defecto.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    label: Create
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors.reservation
    kind: operational_corridor
    human_summary: >
      Corredor de creación de reservas. Completa slots, valida fechas,
      consolida rangos en palabras sin año cuando corresponde, preserva actor
      conversacional y genera quote/proposal con confirmación explícita.
    responsibilities:
      - slot ingestion
      - date repair
      - word dates without year
      - availability check
      - quote gating
      - checkOut pending attribution
      - proposal confirmation
      - confirmAndCreate guard
    risk_tags:
      - create_flow
      - slot_attribution
      - temporal_repair
      - conversational_identity
      - temporal_parser_support
      - quote_gating
      - confirmation_gating
      - availability
      - create_vs_modify_contamination
      - state_preservation
      - persistence
      - canonical_dominance
      - stale_state
      - provider_result_projection
      - null_preservation
      - provider_contract
      - schema_compatibility
    code_refs:
      - file: lib/handlers/messageHandler.ts
        label: pers_01_attribution_contract
        range: L5830-L5903
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: pers_01_canonical_reread_and_cas_dispatch
        range: L5905-L5986
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: pers_01_graph_invocation_attribution
        range: L11426-L11457
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: pers_01_post_graph_persistence
        range: L12554-L12590
        confidence: needs_refresh
      - file: lib/db/convState.ts
        label: pers_01_lastProposal_text_cas
        range: L550-L582
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: compact_capture
        range: L1038-L1059
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: preLLM_capture
        range: L4917-L4939
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: toStrictSlots
        range: L3271-L3280
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: mergeReservationSlots
        range: L3282-L3295
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: create_ingress_gating
        range: L11646-L11719
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: confirmation_context_detection
        range: L9878-L9901
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: explicit_CONFIRMAR_guard
        range: L10214-L10231
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: create_confirmation_execution
        range: L10612-L10718
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: confirmAndCreate_provider_call
        range: L10648
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: quoted_snapshot_and_persistence
        range: L12340-L12402
        confidence: needs_refresh
      - file: test/unit/messageHandler.create_execution_integrity.spec.ts
        label: parity_test
        range: L265-L296
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: createdReservation
        range: L10559-L10569
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: reservationHistory_merge
        range: L10570-L10581
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: canonical_merge_for_reply
        range: L10582-L10586
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: reservationSlots_persistence
        range: L10587-L10595
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: lastReservation_persistence
        range: L10598
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: canonical_reply_projection
        range: L10608-L10617
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: observable_reply
        range: L10619-L10638
        confidence: needs_refresh
    physical_dependencies:
      - { file: lib/agents/reservations.ts, label: confirmAndCreate, range: L518-L543 }
      - { file: lib/tools/mcp.ts, label: createReservationTool, range: L266-L275 }
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    forbidden_assumptions:
      - No reinterpretar checkOut explícito como checkIn.
      - No cotizar con rango temporal inválido.
      - No confirmar sin proposal válida.
      - No capturar laterales como slots de reserva.
      - No asumir que toda consulta de disponibilidad es create.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    label: Modify
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors.reservation
    kind: operational_corridor
    human_summary: >
      Corredor de modificación de reservas existentes. Requiere target,
      compone patch transaccional, persiste preview y exige confirmación
      explícita antes de ejecutar.
    responsibilities:
      - reference resolution
      - selectedReservationTarget
      - modifyState
      - activeField
      - pendingPatch
      - awaitingConfirmation
      - preview gating
      - date modify repair
      - modify confirmation
    risk_tags:
      - modify_flow
      - target_resolution
      - selected_target
      - temporal_repair
      - active_field
      - confirmation_gating
      - reservation_update_execution
      - create_vs_modify_contamination
      - state_preservation
      - persistence
      - canonical_dominance
      - stale_state
      - quote_gating
      - slot_attribution
      - provider_result_projection
      - null_preservation
      - provider_contract
      - schema_compatibility
    code_refs:
      - file: lib/handlers/messageHandler.ts
        label: buildModifyPreviewPatch
        range: L1294-L1308
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: applyModifyPreviewPatch
        range: L1310-L1323
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: preview_reply
        range: L1347-L1420
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: preview_persistence
        range: L1623-L1681
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: buildModifyUnverifiedTargetReply
        range: L1522
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: buildModifyActionabilityFailureReply
        range: L1530
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: modify_ingress_state
        range: L12002-L12187
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: early_preview_confirmation_arbitration
        range: L8009-L8272
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: late_preview_confirmation_arbitration
        range: L10890-L10991
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: persistModifyExecutionContext
        range: L2310-L2326
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: executeModifyReservationWithSnapshot
        range: L2483-L2558
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: canonical_merge
        range: L2713-L2818
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: resolveLocalActionableModifyTarget
        range: L2845-L2932
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: resolveGuestWideMaterialModifyTarget
        range: L2934-L3009
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: resolveActionableModifyTarget
        range: L3011-L3024
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: readConversationsByGuestId
        range: L3327-L3339
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: resolveCanonicalGuestScope
        range: L3341-L3361
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: resolveReservationListSource
        range: L3363-L3410
        confidence: needs_refresh
    physical_dependencies:
      - { file: lib/agents/reservations.ts, range: L550-L578 }
      - { file: lib/tools/mcp.ts, range: L277-L295 }
      - { file: lib/mcp/channelManagerAdapter.ts, range: L164-L185 }
    evidence_risks:
      - 'L2620-L2622: numGuests uses Object.prototype.hasOwnProperty.call(preferred, "numGuests") before choosing preferred.numGuests or base.numGuests'
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    forbidden_assumptions:
      - No modificar sin target claro.
      - No ejecutar updateReservation antes de preview y confirmación explícita.
      - No aplicar reglas de create sin verificar contexto modify.
      - No perder activeField durante follow-up.
      - No saltarse desambiguación si hay múltiples reservas.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    label: Cancel
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors.reservation
    kind: operational_corridor
    human_summary: >
      Corredor de cancelación de reservas. Acción sensible que requiere target claro
      y confirmación adecuada.
    responsibilities:
      - cancel target resolution
      - pendingCancellation
      - cancel confirmation
      - cancel execution guard
      - post-cancel state
    risk_tags:
      - cancel_flow
      - sensitive_action
      - target_resolution
      - confirmation_gating
      - destructive_action
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L9798-L9810
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L9826-L9838
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L9948-L9959
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L2451-L2533
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L1433-L1439
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
      - runtime.messageHandler.bodyLLM.channelCopyCorridor
    forbidden_assumptions:
      - No cancelar sin target.
      - No cancelar por afirmación genérica.
      - No dejar que fallback ejecute cancelación.
      - No compartir confirmación con proposal de create sin arbitraje.
      - No tratar `lastPresentedReservations` como prueba de accionabilidad.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    label: Snapshot
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors.reservation
    kind: operational_corridor
    human_summary: >
      Corredor de resumen o estado de reserva. Responde consultas post-booking,
      listados o estado actual sin abrir accidentalmente create, modify o cancel.
    responsibilities:
      - post-booking semantics
      - reservation snapshot
      - canonical reply
      - reservation history
      - reference display
    risk_tags:
      - snapshot
      - verify
      - post_booking
      - canonical_reply
      - create_capture_risk
      - date_repair_contamination
    code_refs:
      - file: lib/agents/nodes/reservationSnapshot.ts
        range: L88
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L7814-L8063
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L1465-L1502
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L5314-L5813
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L9314-L9367
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    forbidden_assumptions:
      - No abrir create flow cuando el huésped consulta estado.
      - No aplicar date repair de create sobre snapshot.
      - No convertir pregunta post-booking en nueva reserva.
      - No usar contexto visible u ordinal como autoridad de operabilidad.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    label: Availability inquiry
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors
    kind: operational_corridor
    human_summary: >
      Corredor de consultas de disponibilidad o precio que no necesariamente deben
      convertirse en create flow.
    responsibilities:
      - availability intent
      - date range extraction
      - room type extraction
      - availability quote
      - controlled transition to create
    risk_tags:
      - availability
      - create_capture_risk
      - quote_gating
      - temporal_repair
      - date_range_extraction
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L6314-L6813
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L4564-L4813
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L9064-L9313
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.turnDecision
    forbidden_assumptions:
      - No convertir toda consulta de disponibilidad en draft de reserva.
      - No cotizar con fechas inválidas.
      - No asumir intención de compra si el huésped solo pregunta precio.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
    label: FAQ / Policies / Amenities
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors
    kind: operational_corridor
    human_summary: >
      Corredor de consultas laterales informativas sobre servicios, políticas,
      amenities o información general del hotel.
    responsibilities:
      - lateral question detection
      - reservation focus preservation
      - retrieval-based answer
      - policy answer
      - amenities answer
      - return to active flow
    risk_tags:
      - lateral_question
      - focus_preservation
      - retrieval
      - reservation_context_contamination
      - domain_lock
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L9883-L10104
        confidence: needs_refresh
      - file: lib/agents/knowledgeBaseAgent.ts
        range: L28-L153
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    forbidden_assumptions:
      - No destruir un draft de reserva por responder una consulta lateral.
      - No capturar una pregunta lateral como slot.
      - No tratar toda FAQ como fallback.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.billingSupport
    label: Billing / Support
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors
    kind: operational_corridor
    human_summary: >
      Corredor de consultas administrativas, pagos, facturación o soporte.
    responsibilities:
      - billing intent
      - payment policy
      - reservation-related billing
      - support handoff
      - supervised escalation
    risk_tags:
      - billing
      - support
      - billing_reservation_overlap
      - support_handoff
      - payment_policy
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L8064-L8563
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    forbidden_assumptions:
      - No confundir pregunta de pago general con confirmación de propuesta.
      - No resolver pagos de reserva sin contexto suficiente.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    label: Graph / Classifier / Policy
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors
    kind: semantic_layer
    human_summary: >
      Corredor semántico/probabilístico o de policy. Ayuda cuando las señales
      deterministas no alcanzan, pero no debe pisar contratos críticos.
    responsibilities:
      - structured analyze
      - classifier intent
      - graph path
      - policy gate
      - semantic fallback
      - agreement / disagreement
    risk_tags:
      - semantic_override
      - policy_gate
      - classifier_misroute
      - deterministic_contract_violation
      - fallback_precedence
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L9883-L10205
        confidence: needs_refresh
      - file: lib/agents/classify/policy.ts
        range: L103-L725
        confidence: needs_refresh
      - file: lib/classifier/index.ts
        range: L51-L145
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    forbidden_assumptions:
      - No pisar guards deterministas críticos.
      - No confirmar acciones sensibles por inferencia semántica sola.
      - No usar classifier como autoridad final sin arbitraje.

  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
    label: Fallback local
    level: 4
    parent: runtime.messageHandler.bodyLLM.operationalCorridors
    kind: fallback_layer
    human_summary: >
      Corredor de respuesta segura cuando ninguna ruta principal domina.
    responsibilities:
      - safe fallback
      - local fallback reply
      - domain lock fallback
      - reservation fallback
      - retrieval fallback
      - handoff fallback
    risk_tags:
      - fallback
      - last_resort
      - safety
      - state_preservation
      - no_sensitive_action
      - domain_leak
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L8314-L8563
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L2718-L2906
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.turnDecision
      - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    forbidden_assumptions:
      - Fallback no debe inventar acciones.
      - Fallback no debe confirmar reservas.
      - Fallback no debe cancelar reservas.
      - Fallback no debe romper estado activo.

  - box_id: runtime.messageHandler.bodyLLM.channelCopyCorridor
    label: Copy por canal
    level: 4
    parent: runtime.messageHandler.bodyLLM
    kind: cross_cutting_corridor
    human_summary: >
      Corredor transversal de composición de copy específico por canal,
      especialmente email y WhatsApp. Cruza dominios y puede afectar UX.
    responsibilities:
      - email copy
      - WhatsApp copy
      - respuesta adaptada por canal
      - tono y estructura de salida
      - evitar regresiones UX
    risk_tags:
      - channel_copy
      - email
      - whatsapp
      - reply_composition
      - ux_regression
      - cross_cutting
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L6814-L7313
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        range: L5064-L5563
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
      - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
      - runtime.messageHandler.persistenceReply
    forbidden_assumptions:
      - No tratar copy como lógica de dominio.
      - No cambiar UX/copy de canal sin declararlo.
      - No ocultar cambios funcionales como cambios de copy.

  - box_id: runtime.messageHandler.persistenceReply
    label: Persistencia + reply
    level: 1
    parent: runtime.messageHandler
    kind: output_boundary
    human_summary: >
      Frontera conceptual donde se preserva estado y se prepara la respuesta observable.
      No necesariamente corresponde a una única función física.
    responsibilities:
      - persistir estado relevante
      - preparar respuesta observable
      - conservar continuidad conversacional
      - conectar resultado bodyLLM con salida
    risk_tags:
      - persistence
      - reply_composition
      - state_update
      - observable_response
      - state_preservation
      - canonical_dominance
      - stale_state
      - provider_result_projection
      - null_preservation
      - provider_contract
      - schema_compatibility
    code_refs:
      - file: lib/handlers/messageHandler.ts
        label: modify_preview_state_and_reply
        range: L1623-L1681
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: modify_execution_and_projection
        range: L2483-L2558
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: pers_01_post_graph_persistence
        range: L12554-L12590
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: pers_01_observable_persistence_reply
        range: L13329-L13477
        confidence: needs_refresh
      - file: lib/db/convState.ts
        label: pers_01_lastProposal_text_cas
        range: L550-L582
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: transactional_create_persistence_and_reply
        range: L10556-L10638
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: common_output_boundary
        range: L13017-L13203
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: common_message_persistence
        range: L13138-L13188
        confidence: needs_refresh
      - file: lib/handlers/messageHandler.ts
        label: channel_reply_emission
        range: L13189-L13202
        confidence: needs_refresh
    related_boxes:
      - runtime.messageHandler.bodyLLM
      - runtime.messageHandler.posLLM
      - runtime.messageHandler.bodyLLM.channelCopyCorridor
    forbidden_assumptions:
      - No asumir que respuesta correcta implica estado correcto.
      - No asumir que estado correcto implica respuesta observable correcta.

  - box_id: runtime.messageHandler.posLLM
    label: posLLM
    level: 1
    parent: runtime.messageHandler
    kind: runtime_stage
    human_summary: >
      Etapa posterior de cierre o verificación final antes de devolver respuesta.
    responsibilities:
      - verdict
      - supervisión
      - cierre final
      - salida hacia canal
    risk_tags:
      - final_output
      - supervision
      - verdict
    code_refs:
      - file: lib/handlers/messageHandler.ts
        range: L15472-L15513
        confidence: high
    related_boxes:
      - runtime.messageHandler.persistenceReply
      - runtime.messageHandler.bodyLLM
    forbidden_assumptions:
      - No usar posLLM para corregir decisiones de dominio mal tomadas.
      - No ocultar errores de ruta con un cierre posterior.
```

---

## Uso esperado en hitos técnicos

Un hito de runtime debería incluir, cuando aplique:

```yaml
runtime_boxes_impacted:
  - runtime.messageHandler.bodyLLM.turnDecision
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create

runtime_boxes_related:
  - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify

runtime_boxes_forbidden:
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot

risk_tags:
  - precedence
  - temporal_repair
  - slot_attribution
  - quote_gating

parity_tests_required:
  - observable reply
  - preserved state
  - no forbidden action
```

---

## Uso esperado en informe técnico

El agente técnico debería reportar:

```yaml
runtime_boxes_touched:
  - runtime.messageHandler.bodyLLM.turnDecision
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create

runtime_boxes_reviewed:
  - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry

runtime_boxes_not_touched:
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot

risk_tags_observed:
  - precedence
  - temporal_repair

tests_added:
  - test/unit/...
```

---

## Uso esperado por Guardian

Guardian debería verificar:

```text
1. Que el diff toca cajas declaradas.
2. Que no toca cajas prohibidas.
3. Que el hito no se expandió a refactor amplio.
4. Que los tests de paridad existen si el hito era transaccional o de precedencia.
5. Que los code_refs usados no estén marcados como needs_refresh.
```

---

## Reglas finales

```text
1. No pedir "corregir messageHandler.ts" de forma genérica.
2. Todo fix de runtime debe declarar cajas impactadas.
3. Todo fix sensible debe declarar cajas prohibidas.
4. Todo fix de fechas debe declarar riesgo temporal y tests de paridad.
5. Todo fix de confirmación debe declarar confirmation_gating.
6. Todo fix de cancelación debe declarar acción sensible.
7. Todo fix que toque bodyLLM debe considerar precedencia.
8. box_id es estable.
9. code_refs son recalculables.
10. Identificar cajas no significa extraer cajas.
```

---

## Estado

```yaml
phase: FASE_4
artifact: 00-box-index.md
status: ready_for_operating_protocol
next_artifact: 00-operating-protocol.md
```
