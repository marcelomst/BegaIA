# hito_mcp_recent.md

SCOPE: LAST_10_HITOS  
ROLE: HISTORICAL_CONTEXT  
SOURCE: hito_mcp.md

NOTE:  
Este archivo es un recorte operativo de los últimos 10 hitos.  
No reemplaza el historial completo.

recent_hitos_count: 10

## 1. PIPELINE-GRAPH-CREATE-LATERAL-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `bcc7907474f660f5484c3980bbe186adb8bf3d95`. Push técnico confirmado en `origin/main`.
- Descripción breve: `mhFlowGraph.plan` decide la admisión lateral de Create mediante la regla compartida v2. `messageHandler` ejecuta los efectos. FIX02 reduce a una la solicitud del patch de categoría en el caso admitido con error del escritor.
- Validación: 89/89 pruebas offline en cinco suites, cuatro oráculos diferenciales, una caracterización histórica, typecheck y `git diff --check`.
- Evidencia y límites: [registro histórico](hito_mcp.md#pipeline-graph-create-lateral-01).

## 2. EXP-SIN-RDA-OBSERVATION-BOUNDARY-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `086937b56556814a5bb54513fe89f209a5eac497`. Push técnico confirmado en `origin/main`.
- Descripción breve: Observación por turno de cinco facetas de `upsertConvState`, correlación por solicitud, revocación del alcance Graph y admisión conservadora en el CLI. FIX01 clasifica el recibo contradictorio como `uncertain`, con aplicación `unknown`.
- Validación: 164 pruebas en 11 suites, incluidas 29 focales, 123 pruebas SIN V2 y RDA, TypeScript y `git diff --check`.
- Evidencia y límites: [registro histórico](hito_mcp.md#exp-sin-rda-observation-boundary-01).

## 3. EXP-BEGAIA-SIN-RDA-OBSERVATIONAL-PILOT-01

- Clasificación: `existing_repo_change` / `hito_plus_evolucion`.
- Commit técnico: `f2293b1f816ba7a98e7d732bc6e20134ac53003f`. Push técnico confirmado en `origin/main`.
- Descripción breve: Piloto observacional SIN–RDA para Create y disponibilidad en Web, con captura apagada por defecto y procesamiento manual fuera de la respuesta. FIX01 conserva el fallback y bloquea exportación y admisión SIN cuando el historial está indisponible.
- Validación: 75 pruebas focales y paridad offline acreditadas. Activación operacional pendiente de autorización independiente.
- Evidencia y límites: [registro histórico](hito_mcp.md#exp-begaia-sin-rda-observational-pilot-01).

## 4. CODEX-PROFILE-V2-CLI-0179-ACCREDITATION

- Identificador: `CODEX-PROFILE-V2-CLI-0179-ACCREDITATION`.
- Clasificación: `external_operational_change` / `operating_environment_cutover`.
- Commit, hash y push técnicos: `not_applicable`.
- Acreditación: `valid_with_observations`. Gate Guardian: `valid`.
- Descripción breve: Adopción formal de Codex CLI `0.179.0` en WSL2 para los cinco perfiles definitivos de Profile V2. Se verificaron lectura, rechazos y continuidad de Guardian en `resume` y `/fork`. Los 11 turnos rechazados registraron cero llamadas a herramientas. Rollback: `available_not_executed`.
- Evidencia y límites: [registro histórico](hito_mcp.md#codex-profile-v2-cli-0179-accreditation).

## 5. FIX-MULTICHANNEL-CREATE-CHECKOUT-CONTINUITY-F3-01

- Identificador: `FIX-MULTICHANNEL-CREATE-CHECKOUT-CONTINUITY-F3-01`
- Nombre: `record F3 contextual checkout continuity`
- Commit técnico: `af84493f23432486291060f3171ea7de260b37be`.
- Push técnico: confirmado sobre `origin/main`.
- Estado documental: `DOCUMENTACION_PREPARADA`. El cierre requiere commit y push documentales por AH y verificación HDOC(CLOSE).
- Descripción breve: Consume el checkout atribuido al turno cuando coincide con los slots fusionados de una continuación legítima de Create. Conserva el check-in y los demás slots del borrador activo para que el corredor existente valide, persista y cotice cuando corresponda. Guardian recuperó el RED ordinario histórico de Email con Chrono activo y el control previo con Chrono desactivado. El GREEN sintético independiente se verificó sobre el diff auditado con ambas configuraciones de Chrono. Validación sintética auditada por Guardian con 1705 pruebas core aprobadas en 210 archivos, typecheck y `git diff --check` aprobados.

## 6. FIX-MULTICHANNEL-CREATE-CONTEXT-ISOLATION-A1-01

- Identificador: `FIX-MULTICHANNEL-CREATE-CONTEXT-ISOLATION-A1-01`
- Nombre: `record A1 create context isolation`
- Commit técnico: `81bca3930e9cbaf4cd1baa67625115984e3a42f1`.
- Push técnico: confirmado sobre `origin/main`.
- Estado documental: `DOCUMENTACION_PREPARADA`. El cierre requiere commit y push documentales por AH y verificación HDOC(CLOSE).
- Descripción breve: Aísla un Create parcial nuevo de los slots previos y preserva la reserva material previa. Si el turno identifica el mismo borrador activo, conserva titular, habitación, huéspedes y check-in mientras solicita checkout. Validación sintética auditada por Guardian con 1697 pruebas core aprobadas en 210 archivos, typecheck y git diff --check aprobados. F3 sigue pendiente como intervención independiente.

## 7. FIX-MULTICHANNEL-CREATE-DATE-PRESERVATION-F2-01

- Identificador: `FIX-MULTICHANNEL-CREATE-DATE-PRESERVATION-F2-01`
- Nombre: `record F2 create date preservation`
- Commit técnico: `1a0a34e3b766457e4859c1d541d3a0ca65607a40`.
- Push técnico: confirmado sobre `origin/main`.
- Estado documental: `DOCUMENTACION_PREPARADA`. El cierre requiere commit, push y validación HDOC(CLOSE).
- Descripción breve: Preserva el rango explícito de Create frente a una lectura temporal parcial. La regresión sintética verificó una cotización coherente y conservó la reserva previa. Guardian informó 1684 pruebas core aprobadas. F3 queda pendiente como hito independiente.

## 8. DOC-AGPT-TASK-REPRIORITIZATION-01

- Identificador: `DOC-AGPT-TASK-REPRIORITIZATION-01`
- Nombre: `record Demo stabilization reprioritization`
- Commit tecnico: `c203eeb0b29e1887e7c30cb3656ef4b01c2ca2e6`.
- Push tecnico: confirmado sobre `origin/main`.
- Estado documental: `DOCUMENTACION_PREPARADA`; cierre sujeto a commit, push y
  validacion postcommit mediante HDOC(CLOSE).
- Descripcion breve: Actualiza el tracker auxiliar a v0.9 para priorizar el
  diagnostico y la estabilizacion funcional de la Demo multicanal existente y
  pausar temporalmente Frozen y el aislamiento de entornos; no diagnostica ni
  corrige regresiones, autoriza implementacion o acredita readiness,
  despliegue Frozen, inicializacion Astra o aislamiento operacional.

## 9. INFRA-DEMO-ASTRA-BASELINE-CONTRACT-01

- Identificador: `INFRA-DEMO-ASTRA-BASELINE-CONTRACT-01`
- Nombre: `record synthetic Astra baseline contract`
- Commit tecnico: `1cacceac24730f690adcc2ae396f851da28df1ea`.
- Push tecnico: confirmado sobre `origin/main`.
- Estado documental: `DOCUMENTACION_PREPARADA`; cierre sujeto a commit, push y
  validacion postcommit mediante HDOC(CLOSE).
- Descripcion breve: Incorpora un contrato versionado para describir,
  planificar, verificar y simular un baseline Astra sintetico de 16 objetos,
  con controles fail-closed, schema vectorial triestado, CLI y adaptador Data
  API; no provisiona un keyspace real, no habilita apply, no acredita
  aislamiento Astra ni concede promocion, cutover o Demo Comercial congelada.

## 10. INFRA-DEMO-CODE-ISOLATION-01

- Identificador: `INFRA-DEMO-CODE-ISOLATION-01`
- Nombre: `record Demo code isolation contract`
- Commit tecnico: `bdcc555ecef56bfac12e371f952ac6146659fb2d`.
- Push tecnico: confirmado sobre `origin/main`.
- Estado documental: `DOCUMENTACION_PREPARADA`; cierre sujeto a commit, push y
  validacion postcommit mediante HDOC(CLOSE).
- Descripcion breve: Incorpora un contrato Docker alternativo para construir
  una imagen Demo identificada por el commit fuente, con contexto futuro desde
  `git archive` y Compose sin build automatico ni bind mounts de codigo; no
  acredita una imagen final, publicacion, promocion, cutover ni Demo Comercial
  congelada.
