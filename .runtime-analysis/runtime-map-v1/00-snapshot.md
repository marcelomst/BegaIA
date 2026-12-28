// Path: .runtime-analysis/runtime-map-v1/00-snapshot.md

# Runtime Map V1 — Snapshot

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
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
  reviewed:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.posLLM
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - FIX04 285/285 offline, compatibilidad del productor legado, aislamiento de recuperación y cardinalidad del escritor de categoría.
      - Paridad positiva C1/E1 y abstención C2/E2, 34/34 predicados, seis facetas conservadas en T1 y reenganche en T2.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

Guardian recalculó cinco rangos superiores. El archivo creció 27 líneas. Las referencias internas permanecen en `needs_refresh`.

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
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
  reviewed:
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - FIX01 acreditó 150 pruebas runtime, incluidas paridad focal y ownership.
      - LAB-06 acreditó paridad manual Web T0–T2.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

Guardian recalculó cinco rangos de función. El planner creció 17 líneas. Las referencias internas siguen en `needs_refresh`.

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
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
  reviewed:
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Paridad Web ON/OFF de argumentos, respuestas y cardinalidad.
      - Regresiones de huellas, proyecciones y estados de presencia.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

Guardian acreditó los seis rangos físicos del scan focal. Las demás referencias internas quedan en `needs_refresh`.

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
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.bodyLLM.turnDecision
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Aislamiento, repetición concurrente, fallo de importación, evidencia JSON y cardinalidad del escritor.
      - Paridad Web T0–T2 de control y experimento FIX02.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

El scan acredita cinco rangos de función. Las referencias internas quedan en `needs_refresh`.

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
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.posLLM
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Variación causal integrada, cuatro oráculos diferenciales y matriz de cardinalidad e incertidumbre del escritor.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

El refresh acredita los rangos de función. Las referencias internas del slice quedan en `needs_refresh` hasta contar con rangos auditados.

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
focal_refs:
  turn_open_and_queue: "lib/handlers/messageHandler.ts L15571-L15619, L15620-L15996 y L15997"
  turn_close_and_context: "lib/experimental/sinRda/capture.ts L241-L256 y L286-L328"
  generic_writer: "lib/db/convState.ts L1406-L1663, instrumentación L1610-L1661"
  delegation: "lib/agents/stateUpdaterAgent.ts L5-L7"
  focal_labels: "lib/handlers/messageHandler.ts L2372, L2620 y L2647"
  receipt_classifier_and_hooks: "lib/experimental/sinRda/capture.ts L79-L92 y L344-L379"
  cli_adapter: "scripts/semantic-normalization-spike/sin-rda/process.ts L19-L38, L61-L75 y L115-L193"
  graph_timeout_exception: "lib/handlers/messageHandler.ts L4605-L4615"
  graph_active_invoke_exception: "lib/handlers/messageHandler.ts L13784-L13796"
  graph_child_scope: "lib/experimental/sinRda/capture.ts L331-L342"
  protected_graph_helper: "lib/handlers/messageHandler.ts L7019-L7123"
  protected_specialized_pair: "lib/handlers/messageHandler.ts L8504-L8520 y lib/db/convState.ts L1029"
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
  reviewed:
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.channelCopyCorridor
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Atribución concurrente y anidada, retornos invertidos y cierre ante excepción.
      - Revocación Graph por retorno, rechazo y timeout, con fallback concurrente y paridad funcional.
      - Recibos contradictorios, incompletos, faltantes o duplicados y retorno funcional intacto.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

Los rangos internos fuera del refresh focal conservan el estado `needs_refresh`.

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
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
    - runtime.messageHandler.bodyLLM.channelCopyCorridor
    - runtime.messageHandler.posLLM
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Modify y snapshots contienen exclusivamente sondas heredadas de LAB-C05 autorizadas en A y excluidas de B.
      - Pasaron los contrastes focales de paridad, aislamiento de destinos y fallback de historial.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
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

## Estado del análisis histórico

```yaml
map_id: runtime-map-v1
repo: /home/marcelo/begasist
base_file: lib/handlers/messageHandler.ts
commit_base: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
repository_baseline_head: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
source_code_commit: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
messageHandler_lines: 15554
knowledgeBaseAgent_lines: 158
working_tree_status: expected_untracked_residual_present
analysis_scope: focal_refresh_fix_conversational_context_kb_fastpath_01_at_28e23cc4bf8235b940df44bbac72d3ac56e48e10
```

---

## Working tree al momento del snapshot

```text
El refresh focal de `FIX-CONVERSATIONAL-CONTEXT-KB-FASTPATH-01` parte de
`HEAD = origin/main = 28e23cc4bf8235b940df44bbac72d3ac56e48e10`, con indice
limpio y el residual ajeno esperado `?? scripts/semantic-normalization-spike/`.
```

---

## Refresh focal histórico — KB fastpath

```yaml
hito_id: FIX-CONVERSATIONAL-CONTEXT-KB-FASTPATH-01
technical_commit: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
technical_push: confirmed
messageHandler_lines: 15554
knowledgeBaseAgent_lines: 158
functions:
  preLLM: L6062-L6274
  bodyLLM: L7548-L14621
  posLLM: L15116-L15157
  handleIncomingMessage: L15161-L15554
focal_refs:
  explicit_recall_history: L6324-L6356
  kb_fastpath_propagation: L13305-L13314
  knowledge_agent_contract: L28-L35
  knowledge_agent_messages: L129-L133
conceptual_change: false
global_freshness_claim_allowed: false
```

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
```

Los rangos top-level y las referencias focales de recall y KB fastpath quedan
refrescados con la evidencia entregada por Guardian. El scanner subestima
`handleIncomingMessage` por su firma multilinea; el final verificado es EOF
L15554. Los rangos internos no entregados permanecen `needs_refresh`.

---

## Snapshot anterior preservado

```yaml
commit_base: 3234f6456ccb93b93214eeb3742fc254455bce90
messageHandler_lines: 14592
analysis_scope: focal_refresh_fix_demo_m6_discard_object_scope_01_at_3234f6456ccb93b93214eeb3742fc254455bce90
provenance: historical_focal_snapshot_preserved
snapshot_ancestor_verified: true
functions:
  preLLM: L5618-L5830
  bodyLLM: L6845-L13723
  posLLM: L14218-L14259
  handleIncomingMessage: L14263-L14592
```

---

## Validación técnica histórica informada

```text
related tests: PASS
TypeScript: PASS
core suite: 1214/1214 PASS
git diff check: PASS
postcommit scope: PASS
remote ref verification: PASS
```

---

## Runtime boxes audit histórico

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
```

---

## Refresh focal anterior preservado

```yaml
runtime_map_refresh:
  required: true
  scanned_file: lib/handlers/messageHandler.ts
  current_scan:
    repository_baseline_head: 0a413160c4e44a2632f0b4ff054ebc113048fef9
    source_code_commit: 0da07bc606a962a0ce39c9e924e158435a520e83
    source_blob_matches_repository_baseline: true
    messageHandler_lines: 13844
    function_map_reported_lines: 13845
    functions:
      preLLM: L5021-L5233
      bodyLLM: L6248-L12975
      posLLM: L13470-L13511
    generated_scan_note: function-size-map counts the trailing newline as an extra split entry
    generated_scan_limitations: handleIncomingMessage is undercounted because its multiline signature closes a type literal before the function body
    generated_scan_raw_whitespace: canonical output contains Markdown hard-break spaces and a final blank line
    top_level_code_refs_status: focal_fresh
runtime_map:
  applies: true
  conceptual_change: false
  evidence_refresh: true
  code_refs_status: focal_fresh_global_unasserted
  refresh_required: true
  global_freshness_claim_allowed: false
```

Los envelopes conceptuales históricos pueden ser más amplios que estas funciones
y no se reinterpretan como fronteras físicas exactas.

## Evidencia focal anterior preservada

```yaml
hito_id: REF-RUNTIME-MAP-MODIFY-PREVIEW-01
repository_baseline_head: 0a413160c4e44a2632f0b4ff054ebc113048fef9
source_code_commit: 0da07bc606a962a0ce39c9e924e158435a520e83
source_blob_matches_repository_baseline: true
focal_refresh_complete: true
runtime_map_refresh_required: true
refresh_required: true
global_freshness_claim_allowed: false
scope_real:
  - refresh modify preview composition and proposal persistence references
  - preserve both early and late modify confirmation arbitration references
  - refresh modify execution and focal persistence/reply references
top_level_code_refs:
  preLLM: L5021-L5233
  bodyLLM: L6248-L12975
  posLLM: L13470-L13511
  handleIncomingMessage: L13515-L13844
internal_code_refs:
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
scan_reproducibility:
  raw_generation:
    function_size_map_sha256: 387d0c5cf6d9bf26fe6ae1a248c69429775ae89b40be82c6824ecffb2477428f
    bodyLLM_internal_scan_sha256: 9bf36b55738707fca753d77a00e4e16a411169f20901c2ae09232c694469bf57
    byte_compare_second_generation: true
  normalization:
    applied_after_raw_generation: true
    trim_trailing_horizontal_whitespace: true
    exactly_one_final_lf: true
    semantic_content_changed: false
  normalized_artifacts:
    function_size_map_sha256: 3905d281269304c5f4f9c9b8078a4e3b14a6b83f88fc55584ae10925345a7a97
    bodyLLM_internal_scan_sha256: 37bb917926791b86dae743f76fd129cb4daf1086444ea601bd75ac977de6e3a0
  raw_to_normalized_pipeline:
    deterministic: true
    function_size_map_byte_compare: true
    bodyLLM_internal_scan_byte_compare: true
  git_diff_check_exit: 0
  git_diff_check_scope: accumulated_hito_diff
remaining_stale_references:
  - non-focal code refs were not recalculated
  - non-focal persistenceReply ranges remain needs_refresh
  - availabilityInquiry refs marked needs_refresh remain unchanged
  - fallbackLocal ref marked needs_refresh remains unchanged
```

### Contrato materializado

```text
- La cancelacion explicita domina sobre el preview de modificacion pendiente.
- Las confirmaciones de modificar y cancelar permanecen mutuamente excluyentes.
- El target por `reservationId` y los slots originales provienen de Canonical State.
```

---

## Advertencia de uso

Este snapshot registra exclusivamente el refresh focal de `REF-RUNTIME-MAP-MODIFY-PREVIEW-01`; no declara
frescura global del Runtime Map.

```text
box_id = estable
code_refs = recalculables
```

---

## Refresh histórico

Refresh aplicado:

```text
1. Baseline focal confirmada en `0da07bc606a962a0ce39c9e924e158435a520e83`
2. Scans base regenerados contra el código vigente
3. Rangos focales de modify preview, persistencia, confirmación temprana y
   tardía, y ejecución reconciliados con el archivo real
4. `box_id`, responsabilidades, relaciones y taxonomía preservados
5. Referencias no focales preservadas sin afirmar frescura global
```

---

## Cierre diferido archivado

El hito `FIX-RUNTIME-RESERVATION-SNAPSHOT-COMPLETENESS-AFTER-MODIFY-01`
corresponde al commit `3bb821a3240fcf92aebae3424ebde4ba92699780`, antecesor de
la baseline focal actual `0da07bc606a962a0ce39c9e924e158435a520e83`. Se conserva el
snapshot vigente y se registra la evidencia histórica del hito diferido.

```yaml
technical_commit: 3bb821a3240fcf92aebae3424ebde4ba92699780
messageHandler_lines: 12932
functions:
  preLLM: L4675-L5545
  bodyLLM: L5546-L12562
  posLLM: L12563-L12607
  handleIncomingMessage: L12608-L12932
modified_boxes:
  - runtime.messageHandler.bodyLLM
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
  - runtime.messageHandler.canonicalReservationReadPath
  - runtime.graph.reservationSnapshot
verdict: valid
```
