// Path: hito_template.md

# HITO_TEMPLATE_V2

DOCUMENT_TYPE: WORK_TEMPLATE  
SCOPE: HITO_DEFINITION  
PRIORITY: HIGH  
USAGE: MANDATORY_FOR_AGPT

---

## PURPOSE

Esta plantilla define el formato estándar para la generación de hitos por parte de AGPT.

Su objetivo es:

- reducir ambigüedad operativa
- minimizar uso de tokens
- estandarizar interacción con agentes
- asegurar trazabilidad y coherencia con el System Operating Model
- permitir que los hitos de runtime declaren cajas conceptuales impactadas
- reducir regresiones por cambios difusos en `messageHandler.ts`
- conectar bugs, runtime map, código real, riesgos y tests de paridad

---

## USAGE OBLIGATORIO

AGPT DEBE usar esta plantilla para TODOS los hitos.

No es opcional.

Regla:

- no expandir contexto innecesario
- no copiar reasoning completo
- no duplicar reglas ya contenidas en `config.toml` o `system_operating_model.md`
- no pedir fixes genéricos sobre archivos grandes si existe una caja conceptual aplicable
- no pedir “corregir messageHandler.ts” sin declarar caja, riesgo y prueba esperada cuando el hito sea de runtime

Principio:

> AGPT no transporta razonamiento, transporta estado operativo.

---

## SOURCES OF TRUTH

Este template se alinea con:

- `system_operating_model.md` → contrato operativo global
- `config.toml` → definición operativa vigente de agentes
- `CAPSULE_TEMPLATE_V3.md` → contexto portable entre chats
- `Runtime Map V1` → mapa operativo de cajas, riesgos y code_refs para runtime
- `00-box-index.md` → índice machine-friendly de cajas
- `00-code-index.md` → evidencia recalculable de rangos de código

Cuando el hito afecte runtime conversacional, AGPT debe consultar preferentemente este set Runtime Map V1:

- `00-box-index.md`
- `00-code-index.md`
- `00-operating-protocol.md`
- `00-glossary.md`
- `00-snapshot.md`
- `02-bodyllm-level-2.md`
- `03-bodyllm-operational-corridors-level-3.md`
- `messageHandler_function_size_map.md`
- `bodyLLM_internal_scan.md`

Uso esperado:

- `00-box-index.md` define cajas y `box_id`.
- `00-code-index.md` define `code_refs`.
- `00-operating-protocol.md` define reglas de uso.
- `00-glossary.md` evita ambigüedad terminológica.
- `00-snapshot.md` define baseline vigente.
- `02-bodyllm-level-2.md` y `03-bodyllm-operational-corridors-level-3.md` ayudan a ubicar el bug.
- `messageHandler_function_size_map.md` y `bodyLLM_internal_scan.md` son evidencia recalculable.

REGLA:

- No copiar todo Runtime Map V1 dentro del hito.
- Usar `box_id`, `risk_tags`, `code_refs` y tests de paridad.
- Si los rangos parecen obsoletos, marcar `code_refs_status: needs_refresh`.

Regla:

```text
Si hay conflicto operativo, prevalece system_operating_model.md.
Si hay conflicto sobre agentes, leer config.toml.
Si hay conflicto sobre cajas runtime, refrescar Runtime Map V1 antes de usar code_refs.
```

---

## TEMPLATE

### HITO

Envelope operativo canónico obligatorio:

```yaml
HITO_ID: <non-empty-id>
agent_target: <asistente_tecnico | arquitecto_sistema | arquitecto_kb | repo_guardian | hdoc>
flow_position: <analysis | implementation | audit | documentation>
```

Debe existir exactamente una declaración canónica de cada campo. No emitir ni
ejecutar un hito con `HITO_ID` vacío, `agent_target` ausente, desconocido,
duplicado o contradictorio. La comparación entre target e identidad efectiva
es exacta y case-sensitive.

Metadata obligatoria del hito:

- `hito_change_classification`: <existing_repo_change | external_operational_change>

Metadata condicional del hito:

- `hito_type`: <tipo operativo del hito>, sólo cuando una regla canónica
  específica lo exige; es obligatorio para `external_operational_change`
- `classification`: <runtime_bugfix | runtime_refactor | runtime_documentation | kb | ui | auth | docs | other>

En `existing_repo_change`, omitir `hito_type` cuando ninguna regla canónica
específica lo exige. No usar sentinels ni valores artificiales para representar
su ausencia.

### AGENT TARGET RECEIVER PREFLIGHT

Antes de inspeccionar el repositorio, leer archivos del hito, analizar su
objeto, usar herramientas, ejecutar comandos o tests, editar, usar Git o
delegar, el receptor debe validar el envelope conforme al contrato
`AGENT TARGET RECEIVER GUARD` de `system_operating_model.md`.

La identidad efectiva proviene exclusivamente de `BEGASIST_AGENT_ID`.
`BEGASIST_PROFILE_ID` sólo expresa procedencia o versión del perfil. El
preflight se repite en cada prompt operativo, incluso después de
`codex resume` o `/fork`; no existe PASS permanente por sesión.

Sólo un `AGENT_TARGET_VALIDATION: PASS` habilita la validación posterior de
`flow_position`, responsabilidad, permisos y demás gates. Todo FAIL es
fail-closed, debe terminar con `STATUS: BLOCKED` y no habilita trabajo sobre el
hito.

---

### HITO CHANGE CLASSIFICATION

Usar únicamente el contrato canónico de `system_operating_model.md`.

```yaml
hito_change_classification: existing_repo_change | external_operational_change
```

- `existing_repo_change` domina si el objetivo requiere al menos un cambio
  material versionable, incluso cuando también incluye acciones externas. En
  esta rama, `hito_type` puede omitirse cuando ninguna regla canónica específica
  lo exige.
- `external_operational_change` sólo puede proponerse cuando el alcance material
  es íntegramente externo; `hito_type` es obligatorio y debe estar expresamente
  permitido.
  Consultar la [allowlist del Operating Model](../architecture/system_operating_model.md#hito-change-classification).
- No existe categoría `mixed` ni fallback desde `missing` a `not_applicable`.

Para `external_operational_change`, AGPT debe aportar autorización explícita;
Guardian determina elegibilidad y HDOC sólo consume esa decisión.

---

### OBJETIVO

Una sola línea clara, ejecutable y verificable.

Ejemplo:

```text
Corregir la atribución de checkOut explícito en create flow sin afectar modify, cancel ni snapshot.
```

---

### CONTEXTO MÍNIMO

Máximo 3–5 bullets.

Incluir solo lo necesario para ejecutar el hito.

Ejemplo:

- bug manual reproducible en create flow
- `check out 25/5/2026, 2 personas` se interpreta como checkIn
- suite local verde, pero bug no cubierto por test
- runtime principal sigue siendo `messageHandler.ts`
- fix debe ser mínimo y con test de paridad

Prohibido:

- reasoning largo
- historia completa del problema
- duplicación de documentos
- explicación completa de Runtime Map V1
- pegar archivos completos si no hace falta

---

### EVIDENCIA

Incluir solo si aplica.

```yaml
archivos_afectados:
  - <path>

commit_hash: <si existe>

diff: <solo si es necesario y resumido>

suite_status:
  - <comando o resumen>

manual_case:
  input: <mensaje o secuencia mínima>
  current_output: <respuesta incorrecta>
  expected_output: <respuesta esperada>
```

Para `external_operational_change`, incluir obligatoriamente:

```yaml
hito_id: <id>
hito_type: <tipo permitido por el Operating Model>
hito_change_classification: external_operational_change
explicit_not_applicable_reason: <motivo objetivo>
external_material_scope: <alcance íntegramente externo>
affected_external_resources: <recursos>
sanitized_before_evidence: <evidencia verificable sin secretos>
sanitized_after_evidence: <evidencia verificable sin secretos>
repository_baseline_head: <hash de baseline; nunca identidad del hito>
repository_working_tree_before: <estado>
repository_working_tree_after: <estado>
repository_integrity_result: <resultado>
validations_performed: <validaciones>
validations_result: <resultado>
agpt_transition_authorization: <autorización>
human_responsible_for_external_actions: <responsable>
guardian_verdict: <pending hasta auditoría | valid | invalid | split_required>
rollback_plan_or_explicit_irreversibility_assessment: <plan o evaluación>
```

Para `experimental_evidence_validation`, identificar en `validations_performed`
el protocolo y la revisión de cada instrumento existente. Registrar el resultado
en `validations_result` y la admisión documental de AGPT en
`agpt_transition_authorization`. Completar además los campos de
[Substitute Evidence](../architecture/system_operating_model.md#substitute-evidence).

```yaml
immutable_evidence_digests: <huellas de la evidencia original>
approval_references: <autorizaciones originales de AH para acciones, datos y custodia>
known_limitations: <limitaciones o ausencia explícita de limitaciones conocidas>
```

Nunca incluir secretos, tokens o valores sensibles sin sanitizar. No usar
`repository_baseline_head`, `origin/main` ni `working_tree_clean` como sustituto
de commit, push o hash técnico.

---

### RESULTADO PREVIO

Salida del agente anterior en formato resumido.

Máximo 3–5 líneas.

Ejemplo:

```text
Guardian validó que el commit técnico existe, el hash fue informado y el push está confirmado.
Clasificación sugerida: solo_hito.
Acción siguiente: documentar.
```

---

### RUNTIME MAP

Completar esta sección cuando el hito impacte runtime conversacional, especialmente:

- `messageHandler.ts`
- `bodyLLM`
- reservas
- fechas
- slots
- confirmaciones
- fallback
- graph/classifier/policy
- persistencia conversacional
- respuestas por canal

Si no aplica, indicar:

```yaml
runtime_map:
  applies: false
```

Si aplica:

```yaml
runtime_map:
  applies: true
  version: runtime-map-v1
  baseline_commit: <commit_base_si_aplica>
  baseline_status: <estado_del_snapshot_si_aplica>
```

---

### RUNTIME BOXES IMPACTED

Cajas que el hito SÍ busca modificar o corregir.

```yaml
runtime_boxes_impacted:
  - <box_id>
```

Ejemplo:

```yaml
runtime_boxes_impacted:
  - runtime.messageHandler.bodyLLM.turnDecision
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
```

Regla:

```text
Si el hito toca bodyLLM, debe declarar al menos una caja específica debajo de bodyLLM.
```

Incorrecto:

```yaml
runtime_boxes_impacted:
  - runtime.messageHandler.bodyLLM
```

Correcto:

```yaml
runtime_boxes_impacted:
  - runtime.messageHandler.bodyLLM.turnDecision
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
```

---

### RUNTIME BOXES RELATED

Cajas que no son el objetivo principal, pero pueden compartir riesgo o lógica.

```yaml
runtime_boxes_related:
  - <box_id>
```

Ejemplo:

```yaml
runtime_boxes_related:
  - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
```

Uso:

```text
Sirven para revisar regresión cruzada sin ampliar innecesariamente el fix.
```

---

### RUNTIME BOXES FORBIDDEN

Cajas que el hito NO debe tocar.

```yaml
runtime_boxes_forbidden:
  - <box_id>
```

Ejemplo:

```yaml
runtime_boxes_forbidden:
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
```

Regla:

```text
Si el diff toca una caja prohibida, Guardian debe marcar alerta.
```

---

### RISK TAGS

Declarar riesgos relevantes.

```yaml
risk_tags:
  - <risk_tag>
```

Tags frecuentes:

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
create_vs_modify_contamination
destructive_action
semantic_override
```

Ejemplo:

```yaml
risk_tags:
  - precedence
  - temporal_repair
  - slot_attribution
  - quote_gating
  - create_vs_modify_contamination
```

---

### CODE REFS

Referencias a código real.

```yaml
code_refs:
  - file: <path>
    range: <Lx-Ly | needs_refresh>
    confidence: <high | medium | low | needs_refresh>
```

Ejemplo:

```yaml
code_refs:
  - file: lib/handlers/messageHandler.ts
    range: L6314-L6813
    confidence: medium
  - file: lib/handlers/messageHandler.ts
    range: L4314-L4813
    confidence: medium
```

Regla:

```text
box_id = estable
code_refs = recalculables
```

Si el código cambió desde el snapshot:

```yaml
code_refs:
  - file: lib/handlers/messageHandler.ts
    range: needs_refresh
    confidence: needs_refresh
```

---

### PARITY TESTS REQUIRED

Declarar tests necesarios para evitar regresión.

```yaml
parity_tests_required:
  - <test esperado>
```

Ejemplo:

```yaml
parity_tests_required:
  - observable reply: checkOut explícito inválido debe pedir nuevo checkOut, no nuevo checkIn
  - preserved state: checkIn corregido debe conservarse
  - preserved slot: numGuests válido debe conservarse
  - no forbidden action: no debe cotizar ni confirmar
  - no contamination: no debe afectar modify, cancel ni snapshot
```

Regla:

```text
Todo fix sensible de runtime debe tener test de paridad.
```

---

### TAREA

Acción concreta que debe ejecutar el agente.

Debe ser:

- específica
- acotada
- ejecutable sin ambigüedad
- compatible con cajas impactadas
- respetuosa de cajas prohibidas

Ejemplo:

```text
Implementar un fix mínimo para que, dentro del create flow, una fecha marcada explícitamente como checkOut no sea reinterpretada como checkIn cuando sea inválida. Debe preservar numGuests si es seguro, pedir nuevo checkOut y bloquear cotización hasta tener rango válido.
```

---

### RESTRICCIONES

Reglas generales:

- usar `config.toml` como fuente de verdad de agentes
- respetar `system_operating_model.md`
- mantener cambios mínimos y auditables
- no introducir capas paralelas
- no duplicar lógica
- no adelantar refactors fuera del roadmap
- no crear archivos nuevos si no son necesarios
- no mover lógica fuera del runtime vigente salvo hito explícito
- no tocar Git write; Marcelo ejecuta comandos de escritura

Reglas runtime, si aplica:

- no corregir `messageHandler.ts` de forma genérica
- no tocar cajas prohibidas
- no convertir un bugfix en refactor amplio
- no cambiar copy por canal si no está declarado
- no cambiar persistencia si no está declarado
- no confirmar acciones sensibles sin target o proposal válido
- no usar fallback para acciones sensibles
- no tratar structured analyze como verdad final sin arbitraje
- no cotizar con fechas inválidas
- no modificar ni cancelar sin target

---

### OUTPUT ESPERADO

Definir explícitamente qué debe devolver el agente.

#### Para `asistente_tecnico`

Debe responder usando este formato:

```text
1. PROBLEMA
2. CAUSA
3. SOLUCIÓN
4. RIESGOS
5. CAMBIOS
6. DIFF
7. RUNTIME_BOXES_TOUCHED
8. RUNTIME_BOXES_REVIEWED
9. RUNTIME_BOXES_NOT_TOUCHED
10. TESTS
11. READY_FOR_GUARDIAN
```

#### Para `repo_guardian`

Debe responder usando este formato:

```text
1. STATUS
2. VALIDACIÓN
3. PUREZA DEL HITO
4. RUNTIME_BOXES_AUDIT
5. TESTS
6. RIESGOS
7. CLASIFICACIÓN DOCUMENTAL
8. CANONICIDAD
9. COMMIT SUGERIDO
10. READY_FOR_HDOC
```

`COMMIT SUGERIDO` se transporta como `commit_name_sugerido` y nombra el
documentation commit posterior a la preparación de HDOC. No representa el
technical commit y permanece aplicable cuando un `external_operational_change`
produce documentación versionada.

Cuando Guardian aprueba el precommit debe entregar conjuntamente dos unidades
separadas:

```text
UN ÚNICO FENCE BASH CON:
  FASE 1 — STAGE: git add -- <archivos autorizados resueltos>
  FASE 2 — COMMIT: git commit -m "<subject autorizado resuelto>"
  FASE 3 — PUSH: git push origin main
RETURN_ENVELOPE
```

Los paths y el subject deben estar resueltos para el hito real. El bloque no
contiene heredocs, arrays Bash, archivos temporales, procesos Bash aislados,
comparaciones NUL-delimited ni revalidaciones internas. AH decide antes de
cada operación y ejecuta cada comando individualmente; un error o resultado
inesperado detiene las fases siguientes. La auditoría read-only previa y la
verificación posterior permanecen obligatorias. Este procedimiento no conserva
la revalidación automática inmediata de OPS-02 antes de commit y push, por lo
que no ofrece equivalencia absoluta de garantías.

El RETURN_ENVELOPE se rige por la sección
`AGENT-GENERATED TRANSITION ENVELOPES` de `system_operating_model.md`: usa
`agent_target: repo_guardian`, `flow_position: audit`, resuelve todos los
campos técnicos esperados y deja únicamente `__AH_GIT_OUTPUT__` para AH.

Después del postcommit válido, Guardian debe entregar conjuntamente el informe
técnico, `HDOC_INPUT` completo y un `HDOC_TRANSFER_PROMPT` autocontenido que
comience con el `HITO_ID` efectivo, `agent_target: hdoc` y
`flow_position: documentation`. El prompt no puede contener placeholders ni
referencias a mensajes previos.

Debe verificar:

```text
- diff real
- tests
- cajas declaradas vs cajas tocadas
- cajas prohibidas respetadas
- ausencia de refactor encubierto
- pureza del hito
- hito_change_classification y dominancia de existing_repo_change
- condicionalidad de hito_type: omisión legítima en existing_repo_change y
  presencia allowlisted obligatoria en external_operational_change
- estados técnicos present | not_applicable | pending | missing | failed
- pending, missing y failed nunca habilitan ready_for_hdoc
- elegibilidad y evidencia sustitutiva completa si la rama es external_operational_change
```

#### Para `hdoc`

Debe responder usando el contrato vigente de HDOC y sólo ante `HDOC_INPUT`
explícito de Guardian con `guardian_verdict: valid` y `ready_for_hdoc: yes`:

```text
- consumir la rama ya determinada por Guardian
- recibir commit_name_sugerido para el documentation commit cuando corresponda
- aceptar la omisión de hito_type en existing_repo_change cuando ninguna regla
  canónica específica lo exige y validar commit, hash y push técnicos
- exigir hito_type permitido, los tres not_applicable y la evidencia sustitutiva
  para external_operational_change
- clasificar cierre documental
- preparar el contenido documental final autorizado sin inventar el
  documentation commit
```

HDOC no determina elegibilidad, no convierte `missing` en `not_applicable` y no
reevalúa el alcance técnico. `documentation_commit` no es precondición de
preparación; `pending` es un estado de control de HDOC(1), no un metadato
obligatorio del payload persistido. El cierre final exige el hash real y el push
verificado del documentation commit.

Después de preparar la documentación, HDOC(1) debe entregar conjuntamente dos
unidades separadas:

```text
UN ÚNICO FENCE BASH CON:
  FASE 1 — STAGE: git add -- <documentos autorizados resueltos>
  FASE 2 — COMMIT: git commit -m "<subject autorizado resuelto>"
  FASE 3 — PUSH: git push origin main
RETURN_ENVELOPE
```

Los documentos y el subject deben estar resueltos para el hito real. El bloque
aplica el mismo contrato simple del Operating Model: sin heredocs, arrays,
temporales, procesos Bash aislados, comparaciones NUL-delimited ni
revalidaciones internas. AH decide y ejecuta cada comando individualmente, se
detiene ante error o resultado inesperado y no realiza recuperación automática.

El RETURN_ENVELOPE se rige por la sección canónica del Operating Model: usa
`agent_target: hdoc`, `flow_position: documentation`,
`PURPOSE: documentation_close`, resuelve todos los valores documentales
esperados y deja únicamente `__AH_GIT_OUTPUT__` para AH. HDOC(CLOSE) consume
ese retorno en modo read-only, no modifica archivos y conserva
`self_hash_persistence: not_required`.

#### Para `arquitecto_sistema`

Debe responder con análisis estructural, sin implementar, cuando:

```text
- el problema no está suficientemente entendido
- el hito puede cruzar dominios
- hay duda sobre evolución estructural
- hay posible impacto de roadmap
```

---

## REGLA DE EFICIENCIA CRÍTICA

AGPT debe:

- minimizar tokens por hito
- evitar redundancia
- no repetir contexto ya conocido por agentes
- no incluir system prompts
- no incluir documentación completa
- no pegar todo Runtime Map V1
- referenciar `box_id` en lugar de explicar todo el mapa
- usar `code_refs` solo cuando ayuden

---

## REGLA ESPECIAL PARA RUNTIME BUGFIX

Para todo bugfix de runtime:

```text
Bug → caja conceptual → código real → riesgos → tests → fix mínimo
```

AGPT debe evitar:

```text
Corregir messageHandler.ts.
```

AGPT debe formular:

```text
Corregir <box_id> con riesgos <risk_tags>,
sin tocar <runtime_boxes_forbidden>,
con tests de paridad <parity_tests_required>.
```

---

## RELACIÓN CON EL SISTEMA

Esta plantilla se alinea con:

- `system_operating_model.md` → contrato operativo
- `CAPSULE_TEMPLATE_V3.md` → contexto portable
- `config.toml` → comportamiento de agentes
- `Runtime Map V1` → cajas conceptuales del runtime
- `00-box-index.md` → índice machine-friendly
- `00-code-index.md` → evidencia recalculable de código

---

## PRINCIPIO FINAL

```text
1 hito = 1 intención clara
1 agente = 1 responsabilidad
1 bug runtime = cajas declaradas
1 fix sensible = test de paridad
```

---

## NOTAS

- Esta plantilla es obligatoria para AGPT.
- No debe simplificarse sin justificación.
- Su objetivo es reducir costo, mejorar precisión y disminuir regresiones.
- Runtime Map V1 no autoriza refactor.
- Identificar cajas no significa extraer cajas.
