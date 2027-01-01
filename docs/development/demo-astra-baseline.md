<!-- Path: /docs/development/demo-astra-baseline.md -->

# Bootstrap Astra Demo V2 para SaaS

**Estado al 31/12/2026.** Contrato local de [INFRA-DEMO-SAAS-ASTRA-BOOTSTRAP-ADAPTATION-01](../../hito_mcp.md#infra-demo-saas-astra-bootstrap-adaptation-01),
commit técnico `ea9950c906e212082ccc3961a90a7f0e2404092f`. Las pruebas usaron
simulaciones.

**Estado al 01/01/2027.** El aprovisionamiento real sigue suspendido tras
una interrupción. La causa remota permanece en `UNKNOWN` y la recuperación
real carece de autorización. Véanse el [diagnóstico y sus límites](#diagnóstico-de-creación-de-objetos).

## Destino exclusivo

| Campo | Valor contractual |
| --- | --- |
| Base | `BegaIA_SaaS` |
| ID | `8661125f-b483-488e-8b8d-38b24c702c66` |
| Región | `us-east-2` |
| Keyspace | `default_keyspace` |
| Fingerprint | `5560ece46e0bef2d61b7a07e53482021ed1e929ca42d3fd9c642db685d2493c5` |

La identidad se comprobó localmente. Falta acreditar el destino operacional,
el Secure Connect Bundle (SCB), la credencial, los permisos y la cuota efectiva.
Se mantiene la separación de Developer exigida por ENV-02. No se copia su
estado ni se reutilizan sus credenciales. El bootstrap presupone un keyspace
existente y conserva el proveedor `astra-demo` y el runtime conversacional.

## Inventario físico

El [manifest V2](../../lib/demoAstraBaseline/manifest.ts) define los 18 objetos.
Se requieren inventarios completos y separados de colecciones y tablas.
Un error de lectura, una respuesta parcial, objetos adicionales o metadatos
incompatibles o sin verificar impiden dar por válido el destino.

| Interfaz | Objetos |
| --- | --- |
| Data API (9 colecciones) | `baseline_control`, `hotel_config`, `system_playbook`, `hotel999_collection`, `guests`, `conversations`, `messages`, `conv_state`, `poi` |
| CQL (9 tablas) | `category_registry`, `hotel_content`, `hotel_version_index`, `hotel_text_collection`, `message_guards`, `category_overrides`, `guest_aliases`, `guest_aliases_by_guest`, `demo_cm_reservations` |

- La validación física incluye tipos CQL parametrizados, mayúsculas y minúsculas,
  identificadores entrecomillados, claves compuestas y orden de clustering.
  Se excluyen `reservations` y `cm_events`. No se agregan índices secundarios especulativos.
- Las colecciones persistentes requieren TTL físico acreditado de 0.
  Un TTL desconocido impide validarlas. `message_guards` usa 604800 segundos.
- `hotel999_collection` admite vectores explícitos de dimensión 1536 con métrica
  `cosine` y modelo contractual `text-embedding-ada-002`. Los filtros son
  `hotelId`, `category`, `promptKey`, `targetLang`, `version` y `originalName`.
- La colección documental `poi` comienza vacía y su creación depende de la capacidad.
  No se ingieren POI ni se generan embeddings.

## Fuentes sintéticas

El contrato verifica SHA-256 antes de planificar, verificar o aplicar:

- `seeds/category_registry.json`:
  `b3e4875be9eaec7b5d9e78eb82e7c79009f7845a5b6b665a18161b361d25baef`.
- `seeds/system_playbook.seed.jsonl`:
  `986561d0803ab7ac73b3f57d19cf213f77749210875f7047bc299b49c70d0f6d`.
- `scripts/update-system-iso3to1.ts` (sólo mapeo de idiomas)
  `8e38147be746c966d3c38b5e0d1c194b6c812f9257bd646bb8bb48deb6c7303b`.
- árbol sintético `kb/hotel999`:
  `876712eb54e1de3ff75e8f930625691cda747423bdcbbeb847ce2a2fd5cf3199`.

El árbol KB sólo se referencia. La generación de embeddings y su ingestión
requieren servicios externos y quedan fuera de este hito. No se exige igualdad
byte a byte entre embeddings producidos en ejecuciones futuras.

## Seed de 33 registros

| Objeto | Registros | Contenido |
| --- | ---: | --- |
| `category_registry` | 27 | Proyección reversible del registro y los mapas CQL. Conserva la semántica de 81 plantillas en `es`, `en` y `pt` y el valor `audience: internal`. |
| `system_playbook` | 3 | Documentos directos con normalización determinística. |
| `hotel_config` | 2 | Configuración reservada `system` sin usuarios ni canales y hotel sintético `hotel999` con Web como único canal. |
| `baseline_control` | 1 | Marcador escrito exclusivamente al final. |

`hotel999` conserva cuatro habitaciones informativas (single, double, twin y triple)
y check-in a las 15:00. Su SHA-256 es
`133d889f768a14b2126c822892cce9034b14f568376592df212966908ac9b314`.
El seed excluye usuarios operacionales, credenciales, históricos y embeddings.
Los demás objetos comienzan vacíos.

## Consumidores KB en Astra V2

El [hito de compatibilidad](../../hito_mcp.md#kb-demo-saas-consumer-compatibility-fix-01)
(`f316b8d26cc13dbfa890bd0f82d9fc296ed4ea55`) verificó en local los cinco pendientes del seed.

| Pendiente | Resultado local |
| --- | --- |
| H12 | El lector normaliza mapas del registro y conserva 81 plantillas de 27 categorías. |
| H13 | Los consumidores de `category_overrides` admiten la capitalización de los campos CQL. |
| H14 | La persistencia de originales usa CQL con autorización y aislamiento por hotel. |
| System Playbooks | `getLatestPlaybook` admite documentos directos y conserva el fallback global legítimo de `system`. |
| Audiencia | La recuperación pública excluye contenido `internal` y registros sin autoridad pública acreditada. |

El índice de versiones determina qué versión está publicada. La selección
comprueba la ocupación física para evitar reutilizar versiones incompatibles.
Se protege la versión activa y se evita que otra publicación active vectores
de intentos pendientes o fallidos. La validación y la recuperación aplican
la misma regla de identidad al contrastar contenido, índice y vectores.

El SDK `@datastax/astra-db-ts@2.0.1` retira la envoltura de transporte.
El documento físico debe incluir como propiedades propias `hotelId`,
`category`, `promptKey`, `targetLang`, `version` y `originalName`. Los datos
anidados pueden restringir la identificación. No completan campos ausentes.
Se rechazan contradicciones e imitaciones físicas de la envoltura. Si aparece
`$similarity`, su valor debe ser finito. Se admite `pageContent` histórico con
identidad completa. Los históricos sin identidad acreditable quedan fuera de
la recuperación pública sin borrado ni migración automática.

**Límites de la simulación.** Los 25 documentos publicados y recuperados de
`hotel999` caben en un fragmento cada uno, límite de la vectorización de una
versión activa. No hubo conexión, embeddings ni ingestión reales. La revisión
local del SDK deja pendientes la interoperabilidad con Astra SaaS, la recuperación
semántica real, la atomicidad distribuida y la concurrencia entre publicadores
independientes. Siguen vigentes las restricciones de aprovisionamiento y promoción.

Se difieren la reparación del vectorizador masivo independiente, la migración
o reparación de históricos, la adaptación de scripts Developer, el ordenamiento
vectorial explícito y el listado general de originales.

## Autorización administrativa de uso único

Marcelo es el operador autorizado en un entorno local protegido. Su revisión
privada y temporal acredita la correspondencia del SCB con el destino. Los
digests vinculan credencial, SCB, destino y evidencia para detectar sustituciones.
Se rechaza evidencia vencida y la revisión limitada a metadatos no habilita
escrituras. La revisión humana no garantiza permisos efectivos del proveedor.
No se exige Ed25519, infraestructura de firma ni evidencia firmada independiente.

El contrato operacional futuro usa `review.json` y `bundle.zip` en el directorio
privado fijo `~/.begasist-demo-astra/` y recibe la credencial exclusivamente por
`BEGASIST_DEMO_ASTRA_APPLICATION_TOKEN`. La validación de `realpath` impide
redirigir la ruta mediante enlaces simbólicos. Queda por decidir la integración
con `~/.local/share/begaia-private/`.

El adaptador construye internamente los clientes Data API y CQL. Cada permiso
de mutación queda ligado al adaptador, plan, fase y contenido aprobado.
Antes de la primera mutación se registra una reserva persistente exclusiva con
prefijo `used-` derivada del digest de `authorizationRef`. La autorización queda
consumida incluso ante fallo o interrupción. Las reservas se conservan sin
borrado automático. Esta exclusividad protege el uso de la autorización y deja
abierto el riesgo de cambios concurrentes por otros actores en el destino.

## Admisión por capacidad

| Modalidad | Evidencia y decisión |
| --- | --- |
| A | Cuota particular acreditada administrativamente con referencia de confirmación obligatoria. Presupuesto conservador inicial de 90 índices. Se rechaza capacidad insuficiente. |
| B | Cuota particular `UNKNOWN`. Estimación de 73 índices y máximo interno de 90. La referencia general documentada de 100 índices no acredita la cuota SaaS particular. |

La modalidad B exige autorización humana específica ligada al destino y al plan,
con aceptación expresa del riesgo de inicialización parcial. Se mide el consumo
físico inicial y se controla antes y después de cada creación. Ante exceso de
presupuesto, deriva o error del proveedor se detiene la operación. Se excluyen
compensaciones destructivas y reintentos automáticos de mutación. La admisión
no autoriza un segundo hotel.

## Planificación, instalación y recuperación

La [CLI](../../scripts/demo-astra-baseline.ts) rechaza argumentos duplicados.
`fingerprint` calcula la identidad localmente. `plan`, el modo predeterminado,
inspecciona el destino en lectura y expone las precondiciones pendientes.

1. Un `apply` autorizado separa las fases `schema`, `seed` y `marker`. Sólo
   escribe el marcador tras completar la estructura y la carga. Una repetición
   sobre una instalación válida es idempotente y conserva los datos.
2. `verify` comprueba el estado Frozen con contenido y cardinalidades exactos,
   incluidos los objetos que deben seguir vacíos. `verify-active` permite filas
   operacionales adicionales fuera de `baseline_control` y sigue exigiendo
   el marcador y cada registro sintético íntegro.
3. Las fases carecen de transacción global. Ante un fallo se aísla el destino
   parcial y se conserva evidencia sanitizada. `recovery` informa el procedimiento
   sin mutar. Para completar faltantes compatibles se requiere una nueva
   autorización independiente y confirmación de recuperación en `apply`.
   Se rechazan divergencias sin sobrescribir ni borrar datos. Se vuelve a
   verificar el resultado antes de considerar cualquier promoción.

El contrato local no acredita aislamiento real, cutover ni disponibilidad comercial.

## Diagnóstico de creación de objetos

El [hito de observabilidad](../../hito_mcp.md#infra-demo-saas-astra-bootstrap-observability-01)
(`848cca05c822b7bd6248b3290a8aa29988a9c82b`) conserva el código público
`TARGET_OBJECT_CREATE_FAILED` cuando falla la creación durante la fase `schema`.

| Campo | Regla de interpretación |
| --- | --- |
| Objeto y tipo | Proceden exclusivamente del manifest V2 versionado. |
| Interfaz | `cql` o `data_api`. |
| `failureClass` | `QUERY_INVALID`, `AUTHORIZATION_DENIED`, `PROVIDER_REJECTED`, `TIMEOUT`, `TRANSPORT`, `DATA_API_INTERNAL` o `UNKNOWN`. |
| `providerCode` | Sólo códigos del proveedor expresamente permitidos. En los demás casos, `null`. |
| Estado HTTP | Si está disponible, sólo se admite un entero entre 100 y 599. Un HTTP 200 puede acompañar un error interno de Data API. |

El adaptador lee propiedades propias de datos y datos de respaldo compatibles
con el SDK local `@datastax/astra-db-ts@2.0.1`. Ante evidencia desconocida,
ambigua o contradictoria devuelve `failureClass: UNKNOWN` y `providerCode: null`,
independientemente del orden de los descriptores. La clase por sí sola no
acredita la causa raíz.

El diagnóstico es inmutable. La CLI identifica los errores mediante un
`WeakMap` interno, sin confiar en propiedades públicas manipulables, ejecutar
getters externos ni realizar conversiones arbitrarias. Sólo emite códigos
públicos permitidos y usa `UNEXPECTED_FAILURE` para errores desconocidos.
La salida excluye secretos, credenciales, cabeceras, mensajes arbitrarios del
proveedor, CQL privado y cuerpos de solicitudes o respuestas.

### Evidencia y límites de recuperación

**Contexto previo aportado por AGPT.** Al interrumpirse la creación en
`BegaIA_SaaS` se registraron 4 objetos existentes, 14 faltantes, 24 índices
físicos, 0 registros de seed y marcador ausente. La autorización inicial quedó
consumida. Ese estado permitía considerar la recuperación incremental según
el contrato. Este hito no volvió a verificar el destino.

**Validación local.** Las pruebas usaron un proveedor simulado. La compatibilidad
local con el SDK no acredita interoperabilidad real ni resuelve el fallo remoto.
Se conservan los esquemas, el orden de creación, la política vectorial, el seed
de 33 registros, sus fuentes y huellas, el plan y los controles de capacidad.
El fallo detiene la ejecución. Se mantienen la reserva persistente de uso único,
la protección contra mutaciones directas y la escritura final del marcador.
El diagnóstico no añade permisos, mutaciones ni reintentos automáticos.

**Pendiente.** Falta obtener evidencia operacional y determinar la causa raíz
(`UNKNOWN`). El aprovisionamiento sigue suspendido. La recuperación real exige
verificar las condiciones operacionales y obtener una autorización independiente.
Siguen pendientes la finalización y verificación del aprovisionamiento. Este
cambio no habilita promoción, cutover ni uso comercial.
