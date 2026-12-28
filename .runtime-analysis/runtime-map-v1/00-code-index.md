// Path: .runtime-analysis/runtime-map-v1/00-code-index.md

# Runtime Map V1 — Code Index

## Propósito

Este archivo asocia el Runtime Map V1 con evidencia de código real.

No define todavía `box_id` definitivos.  
No reemplaza el `00-box-index.md`.  
No autoriza refactor.  
No modifica arquitectura.

Su objetivo es servir como puente entre:

```text
mapas human-friendly
  ↓
rangos reales de código
  ↓
box-index machine-friendly
  ↓
hitos técnicos con alcance controlado
```

---

## Regla principal

```text
box_id = estable
code_refs = recalculables
```

Este archivo registra `code_refs` actuales para el working tree analizado.

Si `messageHandler.ts` cambia, este archivo debe refrescarse antes de usar sus rangos como evidencia para un hito técnico.

Para el refresh focal vigente:

```yaml
code_refs_status: top_level_fresh_internal_needs_refresh
runtime_map_refresh_required: true
conceptual_change: false
evidence_refresh: true
global_freshness_claim_allowed: false
runtime_map:
  applies: true
  conceptual_change: false
  evidence_refresh: true
  code_refs_status: top_level_fresh_internal_needs_refresh
  refresh_required: true
```

Por eso:

- el commit fuente y los rangos de funciones se registran con el scan de Guardian
- los rangos top-level quedan frescos; rangos internos no entregados permanecen `needs_refresh`
- se preservan los `box_id` y el mapa conceptual
- no se afirma frescura para referencias no focales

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

Los cinco rangos corresponden al escaneo de Guardian. El incremento de 27 líneas del archivo no permite deducir desplazamientos internos uniformes. [Auditoría de cajas](00-snapshot.md#refresh-focal-vigente--pipeline-graph-create-lateral-closure-01).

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

El planner termina en L16175. Los otros cuatro rangos acreditados conservan sus límites. Guardian dejó pendientes las referencias internas. [Auditoría de cajas](00-snapshot.md#refresh-focal-vigente--exp-sin-rda-turn-lifecycle-01).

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

Los seis rangos del scan se aplican al commit indicado. Las demás referencias internas quedan en `needs_refresh`. [Scan y auditoría de cajas](00-snapshot.md#refresh-focal-vigente--lab-sin-rda-05-prep).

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

La entrada `handleIncomingMessage` y `handleIncomingMessageWithPlanner` tienen rangos propios. Las referencias internas quedan en `needs_refresh`. [Scan y auditoría de cajas](00-snapshot.md#refresh-focal-vigente--lab-sin-rda-04-prep).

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

La entrada `handleIncomingMessage` y la implementación `handleIncomingMessageWithPlanner` tienen rangos propios. Las referencias internas del slice quedan en `needs_refresh`. [Scan y auditoría de cajas](00-snapshot.md#refresh-focal-vigente--pipeline-graph-create-lateral-01).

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
```

F3 añade 24 líneas netas en `bodyLLM`. Guardian acreditó los cuatro rangos de función y el rango focal del guard de checkout contextual. Las demás referencias internas requieren recálculo antes de usarse sobre este commit.

## Snapshot base histórico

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
baseline_status: fix_conversational_context_kb_fastpath_01_focal_evidence_refreshed
global_freshness_claim_allowed: false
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

Nota:

```text
Los tests historicos en verde no implican ausencia de bugs funcionales. El
refresh documental actual registra el runtime y los tests del commit tecnico
sin modificarlos durante esta fase.
```

---

## Evidencia focal histórica: conversational context KB fastpath

```yaml
hito_id: FIX-CONVERSATIONAL-CONTEXT-KB-FASTPATH-01
technical_commit: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
technical_push: confirmed
messageHandler_lines: 15554
knowledgeBaseAgent_lines: 158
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
conceptual_change: false
internal_code_refs_status: needs_refresh
global_freshness_claim_allowed: false
```

Guardian entrego exclusivamente los rangos top-level y focales anteriores. El
final real de `handleIncomingMessage` es EOF L15554 pese a la subestimacion del
scanner causada por la firma multilinea. Las demas
referencias internas se conservan como evidencia historica y no se desplazan
por inferencia; no se redefinen cajas ni diagramas.

## Evidencia focal histórica preservada: precedencia modify/cancel

```yaml
hito_id: FIX-MODIFY-CANCEL-PRECEDENCE-01
technical_commit: 0da07bc606a962a0ce39c9e924e158435a520e83
scope_real:
  - arbitrate a later cancellation over a pending modify preview
  - preserve exclusive confirmations, canonical target and original slots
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
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
top_level_code_refs:
  preLLM: L5021-L5233
  bodyLLM: L6248-L12975
  posLLM: L13470-L13511
  handleIncomingMessage: L13515-L13844
evidence_source: guardian_scan
internal_code_refs_status: not_recalculated_by_guardian
global_freshness_claim_allowed: false
```

## Evidencia focal histórica: modify preview

```yaml
hito_id: REF-RUNTIME-MAP-MODIFY-PREVIEW-01
repository_baseline_head: 0a413160c4e44a2632f0b4ff054ebc113048fef9
source_code_commit: 0da07bc606a962a0ce39c9e924e158435a520e83
repository_baseline_blob: 64dced354cb0fc46b04f43c9104b2ef2c6d5b473
source_code_blob: 64dced354cb0fc46b04f43c9104b2ef2c6d5b473
source_blob_matches_repository_baseline: true
focal_refresh_complete: true
code_refs_status: focal_fresh_global_unasserted
runtime_map_refresh_required: true
refresh_required: true
global_freshness_claim_allowed: false
runtime_boxes_evidence_refreshed:
  - runtime.messageHandler.bodyLLM.turnDecision
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
  - runtime.messageHandler.persistenceReply
turn_decision_code_refs:
  - { file: lib/handlers/messageHandler.ts, label: early_modify_confirmation_arbitration, range: L8009-L8272 }
  - { file: lib/handlers/messageHandler.ts, label: late_modify_confirmation_arbitration, range: L10890-L10991 }
modify_code_refs:
  preview_composition:
    - { file: lib/handlers/messageHandler.ts, label: buildModifyPreviewPatch, range: L1294-L1308 }
    - { file: lib/handlers/messageHandler.ts, label: applyModifyPreviewPatch, range: L1310-L1323 }
    - { file: lib/handlers/messageHandler.ts, label: buildModifyPreviewReply, range: L1347-L1420 }
  proposal_persistence:
    - { file: lib/handlers/messageHandler.ts, label: persistModifyPreviewContext, range: L1533-L1581 }
  ingress:
    - { file: lib/handlers/messageHandler.ts, label: modify_ingress_state, range: L12002-L12187 }
  confirmation_arbitration:
    - { file: lib/handlers/messageHandler.ts, label: early_confirmation_path, range: L8009-L8272 }
    - { file: lib/handlers/messageHandler.ts, label: late_confirmation_path, range: L10890-L10991 }
  execution:
    - { file: lib/handlers/messageHandler.ts, label: persistModifyExecutionContext, range: L2310-L2326 }
    - { file: lib/handlers/messageHandler.ts, label: executeModifyReservationWithSnapshot, range: L2383-L2450 }
    - { file: lib/handlers/messageHandler.ts, label: provider_call, range: L2391-L2399 }
    - { file: lib/handlers/messageHandler.ts, label: provider_result_projection, range: L2409-L2449 }
  canonical_state:
    - { file: lib/handlers/messageHandler.ts, label: buildReservationCanonicalState, range: L2605-L2657 }
persistence_reply_code_refs:
  distributed_box: true
  refs:
    - { file: lib/handlers/messageHandler.ts, label: modify_preview_state_and_reply, range: L1533-L1581 }
    - { file: lib/handlers/messageHandler.ts, label: modify_execution_context, range: L2310-L2326 }
    - { file: lib/handlers/messageHandler.ts, label: post_modify_provider_projection_and_reply, range: L2429-L2449 }
    - { file: lib/db/convState.ts, label: pers_01_lastProposal_text_cas, range: L550-L582 }
evidence_source:
  - regenerated_function_size_map
  - regenerated_bodyLLM_internal_scan
  - direct_line_verification
generated_scan_limitations:
  - function-size-map reports 13845 split entries for a 13844-line file with trailing newline
  - handleIncomingMessage is undercounted because its signature contains a multiline type literal
  - canonical output contains Markdown hard-break spaces and a final blank line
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
internal_code_refs_status: focal_fresh_global_unasserted
remaining_stale_references:
  - non-focal code refs in this index were not recalculated
  - historical code refs and bucket tables remain historical
  - non-focal persistenceReply ranges remain needs_refresh in box-index
  - availabilityInquiry and fallbackLocal refs marked needs_refresh in box-index remain unchanged
```

## Snapshot focal anterior preservado

```yaml
hito_id: FIX-RESERVATION-PROPOSAL-FRESH-STATE-CAS-01
technical_commit: cbf72a9f7cbc701faaea424ad474a08a49b8e7d1
messageHandler_lines: 13628
provenance: historical_focal_snapshot_preserved
top_level_code_refs:
  preLLM: L4966-L5178
  bodyLLM: L6193-L12759
  posLLM: L13254-L13295
  handleIncomingMessage: L13299-L13628
```

## Evidencia focal histórica del refresh anterior

Los rangos internos siguientes quedan anclados al commit
`59c7f39c95eb2ccea2b1ab74b9490449148642b8`; no se presentan como rangos
recalculados por el Guardian scan actual.

```yaml
hito_id: PILOT-READINESS-RUNTIME-MAP-EVIDENCE-REFRESH-01
runtime_boxes_evidence_refreshed:
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
  - runtime.messageHandler.persistenceReply
top_level_code_refs:
  preLLM: L4860-L5072
  bodyLLM: L5731-L12340
  posLLM: L12835-L12876
  handleIncomingMessage: L12880-L13204
internal_code_refs_status: historical_at_commit
risk_tags:
  - state_preservation
  - persistence
  - reservation_update_execution
  - canonical_dominance
  - stale_state
  - quote_gating
  - confirmation_gating
  - create_vs_modify_contamination
  - slot_attribution
  - provider_result_projection
  - null_preservation
  - provider_contract
  - schema_compatibility
create_code_refs:
  capture_normalization:
    - { file: lib/handlers/messageHandler.ts, label: compact_path, range: L1038-L1059 }
    - { file: lib/handlers/messageHandler.ts, label: preLLM_path, range: L4917-L4939 }
    - { file: lib/handlers/messageHandler.ts, label: toStrictSlots, range: L3271-L3280 }
    - { file: lib/handlers/messageHandler.ts, label: mergeReservationSlots, range: L3282-L3295 }
    - { file: lib/handlers/messageHandler.ts, label: create_ingress_gating, range: L11646-L11719 }
  confirmation:
    - { file: lib/handlers/messageHandler.ts, label: context_detection, range: L9878-L9901 }
    - { file: lib/handlers/messageHandler.ts, label: explicit_CONFIRMAR_guard, range: L10214-L10231 }
    - { file: lib/handlers/messageHandler.ts, label: create_confirmation_execution, range: L10519-L10555 }
  provider_call:
    - { file: lib/handlers/messageHandler.ts, label: confirmAndCreate_call, range: L10554-L10555 }
    - { file: lib/agents/reservations.ts, label: confirmAndCreate, range: L518-L543 }
    - { file: lib/tools/mcp.ts, label: createReservationTool, range: L266-L275 }
  post_create_projection:
    - { file: lib/handlers/messageHandler.ts, label: createdReservation, range: L10559-L10569 }
    - { file: lib/handlers/messageHandler.ts, label: reservationHistory_merge, range: L10570-L10581 }
    - { file: lib/handlers/messageHandler.ts, label: canonical_merge_for_reply, range: L10582-L10586 }
    - { file: lib/handlers/messageHandler.ts, label: reservationSlots_persistence, range: L10587-L10595 }
    - { file: lib/handlers/messageHandler.ts, label: lastReservation_persistence, range: L10598 }
    - { file: lib/handlers/messageHandler.ts, label: canonical_reply_projection, range: L10608-L10617 }
    - { file: lib/handlers/messageHandler.ts, label: observable_reply, range: L10619-L10638 }
modify_code_refs:
  pending_patch:
    - { file: lib/handlers/messageHandler.ts, label: buildModifyPreviewPatch, range: L1281-L1295 }
    - { file: lib/handlers/messageHandler.ts, label: applyModifyPreviewPatch, range: L1297-L1310 }
  preview:
    - { file: lib/handlers/messageHandler.ts, label: buildModifyPreviewReply, range: L1334-L1407 }
    - { file: lib/handlers/messageHandler.ts, label: persistModifyPreviewContext, range: L1482-L1525 }
    - { file: lib/handlers/messageHandler.ts, label: modify_ingress_state, range: L11390-L11567 }
  confirmation:
    - { file: lib/handlers/messageHandler.ts, label: preview_confirmation_gate, range: L10282-L10365 }
    - { file: lib/handlers/messageHandler.ts, label: execution_call, range: L10365-L10367 }
  execution_provider:
    - { file: lib/handlers/messageHandler.ts, label: persistModifyExecutionContext, range: L2254-L2270 }
    - { file: lib/handlers/messageHandler.ts, label: executeModifyReservationWithSnapshot, range: L2272-L2318 }
    - { file: lib/handlers/messageHandler.ts, label: provider_call, range: L2277-L2285 }
    - { file: lib/handlers/messageHandler.ts, label: provider_result_reception, range: L2295-L2296 }
    - { file: lib/handlers/messageHandler.ts, label: post_update_persistence, range: L2297-L2316 }
  provider_chain:
    - { file: lib/agents/reservations.ts, range: L550-L578 }
    - { file: lib/tools/mcp.ts, range: L277-L295 }
    - { file: lib/mcp/channelManagerAdapter.ts, range: L164-L185 }
persistence_reply_code_refs:
  distributed_box: true
  refs:
    - { file: lib/handlers/messageHandler.ts, label: transactional_create_persistence_and_reply, range: L10556-L10638 }
    - { file: lib/handlers/messageHandler.ts, label: transactional_modify_persistence, range: L2297-L2317 }
    - { file: lib/handlers/messageHandler.ts, label: common_output_boundary, range: L13017-L13203 }
    - { file: lib/handlers/messageHandler.ts, label: common_message_persistence, range: L13138-L13188 }
    - { file: lib/handlers/messageHandler.ts, label: channel_reply_emission, range: L13189-L13202 }
canonical_merge_evidence:
  buildReservationCanonicalState: L2464-L2514
  mergeSameReservation: L2472-L2480
  null_semantics_point:
    range: L2479
    expression: "numGuests: preferred.numGuests ?? base.numGuests"
  canonical_record_selection: L2482-L2503
  current_non_authoritative_projection:
    range: L2313
    expression: "numGuests: snapshot.numGuests"
external_dependencies:
  provider_mcp:
    taxonomy: outside_runtime_boxes
    role: physical_boundary_for_future_technical_hito
  astra:
    field: demo_cm_reservations.num_guests
    type: int
    nullable: true
    existence_status: external_dependency_not_asserted
```

---

## Evidencia de cierre diferido

`FIX-RUNTIME-RESERVATION-SNAPSHOT-COMPLETENESS-AFTER-MODIFY-01` queda cerrado
contra el commit `3bb821a3240fcf92aebae3424ebde4ba92699780`. Sus code refs se
conservan como evidencia histórica porque la baseline actual `0da07bc606a962a0ce39c9e924e158435a520e83`
es posterior.

```yaml
historical_code_refs:
  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    file: lib/handlers/messageHandler.ts
    refs:
      - L7307
      - L10037
  - box_id: runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    file: lib/handlers/messageHandler.ts
    refs:
      - L7671
      - L10526
  - box_id: runtime.messageHandler.canonicalReservationReadPath
    file: lib/handlers/messageHandler.ts
    refs:
      - L2402
      - L2527
  - box_id: runtime.graph.reservationSnapshot
    file: lib/agents/nodes/reservationSnapshot.ts
    refs:
      - L43-L68
      - L198
```

---

## Fuentes de evidencia usadas

```text
.runtime-analysis/function-size-map.mjs
.runtime-analysis/messageHandler_function_size_map.md
.runtime-analysis/analyze-bodyLLM.mjs
.runtime-analysis/bodyLLM_internal_scan.md
.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md
```

---

## 1. Archivo principal

```yaml
file: lib/handlers/messageHandler.ts
total_lines: 13947
role: runtime_conversacional_principal
confidence: high
```

Lectura:

```text
`messageHandler.ts` sigue siendo el runtime principal. Los cuatro rangos
top-level listados para `FIX-MODIFY-CANCEL-OBJECT-NORMALIZATION-01` son
evidencia focal; no constituyen una declaracion de frescura global.
```

---

## 2. Funciones clave detectadas

Las cuatro filas top-level (`preLLM`, `bodyLLM`, `posLLM` y
`handleIncomingMessage`) fueron recalculadas para
`FIX-MODIFY-CANCEL-OBJECT-NORMALIZATION-01`. Las demas filas se
conservan como evidencia del snapshot focal anterior y no declaran frescura
global.

| Función                              |       Rango | Líneas | Confianza | Lectura                                    |
| ------------------------------------ | ----------: | -----: | --------- | ------------------------------------------ |
| `buildReservationCanonicalState`     | L2556-L2608 |     53 | high      | Proyección canónica de estado de reserva   |
| `resolveReservationReference`        | L3237-L3345 |    109 | high      | Resolución de referencia a reserva         |
| `detectDominantTurnDomain`           | L3578-L3637 |     60 | high      | Detección de dominio dominante             |
| `getReservationDomainLockSignal`     | L3910-L3945 |     36 | high      | Señal de domain lock para reservas         |
| `shouldUseReservationLocalFallback`  | L4082-L4133 |     52 | high      | Decisión de fallback local de reservas     |
| `buildReservationLocalFallbackReply` | L4135-L4270 |    136 | high      | Construcción de fallback local de reservas |
| `assessReservationDateCoherence`     | L4272-L4285 |     14 | high      | Evaluación de coherencia temporal          |
| `tryStructuredAnalyze`               | L4764-L4891 |    128 | high      | Análisis estructurado semántico            |
| `preLLM`                             | L5074-L5286 |    213 | high      | Preparación de contexto y estado           |
| `bodyLLM`                            | L6301-L13078 |   6778 | high      | Sub-runtime dominante                      |
| `posLLM`                             | L13573-L13614 |     42 | high      | Verificación / verdict / cierre            |
| `handleIncomingMessage`              | L13618-L13947 |    330 | high      | Entrypoint público del runtime             |

---

## 3. Etapas principales del runtime

### handleIncomingMessage

```yaml
name: handleIncomingMessage
range: L13618-L13947
lines: 330
confidence: high
role: public_entrypoint
```

Lectura:

```text
Puerta pública hacia el runtime conversacional.
Aunque es pequeño, es importante como frontera de entrada.
```

---

### preLLM

```yaml
name: preLLM
range: L5074-L5286
lines: 213
confidence: high
role: context_preparation
```

Responsabilidad conceptual:

```text
preparar contexto
recuperar estado conversacional
preparar historial
construir señales previas
entregar input enriquecido a bodyLLM
```

---

### bodyLLM

```yaml
name: bodyLLM
range: L6301-L13078
lines: 6778
confidence: high
role: dominant_sub_runtime
```

Responsabilidad conceptual:

```text
decidir la ruta operacional dominante
coordinar corredores internos
leer y escribir estado conversacional
aplicar compuertas
generar respuesta candidata
activar fallback o graph/classifier/policy cuando corresponde
```

Observación:

```text
bodyLLM no debe entenderse como "una llamada al LLM".
En el estado actual funciona como sub-runtime operacional.
```

---

### posLLM

```yaml
name: posLLM
range: L13573-L13614
lines: 42
confidence: high
role: post_runtime_verification
```

Responsabilidad conceptual:

```text
verdict
supervisión
cierre final
salida hacia canal
```

---

## 4. Helpers relevantes previos a bodyLLM

Estos helpers no están dentro del rango físico de `bodyLLM`, pero influyen en su decisión operacional.

### buildReservationCanonicalState

```yaml
name: buildReservationCanonicalState
range: L2605-L2657
confidence: high
related_boxes:
  - reservation.snapshot
  - reservation.modify
  - reservation.create
```

Lectura:

```text
Construye una visión canónica del estado de reserva.
Puede ser relevante para snapshot, confirmación, modificación y respuestas post-booking.
```

---

### resolveReservationReference

```yaml
name: resolveReservationReference
range: L2624-L2963
confidence: high
related_boxes:
  - reservation.modify
  - reservation.cancel
  - reservation.snapshot
```

Lectura:

```text
Resuelve a qué reserva se refiere el huésped.
Crítico para evitar modificar o cancelar la reserva equivocada.
```

---

### detectDominantTurnDomain

```yaml
name: detectDominantTurnDomain
range: L2964-L3247
confidence: high
related_boxes:
  - bodyLLM.turnDecision
```

Lectura:

```text
Aporta señales para decidir qué dominio domina el turno.
No debe confundirse con ejecución del dominio.
```

---

### getReservationDomainLockSignal

```yaml
name: getReservationDomainLockSignal
range: L3248-L3419
confidence: high
related_boxes:
  - bodyLLM.turnDecision
  - reservation.create
  - reservation.modify
  - faqPoliciesAmenities
```

Lectura:

```text
Ayuda a conservar o bloquear foco de reserva según el estado conversacional.
```

---

### shouldUseReservationLocalFallback

```yaml
name: shouldUseReservationLocalFallback
range: L3420-L3472
confidence: high
related_boxes:
  - fallbackLocal
  - bodyLLM.turnDecision
```

Lectura:

```text
Decide si puede usarse fallback local de reservas.
Debe ser tratado como compuerta sensible.
```

---

### buildReservationLocalFallbackReply

```yaml
name: buildReservationLocalFallbackReply
range: L3473-L3609
confidence: high
related_boxes:
  - fallbackLocal
  - reservation.create
  - reservation.snapshot
```

Lectura:

```text
Construye respuestas de fallback local.
Riesgo: puede generar una respuesta plausible desde la ruta equivocada.
```

---

### assessReservationDateCoherence

```yaml
name: assessReservationDateCoherence
range: L3610-L4089
confidence: high
related_boxes:
  - temporalRepair
  - reservation.create
  - reservation.modify
  - availabilityInquiry
```

Lectura:

```text
Evalúa coherencia temporal.
Es pequeño pero conceptualmente importante para bugs de fechas.
```

---

### tryStructuredAnalyze

```yaml
name: tryStructuredAnalyze
range: L4764-L4891
confidence: high
related_boxes:
  - bodyLLM.turnDecision
  - graphClassifierPolicy
  - reservation.create
  - availabilityInquiry
```

Lectura:

```text
Aporta lectura estructurada del mensaje.
Debe ser arbitrado por estado, foco y precedencia.
```

---

## 5. Buckets internos de bodyLLM

Rango completo:

```yaml
bodyLLM_range: L6301-L13078
bodyLLM_lines: 6778
bucket_size: 250
confidence: high_for_generated_scan
```

El scan read-only entregado por Guardian para `FIX-MODIFY-CANCEL-OBJECT-NORMALIZATION-01` confirma
el rango top-level actual de `bodyLLM`. El refresh de este documento es focal,
no implica frescura global ni autoriza refactor.

La tabla siguiente se conserva como evidencia histórica del scan anterior en
`59c7f39c95eb2ccea2b1ab74b9490449148642b8`; sus rangos no son referencias
actuales de FIX-MODIFY-CANCEL-PRECEDENCE-01.

Tabla histórica de buckets:

| Rango       | Top markers                                                                          | Returns | Awaits | Decisions | Temporal/check markers |
| ----------- | ------------------------------------------------------------------------------------ | ------: | -----: | --------: | ---------------------: |
| L5731-L5980 | date/temporal, structured analyze, create, graph/classifier/policy                   |       7 |      3 |        13 |                     26 |
| L5981-L6230 | date/temporal, create, reservationSlots, modify, availability                        |      10 |      9 |        16 |                     24 |
| L6231-L6480 | date/temporal, create, reservationSlots, state/result, modify                        |       3 |      6 |        17 |                     64 |
| L6481-L6730 | date/temporal, create, reservationSlots, state/result, modify                        |      10 |     10 |        18 |                     18 |
| L6731-L6980 | modify, date/temporal, create, reservationSlots, state/result                        |       8 |     10 |        11 |                     10 |
| L6981-L7230 | modify, reservationSlots, selected target, date/temporal, reply builders             |       8 |      7 |        15 |                     17 |
| L7231-L7480 | email/whatsapp copy, reservationSlots, date/temporal, state/result, modify           |      10 |     18 |        17 |                      8 |
| L7481-L7730 | modify, date/temporal, snapshot/verify, reservationSlots, confirm                    |      11 |     12 |        12 |                     11 |
| L7731-L7980 | date/temporal, reservationSlots, create, modify, snapshot/verify                     |       7 |      6 |        10 |                     41 |
| L7981-L8230 | modify, date/temporal, reservationSlots, selected target, reply builders             |       8 |     11 |        14 |                     22 |
| L8231-L8480 | date/temporal, modify, reservationSlots, reply builders, selected target             |       7 |      7 |         8 |                     48 |
| L8481-L8730 | modify, date/temporal, reservationSlots, reply builders, state/result                |      21 |     10 |        22 |                     33 |
| L8731-L8980 | create, availability, date/temporal, reservationSlots, reply builders                |      10 |      8 |        12 |                     24 |
| L8981-L9230 | create, date/temporal, reservationSlots, reply builders, snapshot/verify             |      11 |      8 |        12 |                     29 |
| L9231-L9480 | create, date/temporal, reservationSlots, email/whatsapp copy, state/result           |      11 |     12 |        16 |                     43 |
| L9481-L9730 | email/whatsapp copy, reservationSlots, state/result, date/temporal, snapshot/verify  |      11 |     24 |        28 |                     14 |
| L9731-L9980 | email/whatsapp copy, reservationSlots, cancel, date/temporal, state/result           |      10 |     25 |        19 |                     14 |
| L9981-L10230 | cancel, date/temporal, confirm, create, selected target                            |      13 |     11 |        11 |                     11 |
| L10231-L10480 | reservationSlots, modify, date/temporal, snapshot/verify, state/result             |      21 |     12 |        24 |                     13 |
| L10481-L10730 | snapshot/verify, reservationSlots, date/temporal, reply builders, create           |      11 |     12 |        15 |                     23 |
| L10731-L10980 | date/temporal, reservationSlots, reply builders, snapshot/verify, canonical state  |      10 |      6 |        12 |                     22 |
| L10981-L11230 | graph/classifier/policy, reply builders, reservationSlots, state/result, create    |       6 |      7 |        11 |                      8 |
| L11231-L11480 | date/temporal, modify, reservationSlots, fallback, state/result                    |       1 |      8 |        14 |                     14 |
| L11481-L11730 | date/temporal, modify, create, reservationSlots, reply builders                    |       4 |      5 |         9 |                     46 |
| L11731-L11980 | date/temporal, create, reservationSlots, modify, state/result                      |       7 |      4 |        28 |                     42 |
| L11981-L12230 | create, reservationSlots, date/temporal, modify, availability                      |       8 |     10 |        23 |                     21 |
| L12231-L12340 | create, reservationSlots, snapshot/verify, date/temporal, modify                    |       1 |      4 |         8 |                      6 |

---

## 6. Hotspots por marcador

### date/temporal

Buckets de alta densidad:

```text
L4314-L4563
L4564-L4813
L5814-L6063
L6064-L6313
L6564-L6813
L8564-L8813
L8814-L9063
```

Lectura:

```text
La lógica temporal está distribuida.
No vive en un único punto.
```

Riesgo:

```text
Un fix de fechas aplicado en una zona puede ser contradicho por otra zona posterior.
```

---

### create

Buckets de alta densidad:

```text
L4314-L4563
L4564-L4813
L6314-L6563
L6564-L6813
L7564-L7813
L9064-L9313
```

Lectura:

```text
reservation.create aparece en varias zonas, no como un bloque único.
```

Riesgo:

```text
Create puede ser capturado por fast paths, continuidad de focus, fallback o confirmación.
```

---

### modify

Buckets de alta densidad:

```text
L5064-L5313
L5564-L5813
L5814-L6063
L6064-L6313
L8564-L8813
```

Lectura:

```text
modify está especialmente mezclado con fechas, target y reservationSlots.
```

Riesgo:

```text
Un ajuste pensado para create puede contaminar modify.
```

---

### cancel

Buckets principales:

```text
L7064-L7313
L7314-L7563
```

Lectura:

```text
cancel parece más concentrado que create y modify.
```

Riesgo:

```text
Aunque está más localizado, sigue dependiendo de target y confirmación.
```

---

### snapshot/verify

Buckets principales:

```text
L5314-L5563
L5564-L5813
L6064-L6313
L7814-L8063
L9314-L9367
```

Lectura:

```text
snapshot/verify tiene un núcleo visible cerca de L7814-L8063,
pero aparece mezclado con modify y temporalidad.
```

---

### email/whatsapp copy

Buckets principales:

```text
L5064-L5313
L5314-L5563
L6814-L7063
L7064-L7313
```

Lectura:

```text
La composición de copy por canal cruza zonas de reserva, snapshot y cancel.
```

---

### graph/classifier/policy

Buckets principales:

```text
L4314-L4563
L4564-L4813
L8314-L8563
L9314-L9367
```

Lectura:

```text
La capa graph/classifier/policy aparece como fallback, escalamiento o apoyo semántico dentro de bodyLLM.
```

---

### fallback

Bucket principal:

```text
L8314-L8563
```

Lectura:

```text
Fallback local parece concentrado cerca de graph/classifier/policy.
```

---

## 7. Rangos tentativos por zona conceptual

Estos rangos son orientativos.

No son fronteras físicas definitivas.  
No significan que exista un módulo separado.  
No autorizan extracción.

| Zona conceptual                                             |       Rango | Confianza | Evidencia                                                          |
| ----------------------------------------------------------- | ----------: | --------- | ------------------------------------------------------------------ |
| Fast paths iniciales / structured analyze / create temporal | L4314-L4813 | medium    | date/temporal, create, structured analyze, availability, decisions |
| Modify corridor / selected target / reparación temporal     | L5064-L6313 | medium    | modify, selected target, reservationSlots, date/temporal           |
| Create / availability / quote / proposal                    | L6314-L6813 | medium    | create, availability, date/temporal, confirm, reply builders       |
| Copy corridor / channel-specific replies                    | L6814-L7313 | medium    | email/whatsapp copy, awaits, reservationSlots                      |
| Cancel corridor                                             | L7064-L7563 | medium    | cancel, selected target, confirm, reply builders                   |
| Snapshot / canonical reply                                  | L7814-L8063 | medium    | snapshot/verify, canonical state, reply builders, reservationSlots |
| Billing / Support / FAQ / Graph / Fallback                  | L8064-L8563 | medium    | billing, graph/classifier/policy, fallback, reply builders         |
| Late temporal repair / final create cleanup                 | L8564-L9367 | low       | date/temporal, create, modify, reservationSlots, cierre            |

---

## 8. Confianza de rangos

```yaml
confidence:
  high:
    meaning: rango detectado por firma clara de función o evidencia directa
  medium:
    meaning: rango inferido por densidad de markers y coherencia conceptual
  low:
    meaning: rango probable pero mezclado con otras responsabilidades
  needs_refresh:
    meaning: rango que debe recalcularse porque el archivo cambió
```

Regla:

```text
Los rangos high pueden usarse como referencia fuerte.
Los rangos medium deben usarse como orientación.
Los rangos low requieren inspección manual antes de diseñar un hito.
```

---

## 9. Uso esperado de este Code Index

Este archivo debe usarse para:

```text
1. ubicar zonas de lectura
2. preparar box-index machine-friendly
3. diseñar hitos con alcance más preciso
4. pedir tests de paridad
5. evitar prompts genéricos del tipo "corregir messageHandler.ts"
```

Ejemplo de uso correcto:

```text
El bug parece impactar:
- decisión de turno
- reparación temporal
- reservation.create

Code refs candidatos:
- L4314-L4813
- L6314-L6813
- L8564-L9367

Confianza:
- medium para los dos primeros
- low para la zona final
```

---

## 10. Qué NO permite este Code Index

Este archivo no permite:

```text
extraer módulos automáticamente
hacer refactors amplios
tratar rangos medium como exactos
usar líneas viejas después de cambios
ignorar tests de paridad
```

---

## 11. Reglas para mantenerlo actualizado

Actualizar este archivo cuando:

```text
messageHandler.ts cambie significativamente
bodyLLM cambie de rango
se agregue o elimine un corredor conceptual
un hito modifique zonas internas relevantes
Guardian detecte que un fix tocó cajas no previstas
```

Para refrescar evidencia:

```bash
cd /home/marcelo/begasist

node .runtime-analysis/function-size-map.mjs lib/handlers/messageHandler.ts \
  > .runtime-analysis/messageHandler_function_size_map.md

node .runtime-analysis/analyze-bodyLLM.mjs lib/handlers/messageHandler.ts <BODY_START> <BODY_END> 250 \
  > .runtime-analysis/bodyLLM_internal_scan.md
```

Luego actualizar:

```text
00-snapshot.md
01-phase-1-evidence-summary.md
00-code-index.md
00-box-index.md
```

---

## Estado

```yaml
phase: FASE_3
artifact: 00-code-index.md
status: ready_for_box_index
next_artifact: 00-box-index.md
```
