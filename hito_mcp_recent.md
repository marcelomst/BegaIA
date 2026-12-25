# hito_mcp_recent.md

SCOPE: LAST_10_HITOS  
ROLE: HISTORICAL_CONTEXT  
SOURCE: hito_mcp.md

NOTE:  
Este archivo es un recorte operativo de los últimos 10 hitos.  
No reemplaza el historial completo.

recent_hitos_count: 10

## 1. GOV-EXPERIMENTAL-EVIDENCE-CLOSURE-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `6e5d71688338448d3ee4da7e146b6486274cc33a`. Push confirmado en `origin/main`.
- El Operating Model incorporó `experimental_evidence_validation` a `external_operational_change`. La activación sigue pendiente. Los perfiles externos de `repo_guardian` y `hdoc` aún admiten solo `operating_environment_cutover`.
- AH debe autorizar acciones, datos y custodia antes de cada operación. AGPT autoriza la admisión documental. El veredicto de evidencia carece de efecto habilitante operacional.
- [Requisitos de evidencia y límites de activación](hito_mcp.md#gov-experimental-evidence-closure-01).

## 2. SIN-RDA-DEVELOPER-EVIDENCE-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `0e9d175cac1ec7a1cbf5cadc82790b7e135c91ca`. Push confirmado en `origin/main`.
- La vista Developer reúne evidencia offline por intento. AH aprobó la admisión documental excepcional del intento preservado de LAB-06 hasta `2026-12-31T00:00:00-03:00`. El derivado se publicó en un destino privado separado.
- Se verificaron la conformidad con la regla y la continuidad. Quedan pendientes el original propio para la revisión semántica, la fuente hotelera independiente para la revisión factual y la atribución causal exclusiva. Veredicto `indeterminate`, autorización operacional `false`.
- [Validación de custodia y límites de LAB-06](hito_mcp.md#sin-rda-developer-evidence-01).

## 3. EXP-SIN-RDA-TURN-LIFECYCLE-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `84fa344707dfb6108503e007ffe948400f1dc8b5`. Push confirmado en `origin/main`.
- Observación optativa del ciclo Web y reconciliación offline por intento. LAB-06 acreditó paridad T0–T2, retorno a Create en T2 y continuidad de seis facetas. El estado intermedio fue derivado y S1 se tomó antes de T2.
- Exclusividad operacional sin verificar. Atribución causal y evaluación integrada SIN–RDA pendientes. `operationalAuthorization: false`.
- [Evidencia y límites de LAB-06](hito_mcp.md#exp-sin-rda-turn-lifecycle-01).

## 4. LAB-SIN-RDA-05-PREP

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `975450adbacefcdb4c75e5452d6f6157c4a8824b`. Push técnico confirmado en `origin/main`.
- Descripción breve: Captura offline de decisión, solicitud, recibo y desenlace del lateral Web. FIX01 valida huellas y proyecciones estructuradas. `operationalAuthorization` permanece en `false`.
- Estado operacional: LAB-05 operacional sigue pendiente de ejecución autorizada y de acreditar la procedencia, la ventana exclusiva, el par de lecturas persistidas y el original SIN propio.
- Evidencia y límites: [registro histórico](hito_mcp.md#lab-sin-rda-05-prep).

## 5. LAB-SIN-RDA-04-PREP

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `63c6f8927572f98c55b98021d8fd5212fe9480ad`. Push técnico confirmado en `origin/main`.
- Descripción breve: Selector experimental para un turno Web. `mhFlowGraph.plan` decide la admisión lateral de Create y `messageHandler` ejecuta los efectos. FIX01 preserva la ruta canónica ante un fallo de importación y FIX02 emite evidencia sanitizada como JSON completo en una línea.
- Validación: Guardian acreditó control y experimento FIX02 T0–T2 en Developer. Técnico informó 139/139 pruebas offline.
- Evidencia y límites: [registro histórico](hito_mcp.md#lab-sin-rda-04-prep).

## 6. PIPELINE-GRAPH-CREATE-LATERAL-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `bcc7907474f660f5484c3980bbe186adb8bf3d95`. Push técnico confirmado en `origin/main`.
- Descripción breve: `mhFlowGraph.plan` decide la admisión lateral de Create mediante la regla compartida v2. `messageHandler` ejecuta los efectos. FIX02 reduce a una la solicitud del patch de categoría en el caso admitido con error del escritor.
- Validación: 89/89 pruebas offline en cinco suites, cuatro oráculos diferenciales, una caracterización histórica, typecheck y `git diff --check`.
- Evidencia y límites: [registro histórico](hito_mcp.md#pipeline-graph-create-lateral-01).

## 7. EXP-SIN-RDA-OBSERVATION-BOUNDARY-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `086937b56556814a5bb54513fe89f209a5eac497`. Push técnico confirmado en `origin/main`.
- Descripción breve: Observación por turno de cinco facetas de `upsertConvState`, correlación por solicitud, revocación del alcance Graph y admisión conservadora en el CLI. FIX01 clasifica el recibo contradictorio como `uncertain`, con aplicación `unknown`.
- Validación: 164 pruebas en 11 suites, incluidas 29 focales, 123 pruebas SIN V2 y RDA, TypeScript y `git diff --check`.
- Evidencia y límites: [registro histórico](hito_mcp.md#exp-sin-rda-observation-boundary-01).

## 8. EXP-BEGAIA-SIN-RDA-OBSERVATIONAL-PILOT-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `f2293b1f816ba7a98e7d732bc6e20134ac53003f`. Push técnico confirmado en `origin/main`.
- Descripción breve: Piloto observacional SIN–RDA para Create y disponibilidad en Web, con captura apagada por defecto y procesamiento manual fuera de la respuesta. FIX01 conserva el fallback y bloquea exportación y admisión SIN cuando el historial está indisponible.
- Validación: 75 pruebas focales y paridad offline acreditadas. Activación operacional pendiente de autorización independiente.
- Evidencia y límites: [registro histórico](hito_mcp.md#exp-begaia-sin-rda-observational-pilot-01).

## 9. CODEX-PROFILE-V2-CLI-0179-ACCREDITATION

- Identificador: `CODEX-PROFILE-V2-CLI-0179-ACCREDITATION`.
- Clasificación: `external_operational_change` / `operating_environment_cutover`.
- Commit, hash y push técnicos: `not_applicable`.
- Acreditación: `valid_with_observations`. Gate Guardian: `valid`.
- Descripción breve: Adopción formal de Codex CLI `0.179.0` en WSL2 para los cinco perfiles definitivos de Profile V2. Se verificaron lectura, rechazos y continuidad de Guardian en `resume` y `/fork`. Los 11 turnos rechazados registraron cero llamadas a herramientas. Rollback: `available_not_executed`.
- Evidencia y límites: [registro histórico](hito_mcp.md#codex-profile-v2-cli-0179-accreditation).

## 10. FIX-MULTICHANNEL-CREATE-CHECKOUT-CONTINUITY-F3-01

- Identificador: `FIX-MULTICHANNEL-CREATE-CHECKOUT-CONTINUITY-F3-01`
- Nombre: `record F3 contextual checkout continuity`
- Commit técnico: `af84493f23432486291060f3171ea7de260b37be`.
- Push técnico: confirmado sobre `origin/main`.
- Estado documental: `DOCUMENTACION_PREPARADA`. El cierre requiere commit y push documentales por AH y verificación HDOC(CLOSE).
- Descripción breve: Consume el checkout atribuido al turno cuando coincide con los slots fusionados de una continuación legítima de Create. Conserva el check-in y los demás slots del borrador activo para que el corredor existente valide, persista y cotice cuando corresponda. Guardian recuperó el RED ordinario histórico de Email con Chrono activo y el control previo con Chrono desactivado. El GREEN sintético independiente se verificó sobre el diff auditado con ambas configuraciones de Chrono. Validación sintética auditada por Guardian con 1705 pruebas core aprobadas en 210 archivos, typecheck y `git diff --check` aprobados.
