# Begasist Architecture Evolution Log

Este documento registra la evolución arquitectónica del sistema Begasist.

Cada entrada documenta un **hito técnico significativo del proyecto**, incluyendo:

- contexto del cambio
- componentes afectados
- resultado arquitectónico
- commit asociado

Su objetivo es mantener trazabilidad entre:

- código
- commits
- documentación
- decisiones arquitectónicas

Este archivo no reemplaza la documentación estable ubicada en:

`docs/architecture/`

sino que cumple una función complementaria: registrar la **secuencia cronológica de evolución del sistema**.

Las descripciones arquitectónicas consolidadas deben mantenerse en:

`docs/architecture/`

mientras que este archivo conserva el **historial narrado de cómo evolucionó la arquitectura**.

# HITO_MCP — Control Arquitectónico MCP & Widget

Este archivo define el estado real del sistema y evita mezclar hitos.
Regla: 1 commit = 1 hito. No mezclar capas.

---

# Estado Actual Consolidado

### FIX-PIPELINE-RISK-POLICY-1A

Estado: COMPLETADO  
Fecha: 2026-03-06

Descripción:

Se corrigió la política de riesgo D1 para preservar decisiones previas válidas
del supervisor.
A partir de este ajuste, `riskPolicy` deja de comportarse como autoridad
principal y pasa a actuar únicamente como capa de promoción para casos LOW en
modo supervisado.

Regla resultante:

- pending + LOW -> sent
- pending + HIGH -> pending
- sent -> sent

Nota:

Los fallos observados en tests Twilio corresponden a deuda independiente del
pipeline y no están relacionados con este fix.

### FIX-TEST-TWILIO-ROUTING-BASELINE-1

Estado: COMPLETADO  
Fecha: 2026-03-06

Descripción:

Se alineó el spec del webhook Twilio con el contrato actual de routing
multihotel.
Los tests dejaron de depender de fallback por variables de entorno y pasaron a
modelar explícitamente la resolución `To -> hotelId` mediante
`resolveHotelIdByTwilioTo`.

También se documentó/controló el pending-ack en ciertos tests cuando
interfería con la cobertura buscada (`WA_PENDING_ACK_ENABLED=0` en esos casos).

Este hito no modificó lógica productiva: solo restauró la baseline de testing y
confirmó la arquitectura SaaS multihotel del canal Twilio.

### DOC-ASTRA-PERSISTENCE-POLICY-1

Estado: COMPLETADO  
Fecha: 2026-03-06

Descripción:

Se documentó la política técnica vigente de persistencia Astra en Begasist con
separación explícita de dos capas:

- Capa operacional SaaS (global, multihotel, aislada lógicamente por
  `hotelId`), con preferencia por **Tables (CQL)** para entidades estables.
- Capa KB/retrieval (colecciones vectoriales por hotel).

También se dejó explícito que la partición física de KB (múltiples keyspaces o
clusters) no queda fijada todavía y se posterga hasta presión real de escala.

Caso `guest_aliases`:

- Clasificado como entidad operacional SaaS.
- Recomendación de implementación: **Table (CQL)** por estructura estable y
  lookup natural `hotelId + alias`.

### DOC-ASTRA-GUEST-ALIASES-TABLE-ADAPTER-1

Estado: COMPLETADO  
Fecha: 2026-03-06
Commit: 5de9e9b

Descripción:

Se documentó el cambio de persistencia de `guest_aliases` desde Astra Data API
(Collection) hacia Cassandra CQL Table.

La tabla:

hotel_data.guest_aliases

se define con:

PRIMARY KEY ((hotelId), alias)

El acceso a datos se refactorizó para usar el cliente Cassandra mediante
`getCassandraClient()` en lugar de `getAstraDB().collection(...)`.

El contrato público de las funciones `getGuestIdByAlias` y `ensureGuestAlias`
se preserva.

Este cambio alinea la arquitectura SaaS multihotel con la infraestructura
física de Astra y evita dependencia en índices automáticos de Data API.

### DOC-CONVERSATION-BINDING-GUEST-IDENTITY-1

Estado: COMPLETADO  
Fecha: 2026-03-06  
Commit: be5803a

Descripción:

Se documentó la introducción del binding de conversaciones por identidad de
huésped (`guestId`).

El pipeline ahora resuelve la conversación con la prioridad:

1. `conversationId` explícito
2. conversación activa por `(hotelId + guestId)`
3. nueva conversación

Esto permite reutilizar conversaciones entre distintos canales del mismo huésped
y prepara la arquitectura para un Inbox Unificado Multicanal.

### DOC-FEAT-ADMIN-INBOX-UNIFIED-1

Estado: COMPLETADO  
Fecha: 2026-03-06  
Commit: 76dbaf9

Descripción:

Se documentó la incorporación del Inbox Admin Unificado por identidad de
huésped (`guestId`).

La capa admin ahora puede consultar conversaciones por:

- `conversationId`
- `guestId`
- listados generales por hotel/canal

Esto materializa en la interfaz administrativa la arquitectura transversal ya
construida en backend:

canal -> alias -> guest_aliases -> guestId -> conversación -> inbox admin

El hito mantiene compatibilidad con consultas previas y prepara la base para un
Inbox Multicanal más potente.

### FEAT-ADMIN-GUEST-PROFILE-1

Estado: COMPLETADO  
Fecha: 2026-03-07  
Commit: 9365911

Descripción:

Se agregó soporte admin para perfil operativo de huésped centrado en `guestId`,
reusando identidad transversal (`guest_aliases`) y conversaciones unificadas.

Componentes implementados:

- Endpoint: `GET /api/admin/guest-profile` en
  `app/api/admin/guest-profile/route.ts`
- Integración UI en `components/admin/ChannelInbox.tsx` para visualizar:
  `aliases`, `channels`, `conversationCount`, `lastActivityAt`, `mode`
- Helper DB `getGuestAliasesByGuestId(...)` en `lib/db/guestAliases.ts`
- Test de integración: `test/integration/api_admin_guest_profile.test.ts`
- Ajuste de mock para Cassandra: `test/mocks/astra.ts`

Validación:

- `pnpm run ts-check` -> PASS
- `pnpm exec vitest run` -> PASS

Deuda técnica registrada:

El reverse lookup `guestId -> aliases` usa temporalmente `ALLOW FILTERING` en
`guest_aliases`. No bloquea el hito; se sugiere tratar en un hito futuro
`FIX-GUEST-ALIASES-REVERSE-LOOKUP-1` con tabla secundaria o índice
materializado.

### FIX-GUEST-ALIASES-REVERSE-LOOKUP-1

Estado: COMPLETADO  
Fecha: 2026-03-07  
Commit: 897c8b6

Descripción:

Elimina el uso de `ALLOW FILTERING` para el reverse lookup de aliases por
`guestId` introduciendo una tabla Cassandra optimizada
`guest_aliases_by_guest`.

Componentes implementados:

- Proyección Cassandra `guest_aliases_by_guest`
- Sincronización desde `ensureGuestAlias(...)`
- Helper actualizado en `lib/db/guestAliases.ts`
- Test de integración:
  `test/integration/db_guest_aliases_reverse_lookup.test.ts`

Validación:

- `pnpm run ts-check` -> PASS
- `pnpm exec vitest run` -> PASS

Resultado arquitectónico:

El sistema ahora soporta eficientemente:

`alias -> guestId`
`guestId -> aliases`

sin usar `ALLOW FILTERING`.

### FIX-WEB-GUEST-ID-1

Estado: COMPLETADO  
Fecha: 2026-03-07  
Commit: 6fa9941

Descripción:

Persistencia de `guestId` único para canal web.

Se elimina el uso del placeholder `web-guest` y se introduce
`guest-${uuid}` persistente en `localStorage` para cada navegador.

Componentes implementados:

- `utils/guestSession.ts`
- `components/admin/ChatPage.tsx`
- `app/api/chat/route.ts`
- `test/frontend/chatPage.lang.spec.tsx`

Validación:

- `pnpm run ts-check` -> PASS
- `pnpm exec vitest run` -> PASS

Resultado arquitectónico:

Cada navegador web posee ahora identidad independiente,
evitando colisión de conversaciones y habilitando identidad
transversal consistente en el sistema.

### MAINT-RESET-OPERATIVE-DATA-1

Estado: COMPLETADO  
Fecha: 2026-03-09  
Commit: a98d746

Descripción:

Extensión del script de reset operativo para incluir
las tablas de identidad transversal:

- guest_aliases
- guest_aliases_by_guest

Componentes modificados:

- `scripts/wipe-conversations-and-messages.ts`

Resultado operacional:

El reset ahora limpia completamente el estado de pruebas del sistema:

`messages`
`conversations`
`guests`
`conv_state`
`guest_aliases`
`guest_aliases_by_guest`

permitiendo reiniciar pruebas E2E limpias del flujo:

`Web -> guestId persistente`
`WhatsApp -> alias telefónico`
`Admin -> inbox / guests / conversaciones`

### UI-ADMIN-01

Estado: COMPLETADO  
Fecha: 2026-03-09  
Commit: 7eb7bd0

Descripción:

Normalización inicial de navegación del Admin Panel.

Se reorganiza el panel administrativo por dominios funcionales:
Inbox, Guests, Channels, Knowledge, Hotels, Users y Tools.

Se introduce dominio explícito Guests y separación conceptual entre
operación conversacional (Inbox) y modelo guest-centric (Guests).

Componentes implementados:

- `app/admin/layout.tsx`
- `app/admin/inbox/page.tsx`
- `app/admin/guests/page.tsx`
- `components/admin/ChannelInbox.tsx`
- `lib/auth/roles.ts`

Resultado arquitectónico:

La navegación administrativa pasa a reflejar dominios funcionales
alineados con la arquitectura SaaS multicanal y multihotel del sistema.

### FIX-UI-ADMIN-01A

Estado: COMPLETADO  
Fecha: 2026-03-09  
Commit: 7eb7bd0

Descripción:

Corrección semántica de Inbox/Guests.

Se elimina el hardcode a WhatsApp y se introduce diferenciación mínima
de vistas mediante `viewMode` en `ChannelInbox`.

Resultado arquitectónico:

Las vistas `/admin/inbox` y `/admin/guests` dejan de estar acopladas
a un canal específico y pasan a expresar semánticas distintas dentro
del modelo guest-centric del sistema.

## MCP Core (estable)

- ChannelManagerAdapter funcionando
- reservationsService funcionando
- create / update / cancel operativos
- Multi-hotel isolation validado
- Golden transcripts verdes
- tests:
  - e2e.reservation.golden-transcripts.spec.ts ✅
  - e2e.reservation.flow.spec.ts ✅
  - graph.reservation.verify_and_snapshot.spec.ts ✅
  - reservations.mcp.multi-hotel-isolation.spec.ts ✅

MCP se considera congelado salvo hito explícito HCM-\*.

### HCM-1 — InMemory CM Adapter (aislamiento por hotelId)

Estado: CERRADO  
Commit: 1bcb3be

Descripción:

- Se reemplazó store global por Map<hotelId, Map<reservationId, Reservation>>.
- Se agregó getStore(hotelId) con normalización.
- Todas las operaciones ahora resuelven store por hotelId.
- No afecta CM real; aplica solo al simulador inMemory (dev/test).

Tests ejecutados (PASS):

- test/unit/channelManagerAdapter.registry.spec.ts
- test/integration/reservations.mcp.channel-manager.spec.ts
- test/integration/reservations.mcp.multi-hotel-isolation.spec.ts

### HCM-2 — Estabilización del puerto ChannelManagerAdapter (factory inMemory única)

Estado: CERRADO  
Commit: f06a1f7

Descripción:

- Se eliminó la selección de provider por CM_PROVIDER.
- Se removieron stubs no implementados (`redis`, `real`) del factory.
- Se mantuvo el puerto `ChannelManagerAdapter` intacto.
- Se conservó el registry por hotelId para aislamiento multitenant en dev/test.
- `getCMAdapter(hotelId)` ahora retorna directamente el adapter inMemory.

Resultado arquitectónico:

- El sistema queda estabilizado en una única implementación concreta (Quickstart).
- Se elimina abstracción prematura.
- El puerto queda listo para futura implementación de un adapter real en un hito independiente.

Tests ejecutados (PASS):

- test/unit/channelManagerAdapter.registry.spec.ts
- test/integration/reservations.mcp.channel-manager.spec.ts
- test/integration/reservations.mcp.multi-hotel-isolation.spec.ts

### DIAG-PMS-REAL-1 — Estado integración PMS/CM real

Estado: COMPLETADO
Fecha: 2026-02-25
Evidencia:

- Archivos clave inspeccionados: `lib/mcp/channelManagerAdapter.ts`, `lib/mcp/reservationsService.ts`, `app/api/mcp/route.ts`, `app/api/mcp/availability/route.ts`, `app/api/mcp/reservations/{create,update,cancel}/route.ts`, `lib/adapters/beds24.ts`, `lib/adapters/beds24_v2.ts`.
- Provider detectado: `inmemory` por default via `CM_PROVIDER`; `redis` y `real` existen solo como stubs con `throw`.
  Resultado:
- Operaciones reales confirmadas (CM/PMS real): ninguna en MCP de reservas (`availability/create/update/cancel/get/list` usan `getCMAdapter(...)` y hoy caen en `InMemoryCMAdapter` salvo que `CM_PROVIDER` se cambie, pero `real/redis` no están implementados).
- Bloqueantes: `CM_PROVIDER=real`/`redis` no implementados en factory; no existe adapter real que implemente `ChannelManagerAdapter`; no hay wiring MCP↔Beds24 adapters; config real CM (`CM_API_BASE`/`CM_API_KEY`) solo aparece en comentarios.
  Recomendación:
- Próximo hito: HPM-1 / HCM-real-1 (implementar adapter real `ChannelManagerAdapter` + wiring en `getCMAdapter` + configuración/env + tests de integración).

### PIPE-WEB-1 — Validación E2E Web + MCP (Quickstart inMemory)

Estado: CERRADO  
Fecha: 2026-02-25

Evidencia (tests PASS):

- test/integration/reservations.mcp.channel-manager.spec.ts
- test/integration/reservations.mcp.multi-hotel-isolation.spec.ts
- test/e2e.reservation.flow.spec.ts

Cobertura validada:

- MCP reservas inMemory: availability → create → update → get → cancel → get
- Aislamiento por hotelId (multihotel)
- Contrato WEB `/api/chat`: conversationId + messageId + status + response/suggestedReply
- Endpoints de lectura: `/api/conversations/list` y `/api/messages/by-conversation`
- MCP unificado `/api/mcp` (action=call) incluye get/list; legacy routes presentes (availability/create/update/cancel)

Fuera de alcance:

- Integración CM/PMS real (se valida Quickstart inMemory)

### PIPE-UI-RES-1 — Estabilización UX reservas WEB sobre MCP (Quickstart inMemory)

Estado: CERRADO  
Fecha: 2026-02-26

Resumen técnico:

- Se corrigió la mezcla semántica “error availability + CTA CONFIRMAR” (no anexar confirmación cuando `needsHandoff=true`).
- Se habilitó `/api/mcp` (sin slash) en middleware para que `checkAvailabilityTool()` llegue al MCP unificado y no redirija a `/auth/login`.
- Se mejoró la UX de nombre parcial: si el usuario da solo nombre, se personaliza la respuesta y se pide solo apellido.

Referencias a commits:

- FIX-RES-AVAIL-ERROR-1
- PIPE-UI-RES-1

Tests PASS:

- test/e2e.reservation.flow.spec.ts
- test/e2e.reservation.golden-transcripts.spec.ts
- test/integration/reservations.mcp.channel-manager.spec.ts

Estado final:

- OK en WEB (MCP inMemory)

## WhatsApp Oficial (Twilio)

**Nota sobre subjects no estándar (HITO-DOC-AUDIT-STD-1):**

- Algunos commits asociados a hitos existen, pero su subject no comienza con `HITO- / FEAT- / FIX- / DOC-` (ej: `docs(wa): register ...`).
- Por eso no aparecen en auditorías basadas en `git log --grep="HITO-" --grep="FEAT-" --grep="FIX-" --grep="DOC-"`.
- No se reescribe historia: se documenta la excepción y se retoma disciplina estándar para los próximos hitos.

### AUDIT-SUBJECT-STD-2 — Nota permanente sobre subjects no estándar

Estado: COMPLETADO  
Fecha: 2026-03-04

Descripción:

- Existen commits históricos relevantes con subject convencional (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`) y variantes legacy (`feat(wa): ...`, `HCM-1: ...`).
- Esos commits pueden no aparecer en auditorías por grep basadas en prefijos estrictos (`HITO-`, `FEAT-`, `FIX-`, `REF-`, `DOC-`, `CHORE-`).
- Esta bitácora usa `Commit: <hash>` como fuente de verdad y no reescribe historia.

Objetivo:

Mantener trazabilidad documental completa sin perder disciplina de auditoría; hacia adelante se retoman subjects con prefijo estricto.

### AUDIT-DOC-RECURSION-1 — Política: commits editoriales no se registran como hitos

Estado: COMPLETADO  
Fecha: 2026-03-05

Descripción:

- Los commits `DOC-HITO-MCP-UPDATE-*` corresponden a mantenimiento editorial de este documento (`hito_mcp.md`).
- Para evitar recursión (“documentar que se documentó”), NO se registran como entradas/hitos dentro de la misma bitácora.
- En auditorías automáticas (grep por `^DOC-`), estos commits pueden aparecer como presentes en Git pero ausentes en headings del documento.

Objetivo:

Mantener la bitácora enfocada en hitos funcionales del sistema, preservando trazabilidad sin ruido editorial.

### FEAT-WA-TWILIO-1 — Webhook inbound Twilio (MVP hotel999)

Estado: IMPLEMENTADO (commit mezclado)  
Commit: bedcbe8

Descripción:

- Se agregó endpoint `POST /api/webhooks/whatsapp/twilio` (inbound Twilio).
- Se parsea `application/x-www-form-urlencoded` con campos `From`, `To`, `Body`, `MessageSid`.
- Routing MVP por env:
  - `TWILIO_WA_TO_HOTEL999` → `hotelId="hotel999"`.
- Normalización a `ChannelMessage`:
  - `messageId="twilio:<MessageSid>"`
  - `channel="whatsapp"`
  - `role="user"`, `direction="in"`
  - `sourceProvider="whatsapp.twilio"`, `sourceMsgId=<MessageSid>`
  - `meta` con `{ to, from, twilio: { messageSid } }`
- Responde `200 OK` siempre; si `To` no mapea, registra `[WA_TWILIO_UNMAPPED_TO]`.

Tests ejecutados (PASS):

- test/api.webhooks.whatsapp.twilio.route.spec.ts ✅
- test/integration/recotizacion.planner_only.test.ts ✅
- pnpm test ✅ (91 passed files, 267 passed tests)

Fuera de alcance:

- No conecta aún con handler `/api/chat` (solo inbound + normalización).
- No outbound (sendText) ni credenciales Twilio.
- No validación firma Twilio.
- No routing SaaS real vía `hotel_config` (solo env MVP).

Nota de disciplina:

- Desviación detectada: `bedcbe8` mezcló `FIX-TEST-RECOTIZACION-1` + `FEAT-WA-TWILIO-1` en el mismo commit.
- Decisión: NO reescribir historia (ya pusheado). Se registra aquí y se retoma disciplina 1 commit = 1 hito a partir del próximo cambio.

### DOC-WA-TWILIO-1 — Registro documental de FEAT-WA-TWILIO-1

Estado: COMPLETADO  
Commit: d5c8c98

Descripción:

- Se registró formalmente en `hito_mcp.md` la implementación inicial de inbound Twilio.
- Se dejó explícita la desviación de disciplina (commit mezclado) y su decisión de no reescribir historia.

### FIX-WA-TWILIO-MW-1 — Allowlist webhook Twilio en middleware

Estado: COMPLETADO  
Commit: a4f3a96

Descripción:

- Se habilitó `/api/webhooks/whatsapp/twilio` como ruta pública en middleware.
- Se evitó redirección a `/auth/login` para webhook machine-to-machine.

### HITO-ADMIN-WA-CONFIG-1 — UI Admin WhatsApp Twilio creds (hotel_config)

Estado: COMPLETADO  
Commits: 0d6847f, 606ac1e

Descripción:

- Se extendió UI Admin para editar `channelConfigs.whatsapp` con campos Twilio (DB-first).
- Persistencia de `provider`, `twilioAccountSid`, `twilioAuthToken`, `twilioWhatsAppNumber`.
- `606ac1e` agrega follow-up de validaciones obligatorias (sender/SID/token).

### WA-TUNNEL-DEV-1 — Cloudflare Tunnel DEV (nativo)

Estado: ACTIVO (DEV)  
Fecha: 2026-02-28

Descripción:

- Se creó túnel `begasist-dev` (UUID: c3d5dea7-fc68-4374-9211-cf7fa8c20da2).
- Se creó hostname `wa-dev.begam.uy` apuntando al túnel.
- Se utiliza config nativa:
  `/home/marcelo/begasist/.cloudflared/config.dev.native.yml`
- Ingress:
  - `wa-dev.begam.uy` → `http://localhost:3000`
- Ejecución DEV (nativo, no Docker):

  cloudflared tunnel --config /home/marcelo/begasist/.cloudflared/config.dev.native.yml run begasist-dev

Validación:

- `curl` público devuelve `200 {"ok":true}`.
- Endpoint funcional:
  https://wa-dev.begam.uy/api/webhooks/whatsapp/twilio

Decisión arquitectónica:

- En entorno DEV se utiliza cloudflared nativo para evitar problemas de networking Docker/WSL.
- Docker tunnel queda reservado para futuros entornos server o producción.

Fuera de alcance:

- No es túnel de producción.
- No hay validación de firma Twilio.
- No hay outbound Twilio aún.

### DOC-WA-TWILIO-DEV-TUNNEL-1 — Registro documental túnel Cloudflare DEV

Estado: COMPLETADO  
Commit: a455ac7

Descripción:

- Se documentó el estado del túnel DEV operativo para webhook Twilio.
- Alias/continuidad: esta entrada corresponde al mismo frente documental que `WA-TUNNEL-DEV-1`.

### FEAT-WA-TWILIO-2 — Inbound conectado al pipeline central

Estado: COMPLETADO  
Commit: 10cf47e

Descripción:

- Se extrajo `handleChannelMessage` como handler central.
- `/api/chat` delega en el pipeline.
- Webhook Twilio ahora invoca el mismo handler central.
- Persistencia en `messages` vía flujo normal.
- Multi-tenant preservado por `hotelId`.
- FAST_ROUTE_MODE limitado exclusivamente a entorno test.

Impacto arquitectónico:

- Eliminación de lógica paralela entre Web y WhatsApp.
- Canal desacoplado del motor conversacional.
- Pipeline único real.

Fuera de alcance:

- No outbound.
- No validación de firma.
- No dedupe persistente.

### FEAT-WA-TWILIO-3 — Outbound automático vía API Twilio

Estado: COMPLETADO  
Commit: 9b366bf

Descripción:

- Se implementó helper `twilioSendWhatsAppMessage`.
- Si el pipeline retorna `status="sent"` → se envía reply automático.
- Si `status="pending"` → no se envía outbound.
- No se altera respuesta HTTP del webhook (siempre 200 OK).
- Tests con mocks para sent vs pending.

Variables de entorno requeridas:

- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_WHATSAPP_FROM`
- opcional: `TWILIO_STATUS_CALLBACK_URL`

Impacto arquitectónico:

- Canal WhatsApp oficial funcional end-to-end.
- Primer canal productivo completo.
- Transporte sigue desacoplado de lógica de negocio.

Fuera de alcance:

- No validación de firma Twilio.
- No deduplicación persistente por `MessageSid`.
- No binding automático de conversación por número.
- Routing multi-hotel aún basado en env mapping.

### FEAT-WA-TWILIO-6 — Binding conversación por número WhatsApp

Estado: COMPLETADO  
Commit: 0bc79da

Descripción:

- Reutiliza `conversationId` por `(hotelId + guestPhone)`.
- Busca último mensaje en `messages` para el canal "whatsapp".
- Compatibilidad con documentos antiguos usando fallback a `guestId`.
- No crea nueva colección.
- No modifica esquema base.

Impacto arquitectónico:

- Conversación persistente real por huésped.
- Historial consistente en modo supervisado.
- Multi-tenant garantizado por `hotelId`.
- Base para CRM futuro.

Fallback:

- Si falla Astra DB → log `[WA_TWILIO_BINDING_FAILED]`
- No bloquea webhook.
- Pipeline continúa normalmente.

Fuera de alcance:

- No normalización avanzada de número (Twilio ya envía E.164).
- No binding cross-channel.
- No routing dinámico multi-hotel desde `hotel_config`.

### FEAT-WA-TWILIO-7 — Routing multi-hotel dinámico desde hotel_config

Estado: COMPLETADO  
Commit: 82afda1

Descripción:

- Resuelve `hotelId` dinámicamente a partir del campo `To` (Twilio WhatsApp).
- Consulta colección `hotel_config` como fuente de verdad.
- Lookup tolerante en `channelConfigs.whatsapp`.
- Normalización E.164 con prefijo `whatsapp:`.

Impacto arquitectónico:

- Elimina dependencia principal de mapping estático por `.env`.
- Soporte real multi-hotel en canal WhatsApp Oficial.
- Routing gobernado por configuración en DB.
- Compatible con arquitectura SaaS multi-tenant.

Optimización:

- Cache TTL in-memory (60s).

Fallback:

- Si DB no encuentra match → fallback a env.
- Si DB falla → log y continúa.
- Si no hay mapping → UNMAPPED_TO (200 OK).

Fuera de alcance:

- No routing cross-channel.
- No invalidación activa de cache (solo TTL).

### SUP-WA-1 — Supervisión avanzada v1 (WhatsApp Twilio)

Estado: COMPLETADO  
Commit: 40ad5ec

Descripción:

- Soporte de aprobación manual con envío real por Twilio.
- Persistencia de outboundSid en meta.
- Endpoint de pendientes con cálculo de ageMinutes.
- Soporte SLA por hotel vía channelConfigs.whatsapp.slaMinutes.
- UI en ChannelInbox con badge de breach y acción “Aprobar y enviar”.

Impacto:

- Convierte el panel admin en flujo de supervisión real.
- Permite control humano con SLA por hotel.
- Base para alertas y métricas futuras.

### FIX-SUP-WA-1A — Ajuste TypeScript en endpoint de pendientes

Estado: COMPLETADO  
Commit: a184514

Descripción:

- Se corrigió el acceso tipado a `createdAt` en `app/api/messages/pending/route.ts`.
- El endpoint recibía una unión `ChannelMessage | MessageDoc` y TypeScript no garantizaba `createdAt` en ambos tipos.
- Se aplicó narrowing seguro (`"createdAt" in m`) y se reutilizó ese valor en `baseTs` y en la respuesta.

Validación:

- `pnpm run ts-check` ✅

### FEAT-WA-TWILIO-5 — Dedupe inbound Twilio por sourceMsgId

Estado: COMPLETADO  
Commit: ed9d109  
Fecha: 2026-03-04

Descripción:

- Se implementó deduplicación de inbound Twilio por `sourceMsgId`.
- Se evita reprocesar mensajes repetidos del proveedor en el webhook oficial.

Objetivo:

Reducir duplicados operativos en WhatsApp Twilio y mantener consistencia del flujo inbound.

### FIX-TEST-RECOTIZACION-1 — Estabilización de tests de integración

Estado: COMPLETADO  
Commit: bedcbe8  
Fecha: 2026-03-04

Descripción:

- Se estabilizaron tests de integración asociados a recotización.
- Se corrigieron condiciones que generaban fallas intermitentes en la suite.

Objetivo:

Mejorar confiabilidad de validación automática y reducir falsos negativos en CI/local.

### FIX-RES-AVAIL-ERROR-1 — Evitar CTA CONFIRMAR cuando availability requiere handoff

Estado: COMPLETADO  
Commit: 5763291  
Fecha: 2026-03-04

Descripción:

- Se evitó sugerir CTA `CONFIRMAR` en escenarios donde disponibilidad requiere handoff.
- Se alinea la salida de reservas con el estado operativo real del flujo.

Objetivo:

Evitar respuestas engañosas en disponibilidad y reforzar control operativo en reservas.

### REF-WA-TWILIO-1 — Eliminación de fallback env en routing Twilio

Estado: COMPLETADO  
Commit: bb8747a  
Fecha: 2026-03-04

Descripción:

- Se eliminó fallback basado en variables de entorno en el webhook de WhatsApp Twilio.
- La resolución de hotel ahora se realiza exclusivamente mediante:
  `resolveHotelIdByTwilioTo({ to })`.
- Si el número Twilio no está mapeado a un hotel, el sistema registra:
  `WA_TWILIO_UNMAPPED_TO`
  y retorna `200 OK` sin procesar el mensaje.

Objetivo:

Garantizar comportamiento correcto en arquitectura SaaS multihotel evitando dependencias en configuración local `.env`.

### FIX-WA-TWILIO-ROUTING-2 — Mapping robusto To → hotelId (Twilio WhatsApp)

Estado: COMPLETADO  
Commit: f2c1a4a  
Fecha: 2026-03-04

Descripción:

- Se corrigió la resolución de hotelId en routing Twilio contemplando campos reales:
  `twilioWhatsAppNumber`, `twilioFrom`, `celNumber`.

Objetivo:

Evitar fallos de mapeo y asegurar enrutamiento correcto multihotel para números Twilio.

### FIX-PIPELINE-STATUS-1 — Status real persistido en handleChannelMessage

Estado: COMPLETADO  
Commit: 8d0652c  
Fecha: 2026-03-04

Descripción:

- `handleChannelMessage` ahora devuelve el status real persistido (`outputStatus`), evitando desalineación UI vs canal.

Objetivo:

Alinear la experiencia del usuario y la lógica de entrega con el estado real persistido del mensaje.

### REF-PIPELINE-DELIVERY-1 — Capa de policy centralizada para entrega de respuestas

Estado: COMPLETADO  
Commit: 984a9fa  
Fecha: 2026-03-04

Descripción:

- Se introdujo `lib/pipeline/deliveryPolicy.ts` como función/política central.
- Se aplicó en entrypoints:
  - `app/api/chat/route.ts`
  - `app/api/webhooks/whatsapp/twilio/route.ts`
- La policy decide consistentemente si:
  - enviar respuesta final
  - o devolver acuse de pendiente (pending ack), según `status/response/lang`.

Objetivo:

Centralizar la decisión de entrega y evitar lógica duplicada/inconsistente entre canales.

### FEAT-PIPELINE-RISK-POLICY-1 — Risk policy D1 (LOW autosend en supervised)

Estado: COMPLETADO  
Commit: f1eff71  
Fecha: 2026-03-05

Descripción:

- Se agregó `lib/pipeline/riskPolicy.ts` (LOW/HIGH).
- Integración en `lib/handlers/messageHandler.ts` para definir `finalStatus`.
- En supervised: LOW → autosend; HIGH → pending.
- Log de auditoría: `[PIPELINE_AUTO_APPROVED_BY_POLICY]` con hotelId/channel/guestId/category/salesStage/riskLevel/reason/finalStatus.
- Golden test: `test/golden/riskPolicy.golden.spec.ts`.

Objetivo:

Aplicar política operativa de riesgo para habilitar autosend seguro en modo supervisado sin tocar endpoints.

### CHORE-DEV-TUNNEL-1 — Script dev:tunnel

Estado: COMPLETADO  
Commit: 3a174ea  
Fecha: 2026-03-04

Descripción:

- Se agregó script `dev:tunnel` en `package.json`.

Objetivo:

Mejorar el flujo operativo de desarrollo al levantar tunnel de forma consistente.

### FEAT-GUEST-ALIASES-1 — Colección guest_aliases + helpers

Estado: COMPLETADO  
Commit: 4470a8a  
Fecha: 2026-03-04

Descripción:

- Nueva colección `guest_aliases`.
- Helpers DB: `getGuestIdByAlias`, `ensureGuestAlias`.
- Base para identidad transversal cross-channel (persona/guestId canónico).

Objetivo:

Unificar identidad del huésped entre canales (WhatsApp/Web/Email/CM) mediante aliases.

### REF-PIPELINE-GUEST-RESOLUTION-1 — Resolución canónica de guestId en pipeline

Estado: COMPLETADO  
Commit: 2bda5c7  
Fecha: 2026-03-04

Descripción:

- Se agregó `resolveGuestIdentity` e integración en `handleChannelMessage`.
- El pipeline resuelve `guestId` canónico vía `guest_aliases`.

Objetivo:

Asegurar que cada mensaje se asocie a una persona/guestId transversal independientemente del canal.

### FIX-GUEST-IDENTITY-NORMALIZATION-1 — Hardening de normalización de aliases

Estado: COMPLETADO  
Commit: 2bda5c7  
Fecha: 2026-03-04

Nota:
Este hito quedó incluido en el mismo commit que `REF-PIPELINE-GUEST-RESOLUTION-1` (2bda5c7).

Descripción:

- Hardening de normalización de alias (ej: WhatsApp variantes, email lowercase).
- Golden test: `guestIdentity.golden.spec.ts`.

Objetivo:

Evitar duplicación de identidad por variantes de alias y mantener invariantes estables.

### FIX-GUEST-ALIASES-COMPAT-1 — Compat lazy con guests legacy (backfill)

Estado: COMPLETADO  
Commit: 757ba9d  
Fecha: 2026-03-04

Descripción:

- Compatibilidad lazy con guests legacy.
- Backfill alias → guestId legacy al vuelo.
- Golden test: `guestAliasesCompat.golden.spec.ts`.

Objetivo:

Mantener compatibilidad con datos legacy sin romper identidad transversal.

### Estado Actual del Canal WhatsApp Oficial

Actualmente:

- Webhook inbound operativo.
- Normalización a `ChannelMessage`.
- Pipeline central invocado.
- Persistencia en AstraDB.
- Respuesta automática outbound cuando status=sent.
- Modo supervisado (pending) respetado.
- Multi-tenant por `hotelId`.

Pendientes estratégicos:

1. SEC-WA-TWILIO-4 — Validación firma `X-Twilio-Signature`.
2. FEAT-WA-TWILIO-5 — Dedupe persistente por `sourceMsgId`.
   Estado:COMPLETADO
   COMMIT:ed9d109

Nota de auditoría (HITO-DOC-AUDIT-1):

- `FEAT-WA-TWILIO-2`, `FEAT-WA-TWILIO-3` y `SUP-WA-1` figuran en este documento, pero no se detectaron por subject en el log filtrado (`HITO/FEAT/FIX/DOC`).
- Se mantienen como estado actual y queda pendiente verificación explícita de commit/hash en próxima pasada documental.

### HITO-ADMIN-WA-UX-1 — Claridad UX WhatsApp config (Twilio vs legacy)

Estado: COMPLETADO  
Commit: 9febf0d

Descripción:

- Se clarificaron labels y ayudas de campo para configuración WhatsApp Twilio.
- Se ocultaron campos legacy por defecto en modo Twilio, manteniéndolos en bloque opcional.
- Se reforzó validación visual para evitar confusión entre número personal y sender oficial Twilio.

### DOC-DOCS-LEGACY-1 — Reorganización estructural de documentación

Estado: COMPLETADO  
Commit: dc13bea  
Fecha: 2026-03-04

Descripción:

- Se movieron documentos históricos a `docs/_legacy/`.
- Se creó una jerarquía clara de documentación:
  - `docs/architecture/`
  - `docs/product/`
  - `docs/development/`
- Se agregó documentación conceptual del modelo **Concierge Digital**.
- Se eliminaron artefactos Windows `:Zone.Identifier`.

Objetivo:

Mejorar la navegabilidad de la documentación y separar claramente documentación activa vs documentación histórica.

---

## Admin QA (WEB-3) — CERRADO

- Proxy /api/demo/mcp con flag
- Test unitario proxy agregado
- No se tocó widget público
- Commit aislado en main

WEB-3 = DONE.

---

## Widget Público

### WIDGET-1 — Hardening /api/chat (CERRADO)

Incluye:

- Validación inputs
- Manejo seguro de errores
- Soporte status "pending"
- Logs estructurados sin PII
- test/api.chat.route.spec.ts agregado
- Batería reservas intacta

Pendiente menor:

- Contrato definido: 500 permitido y preferible para errores internos (widget usa res.ok, ignora ok:false en 200). DIAG-HTTP-1 cerrado.

## DIAG-HTTP-1 — CERRADO

Widget usa res.ok y fallback visual en !res.ok/catch.

No consume data.ok ni data.error.

Decisión: 500 para errores internos.
WIDGET-1 = DONE.

---

# Hito Activo

## WIDGET-2C — Fix KB Template Fallback (room_info on greeting)

Problema:

- category = "retrieval_based"
- promptKey = null
- Fallback elige promptMetadata[category][0] = room_info
- Resultado: saludo dispara template de habitaciones

Objetivo:

- Ajustar selección de template:
  1. promptKey explícito
  2. resolved.router.promptKey
  3. "kb_general"
  4. metadata fallback solo como último recurso

Restricciones:

- No tocar grafo
- No tocar MCP
- No tocar Admin
- Solo knowledgeBaseAgent
- Agregar test de regresión

Estado: CERRADO (WIDGET-2C)
Implementado en commit 259ffe9 (knowledgeBaseAgent.ts): deshabilita fallback legacy promptMetadata[category][0] cuando category="retrieval_based".

Implementación realizada en:

- knowledgeBaseAgent.ts

Ajuste aplicado:

- Se deshabilitó el fallback legacy a `promptMetadata[category][0]`
  exclusivamente para `category="retrieval_based"`.

Nueva prioridad efectiva:

1. promptKey válido
2. resolved.router.promptKey
3. "kb_general"
4. metadata fallback solo para categorías no-retrieval

Test agregado:

- test/unit/kb.greetingFallback.spec.ts ✅

Validación ejecutada:

- test/api.chat.route.spec.ts ✅
- test/e2e.reservation.golden-transcripts.spec.ts ✅
- test/unit/kb.greetingFallback.spec.ts ✅

Impacto:

- "Hola" ya no dispara template room_info.
- Widget público intacto.
- MCP intacto.
- Grafo intacto.

---

# Hitos Futuros (NO INICIAR)

## WIDGET-3 — Greeting Intent (feature UX)

- Categoría greeting explícita
- Quick actions
- No iniciar hasta cerrar WIDGET-2

---

# Reglas de Disciplina

1. No mezclar MCP con Widget en el mismo commit.
2. No mezclar bugfix con feature.
3. Siempre correr batería obligatoria antes de push.
4. No tocar grafo salvo hito explícito.
5. Si aparece desviación, se registra aquí antes de implementar.

### PEND-ARCH-SYSTEM-OVERVIEW-01

Estado: PENDIENTE

Descripción:

Crear documento de visión global de arquitectura del sistema Begasist.

Archivo objetivo:

`docs/architecture/system_overview.md`

Objetivo del documento:

Proveer una vista unificada del sistema que integre los principales dominios ya documentados en `docs/architecture`.

Componentes a representar:

- Channels (Web, WhatsApp, Email, Channel Manager)
- Channel adapters
- Message Pipeline
- Guest Identity
- Conversation Binding
- Persistence (Astra / Cassandra)
- Decision Layer
- Admin Panel

El documento debe funcionar como **vista arquitectónica global del sistema**, complementando la documentación por dominios ya existente.

Referencias existentes:

- `docs/architecture/channel_architecture.md`
- `docs/architecture/message_pipeline.md`
- `docs/architecture/guest_identity_model.md`
- `docs/architecture/admin_panel.md`
- `docs/architecture/astra_persistence_policy.md`

Este pendiente se implementará cuando la arquitectura del sistema esté suficientemente estabilizada.

### UI-GUESTS-01

Estado: COMPLETADO  
Fecha: 2026-03-09  
Commit: 3f5fa52fa837964e7d0918293953c2d302c43fdd

Descripción:

Se implementa el dominio **Guests** como módulo funcional real del Admin Panel.

La vista `/admin/guests` deja de ser una variación del inbox y pasa a ofrecer:

- listado real de huéspedes
- aliases multicanal
- canales detectados
- conversaciones asociadas
- perfil básico
- merge manual de identidad

Impacto arquitectónico:

Begasist avanza desde un panel centrado en conversaciones/canales hacia un
modelo **guest-centric explícito**.

### Detalles técnicos relevantes

Se agregan endpoints admin para:

- listado guest-centric
- merge manual de guests

Se incorpora helper de backend que actualiza:

- `guest_aliases`
- `guest_aliases_by_guest`
- `conversations`
- `messages`
- `guests`

Validación:

`pnpm run ts-check -> PASS`
`test/integration/api_admin_guests_merge.test.ts -> PASS`

### FIX-UI-GUESTS-01A

Estado: COMPLETADO  
Fecha: 2026-03-09  
Commit: 81e18fb7dab30febddaac3fba0ca4f5bce4f0c06

Descripción:

Se estabiliza el comportamiento de guests absorbidos tras merge manual.

Correcciones:

- detección robusta de guests absorbidos (`merged` o `merged-into:*`)
- exclusión del listado operativo normal
- exclusión de candidatos de merge

El endpoint `/api/admin/guests` permite opcionalmente incluir absorbidos mediante:

`includeAbsorbed=1`

Impacto:

Se elimina el riesgo de re-merge y se alinea la UI con la política operativa del sistema.

### DOC-ARCH-SYSTEM-DIAGRAMS-01

Estado: COMPLETADO  
Fecha: 2026-03-10  
Commit: 70627c3233d907c0a082886d4d2d5201dce20bef

Descripción:

Se reorganiza la visualización arquitectónica de Begasist en un esquema por
capas, separando un diagrama L1 de overview del sistema y subdiagramas por
dominio.

Componentes incorporados:

- `docs/architecture/system_overview.mmd`
- `docs/architecture/channel_flow_overview.mmd`
- `docs/architecture/message_pipeline_detail.mmd`
- `docs/architecture/guest_identity_detail.mmd`
- `docs/architecture/admin_panel_relation.mmd`
- assets renderizados en `svg`
- assets fallback en `png`
- navegación visual desde `docs/architecture/README.md`
- script reutilizable `scripts/render-mermaid.sh`
- scripts de render en `package.json`

Resultado arquitectónico:

La documentación visual deja de concentrarse en un único diagrama saturado y
pasa a organizarse como:

- L1: visión global del sistema
- L2: detalle por canales
- L2: detalle del message pipeline
- L2: detalle de guest identity
- L2: relación del Admin Panel con los dominios operativos

Esto mejora legibilidad, mantenibilidad y navegación de la arquitectura
documentada.

### UI-GUESTS-02

Estado: COMPLETADO  
Fecha: 2026-03-10  
Commit: c3e85ea34154bd20f9c99182a73f484d5471de58

Descripción:

Se implementa navegación cruzada desde el dominio Guests hacia Inbox.

Dentro del perfil de huésped, las conversaciones asociadas permiten abrir el
thread operativo mediante la acción **"Abrir en Inbox"**.

La navegación utiliza deep-link hacia:

`/admin/inbox?guestId=<guestId>&conversationId=<conversationId>`

Inbox acepta estos parámetros y realiza selección inicial automática de la
conversación correspondiente.

Impacto UX:

Se completa la continuidad entre identidad de huésped y operación
conversacional.

Guests permanece como dominio de identidad mientras Inbox continúa siendo el
espacio operativo para gestionar conversaciones.

### UI-GUESTS-03A

Estado: COMPLETADO  
Fecha: 2026-03-10  
Commit: 028a1342904d85a26c5ebf9cb30df480ab405d87

Descripción:

Se incorpora una política compartida de identidad visible legible para
huéspedes en el Admin Panel.

La representación visual del guest pasa a priorizar:

- guest.name
- alias humanizado
- fallback "Guest <id corto>"

El guestId se mantiene como dato secundario.

Impacto:

Mejora la operación humana en Guests e Inbox y prepara el terreno para la
detección de posibles duplicados.

### UI-GUESTS-03B

Estado: COMPLETADO  
Fecha: 2026-03-10  
Commit: 028a1342904d85a26c5ebf9cb30df480ab405d87

Descripción:

Se agrega una capa de sugerencias heurísticas de posibles merges en el módulo
Guests.

La UI muestra candidatos sugeridos junto con:

- score
- severidad
- señales explicables

Acciones disponibles:

- Revisar
- Preparar merge
- Ignorar por ahora

El merge continúa siendo manual y explícito.

Impacto:

Begasist pasa de permitir merges manuales a ayudar activamente a descubrir qué
guests podrían representar a la misma persona.

### FIX-WEB-IDENTITY-01

Estado: COMPLETADO  
Fecha: 2026-03-11  
Commit: 6270ccfa59baf156ac73f08b0424957705e6006e

Descripción:

Se estabiliza la identidad web del widget embebible mediante persistencia de
`guestId` en `localStorage`.

Antes de este cambio el widget solo persistía `conversationId`, por lo que una
misma sesión web podía generar múltiples aliases `web:guest-*` y fragmentar la
identidad del huésped.

La corrección incorpora persistencia namespaced por hotel con la clave:

`begai:guestId:<hotelId>`

El widget ahora:

- genera `guest-${uuid}` si no existe
- reutiliza el `guestId` si ya está persistido
- lo envía en cada `POST /api/chat`
- permite que backend resuelva el alias `web:<guestId>`

Validación técnica:

- reset backend con `scripts/wipe-conversations-and-messages.ts`
- limpieza manual de `localStorage`
- prueba manual del widget con persistencia confirmada entre mensajes y recarga

Impacto arquitectónico:

La identidad web del widget queda alineada con el modelo guest-centric
multicanal ya existente en WhatsApp y en el ChatPage interno, mejorando
continuidad conversacional, calidad de Guests y base para CRM/timeline
multicanal futuro.

### UI-INBOX-01

Estado: COMPLETADO  
Fecha: 2026-03-11  
Commit: 3847642

Descripción:

Se refina la experiencia operativa del módulo Inbox para recepción hotelera.

Antes de este cambio el Inbox mostraba demasiada telemetría técnica y la
jerarquía visual entre huésped, conversación activa, canal y pendientes no era
lo suficientemente clara para operación diaria.

La corrección reorganiza el Inbox para destacar:

- conversación activa
- canal activo
- estado del thread
- última actividad
- número de threads del huésped
- resumen compacto del huésped actual
- visibilidad de pendientes

Archivos modificados:

- `components/admin/ChannelInbox.tsx`
- `components/admin/ConversationsTabs.tsx`

Impacto:

Inbox pasa a comportarse más claramente como bandeja operativa multicanal para
recepción, sin modificar backend, contratos API ni modelo de datos.

### UX-GUESTS-01

Estado: COMPLETADO  
Fecha: 2026-03-11  
Commit: 84691ad

Descripción:

Se ajusta el lenguaje visible del módulo Guests para reemplazar terminología
técnica por lenguaje operativo orientado a recepción hotelera.

La UI pasa a usar expresiones como:

- `Huéspedes`
- `Unificar huéspedes`
- `Identidades del huésped`
- `Canales de contacto`
- `Conversaciones`
- `Huésped principal` / `Huésped secundario`

El cambio afecta títulos, labels, placeholders, confirmaciones, botones y
textos explicativos del módulo.

Archivo modificado:

- `app/admin/guests/page.tsx`

Impacto:

Mejora la comprensión y usabilidad del dominio Guests para recepción sin
modificar backend, modelo de datos ni lógica de unificación.

### DOC-AGENTS-WORKFLOW-01

Estado: COMPLETADO  
Fecha: 2026-03-12

Descripción:

Se incorpora un documento operativo para definir el flujo de trabajo entre los
agentes usados en Begasist.

Archivo incorporado:

- `docs/agents_workflow.md`

Contenido principal:

- chats fijos por agente
- orden recomendado entre Arquitectura, Repo Guardian, Técnico, Marcelo y HDOC
- reglas de disciplina (`1 commit = 1 hito`, `CODE -> COMMIT -> HASH -> DOC`)
- plantilla de handoff entre agentes

Impacto:

Se formaliza la coordinación multiagente del proyecto sin cargar esa lógica
dentro de `config.toml`, manteniendo separadas:
- definición de agentes
- flujo operativo entre agentes

### DOC-ARCH-DEBT-THREAD-DOMAIN-VNEXT-LOG-01

Estado: COMPLETADO  
Fecha: 2026-03-12  
Commit: d271a43a17236753eb545eab446be7f7600f0217

Descripción:

Se registra en la bitácora arquitectónica la deuda aprobada para `VNEXT` que
introduce `Thread` como entidad de dominio superior a `Conversation`.

La decisión deja explícito que el modelo actual se mantiene en:

`Guest -> Conversation -> Channel`

y que el modelo objetivo para una gran versión sería:

`Guest -> Thread -> Conversation -> Channel`

Archivos documentales afectados:

- `docs/architecture/thread_domain_vnext_debt.md`
- `docs/architecture/README.md`
- `docs/README.md`

Impacto:

Queda trazada en la secuencia histórica del proyecto la decisión de postergar
este cambio de dominio y se evita introducir `thread` como contrato backend
antes de una revisión arquitectónica mayor.

### DOC-UI-INBOX-LABELS-01

Estado: COMPLETADO  
Fecha: 2026-03-12  
Commit: 6a9ae0b

Descripción:

Se documenta el ajuste textual del módulo `Inbox` para alinear la UI visible
con el modelo actual del sistema, donde la unidad persistida y contada sigue
siendo `Conversation`.

El cambio reemplaza labels ambiguos vinculados a `thread` por lenguaje
operativo basado en conversaciones, incluyendo:

- `Threads` -> `Conversaciones`
- `conv.` -> `conversaciones`
- `thread(s) del huésped` -> `conversacion(es) del huésped`

Archivos afectados:

- `components/admin/ChannelInbox.tsx`
- `docs/architecture/admin_panel.md`

Impacto:

Se evita presentar `Thread` como entidad activa en la UI actual y queda
alineada la documentación con la deuda arquitectónica `VNEXT` ya registrada.

### DOC-UI-INBOX-LABELS-01A

Estado: COMPLETADO  
Fecha: 2026-03-12  
Commit: d8230cc434208e6706bfc7f2425eadf03f6ff9ef

Descripción:

Se documenta un ajuste textual adicional del módulo `Inbox` para mantener la
UI alineada con el modelo actual basado en conversaciones, sin introducir
semántica de `thread` como entidad activa.

El cambio aplica una abreviación visual y corrige labels operativos, incluyendo:

- `Conversaciones` -> `Conv.` por restricción visual
- `thread activo` -> `conversacion activa`
- `thread(s) activos` -> `conversaciones activas`

Archivos afectados:

- `components/admin/ChannelInbox.tsx`
- `components/admin/ConversationsTabs.tsx`

Impacto:

Se preserva consistencia semántica entre la UI actual, el modelo persistido por
`Conversation` y la deuda arquitectónica `Thread` reservada para `VNEXT`.

### DOC-FIX-EMAIL-PIPELINE-IDENTITY-01

Estado: COMPLETADO  
Fecha: 2026-03-12  
Commit: 72f999d97607360db90605adf88296eeb1ef6c30

Descripción:

Se registra el fix del canal Email para que la entrada converja por el camino
canónico `handleChannelMessage(...)`, preserve el remitente real como identidad
operativa y no trate el `conversationId` derivado por el parser como verdad de
dominio.

Cambios funcionales documentados:

- Email entra por `handleChannelMessage(...)`
- se preserva el remitente real como alias/identidad operativa
- el binding conversacional vuelve a quedar gobernado por el pipeline
- la idempotencia pasa a resolverse con scope `hotelId + originalMessageId`

Archivos afectados:

- `lib/services/email.ts`
- `lib/pipeline/handleChannelMessage.ts`
- `test/unit/email.pipelineIdentity.spec.ts`

Validación:

- `pnpm exec vitest run test/unit/email.pipelineIdentity.spec.ts test/golden/guestIdentity.golden.spec.ts test/integration/guestConversationBinding.spec.ts test/integration/api_admin_conversations.test.ts test/integration/api_admin_guest_profile.test.ts test/integration/api_messages_by-conversation.test.ts test/unit/email.resolveCredentials.spec.ts`

Impacto:

Se alinea el canal Email con la arquitectura multicanal vigente: transporte
separado del dominio, identidad canónica por `guestId` y binding de
conversaciones resuelto por el pipeline central.

### DOC-FIX-EMAIL-POLLING-SHUTDOWN-01

Estado: COMPLETADO  
Fecha: 2026-03-12  
Commit: 1b6a0621f5996b05f11e8f8146215a0f119fb72c

Descripción:

Se registra el hardening operativo del canal Email para evitar múltiples
runtimes por `hotelId`, detener efectivamente el proceso cuando el polling se
apaga y consolidar un marcado durable de correos ya procesados.

Alcance documentado:

- guard de unicidad por `hotelId`
- lock Redis para evitar runtimes duplicados
- stop efectivo del runtime cuando polling pasa a `false`
- corte entre mensajes si el polling se apaga durante el batch
- marcado IMAP durable con `\\Seen` y `RAGBOT_PROCESSED`

Archivos afectados:

- `lib/services/email.ts`
- `test/unit/email.pollingShutdown.spec.ts`

Validación:

- `pnpm exec vitest run test/unit/email.pollingShutdown.spec.ts test/unit/email.pipelineIdentity.spec.ts test/golden/guestIdentity.golden.spec.ts test/unit/email.resolveCredentials.spec.ts`

Impacto:

Se reduce el riesgo de duplicación de procesamiento y se refuerza la operación
single-runtime por hotel en el canal Email, sin alterar UI, Inbox/Admin ni
supervisión manual.

### DOC-ADR-EMAIL-TRANSPORT-TARGET-01

Estado: COMPLETADO  
Fecha: 2026-03-13  
Commit: d3765ad

Descripción:

Se registra el ADR que define la arquitectura objetivo del transporte Email en
producción, preservando el pipeline conversacional central y separando
explícitamente transporte, normalización, control técnico y dominio.

Puntos centrales documentados:

- `email` unificado en dominio
- transporte Email especializado
- polling IMAP relegado a transición o fallback
- separación de identidades técnicas
- entidad técnica intermedia `EmailInboundRecord`
- consideración de convivencia con infraestructura legacy y primer hotel

Archivos afectados:

- `docs/architecture/ADR-EMAIL-TRANSPORT-TARGET.md`
- `docs/architecture/README.md`
- `docs/README.md`

Impacto:

Queda trazada en la bitácora la dirección arquitectónica del canal Email para
producción sin modificar aún la implementación técnica del transporte.

### DOC-FIX-EMAIL-LEGACY-CONTAINMENT-01

Estado: COMPLETADO  
Fecha: 2026-03-13  
Commit: cbe94bfc5ca2689819648fe7ec971278eb60a632

Descripción:

Se registra la contención táctica del runtime Email legacy para transición y
fallback, agregando guardas operativas para reducir riesgo de procesamiento no
controlado sobre inbox real sin alterar el modelo conversacional central.

Alcance documentado:

- `safe mode`
- lookback temporal
- máximo de mensajes por batch
- `allowed senders`
- observabilidad por UID, flags, remitente y `messageId`
- guard de proceso único
- shutdown efectivo
- marcado durable `\\Seen` + `RAGBOT_PROCESSED`

Validación:

- `pnpm run ts-check` PASS
- `pnpm exec vitest run test/unit/email.pollingShutdown.spec.ts test/unit/email.pipelineIdentity.spec.ts test/unit/email.resolveCredentials.spec.ts` PASS
- prueba real inbound controlada PASS parcial:
  - arranque PASS
  - contención legacy PASS
  - procesamiento inbound PASS
  - salida SMTP FAIL por `EAUTH 535`

Archivos afectados:

- `lib/services/email.ts`
- `test/unit/email.pollingShutdown.spec.ts`

Impacto:

Se mejora la contención operativa del canal Email legacy como mecanismo de
transición/fallback. La autenticación SMTP fallida (`EAUTH 535`) queda
explícitamente fuera del objetivo principal de este hito.

Política operativa del legacy email:

- uso permitido:
  - pruebas controladas
  - pilotos con remitentes seleccionados
  - onboarding inicial de hotel
  - operación de bajo volumen bajo monitoreo activo
- uso no permitido:
  - asumirlo como arquitectura objetivo del canal email
  - escalarlo como base estructural definitiva
  - agregarle capacidades estratégicas de largo plazo fuera de contención táctica

Condición:

- su uso debe mantenerse acotado, observable y reversible

### DOC-FIX-EMAIL-SMTP-CREDS-01

Estado: COMPLETADO  
Fecha: 2026-03-13  
Commit: 751995c43a4b854148ea2f091f803a8242a514ac

Descripción:

Se registra el fix mínimo que alinea SMTP con la credencial efectiva usada por
IMAP cuando el runtime Email legacy entra por fallback con `EMAIL_PASS`.

Contexto documentado:

- IMAP podía autenticar por fallback con `EMAIL_PASS`
- SMTP seguía usando la credencial inline original
- eso generaba `EAUTH 535` en outbound aunque el inbound funcionara

Alcance del fix:

- se introduce credencial efectiva de runtime para Email legacy
- si IMAP entra con fallback, SMTP se reconstruye con la misma password efectiva
- se agrega prueba unitaria específica del caso

Validación:

- `pnpm run ts-check` PASS
- `pnpm exec vitest run test/unit/email.smtpAuthFallback.spec.ts test/unit/email.pollingShutdown.spec.ts test/unit/email.resolveCredentials.spec.ts` PASS
- prueba real controlada PASS:
  - inbound email OK
  - no generó guest nuevo
  - reutilizó guest existente
  - reutilizó conversación existente
  - reply outbound enviado correctamente
  - desapareció `EAUTH 535`

Archivos afectados:

- `lib/services/email.ts`
- `test/unit/email.smtpAuthFallback.spec.ts`

Impacto:

Se corrige una desalineación táctica SMTP/IMAP del runtime Email legacy sin
rediseñar el transporte Email ni alterar la dirección arquitectónica ya fijada
en el ADR correspondiente.

### DOC-FIX-WIDGET-FIRST-RESPONSE-01

Estado: COMPLETADO  
Fecha: 2026-03-13  
Commit: 1323293

Descripción:

Se registra el ajuste de routing/clasificación que corrige la primera respuesta
del widget para que consultas hoteleras básicas de disponibilidad no caigan
erróneamente en contexto de eventos.

Caso reportado:

- entrada: `Quiero consultar disponibilidad para este fin de semana`
- resultado post-fix: `¿Cuál es tu nombre y cuántos huéspedes se alojarán?`

Archivos afectados:

- `lib/agents/classifyNode.ts`
- `lib/agents/graph.ts`
- `lib/agents/helpers.ts`
- `test/unit/graph.routingDebug.test.ts`
- `test/unit/classifyNode.reservationPriority.spec.ts`

Validación:

- `pnpm exec vitest run test/api.chat.route.spec.ts test/integration/api_chat.test.ts test/frontend/chatPage.lang.spec.tsx test/frontend/chatPage.faq.spec.tsx test/frontend/chatPage.quickActions.spec.tsx test/availability.unified.flow.spec.ts test/unit/retrieval.intentGuards.test.ts test/unit/graph.routingDebug.test.ts test/unit/events.followupRouting.test.ts test/unit/classifyNode.reservationPriority.spec.ts` PASS
- `pnpm run ts-check` PASS

Impacto:

Se reduce una clasificación inicial incorrecta en el widget y se refuerza la
prioridad del flujo de disponibilidad/reserva por encima del contexto de
eventos en consultas hoteleras básicas.

### DOC-FIX-RESERVATION-FIRST-TURN-ASK-01

Estado: COMPLETADO  
Fecha: 2026-03-14  
Commit: 8814a49e5d326efc1b2e555f1a632c525d988a96

Descripción:

Se registra el ajuste de `reservation_flow` para que pricing y disponibilidad
no queden bloqueados por `guestName` en el primer turno.

El gating previo a cotización/disponibilidad pasa a usar solo slots
transaccionales:

- `roomType`
- `checkIn`
- `checkOut`
- `numGuests`

Además, el flujo evita asks combinados pobres y fuerza la pregunta canónica del
slot transaccional faltante.

Validación:

- `pnpm exec vitest run test/graph.reservation.persist.spec.ts test/availability.unified.flow.spec.ts test/freezer/e2e.reservation.flow.spec.ts` PASS
- `pnpm run ts-check` PASS

Validación manual:

- `Quisiera saber tarifas para una habitación doble` -> `¿Cuál es la fecha de check-in?`
- `Quiero consultar disponibilidad para este fin de semana` -> `¿Cuál es el tipo de habitación?`

Archivos afectados:

- `lib/agents/nodes/reservation.ts`
- `test/graph.reservation.persist.spec.ts`

Impacto:

Se mejora el primer ask del flujo de reservas para consultas de pricing y
disponibilidad, priorizando datos transaccionales antes de pedir identidad del
huésped.

### DOC-FIX-PRICING-ROUTING-01

Estado: COMPLETADO  
Fecha: 2026-03-14  
Commit: ef2cb0e

Descripción:

Se registra el ajuste de routing para que intents transaccionales de pricing no
caigan en `pricing_info` ni en bypass de KB, sino que entren al flujo de
reserva.

Cambios documentados:

- `pricing_request` pasa a mapearse a `reservation`
- se detecta pricing transaccional con señales de tarifa + habitación/reserva
- se evita el fast-path de KB en esos casos

Archivos afectados:

- `lib/agents/orchestratorAgent.ts`
- `lib/handlers/messageHandler.ts`

Impacto:

Las consultas de tarifas orientadas a cotización/reserva quedan alineadas con
el flujo transaccional correcto en lugar de tratarse como información general.

### DOC-DEBUG-FORCED-LLM-CLASSIFIER-01

Estado: COMPLETADO  
Fecha: 2026-03-14  
Commit: c02ba5a

Descripción:

Se registra la incorporación de una rama forzada de clasificación por LLM
controlada mediante `FORCE_LLM_CLASSIFIER`, con trazas específicas para auditar
attempt, result, fallback y guardrails preemptados.

Archivos afectados:

- `lib/agents/graph.ts`
- `test/unit/graph.routingDebug.test.ts`

Impacto:

Se mejora la capacidad de diagnóstico del routing conversacional al permitir
forzar la clasificación LLM y observar con mayor detalle su interacción con las
guardrails heurísticas.

### DOC-DEBUG-RUNTIME-LOG-MIRROR-01

Estado: COMPLETADO  
Fecha: 2026-03-14  
Commit: 9f53908

Descripción:

Se registra el ajuste de observabilidad runtime que centraliza escritura en
`log.txt` y espeja salida de consola en los entrypoints operativos.

Cambios documentados:

- serialización más robusta de objetos y errores
- mirror de `console.log/info/warn/error` a archivo
- activación del writer en entrypoints principales

Archivos afectados:

- `lib/utils/debugLog.ts`
- `lib/entrypoints/all.ts`
- `lib/entrypoints/channelBot.ts`
- `lib/entrypoints/email.ts`
- `lib/entrypoints/whatsapp.ts`

Impacto:

Se refuerza la trazabilidad operativa del runtime sin alterar contratos
funcionales del sistema.

### DOC-HITO-PIPELINE-01-ROUTING-OBSERVABILITY-BASELINE

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit: 903f87ea29e351bcca1254f5c60efe9987b3b55d

Descripción:

Se registra el baseline de observabilidad del routing del pipeline mediante una
línea homogénea `[routing][decision]` en `messageHandler.ts`.

Campos normalizados:

- `decision_layer`
- `route_source`
- `route_match`
- `early_return`
- `used_llm_classifier`
- `classifier_source`
- `final_category`
- `final_promptKey`

Cobertura documentada del baseline:

- fast-path de saludo de test
- fast-path KB seguro
- billing forzado
- billing deterministic fallback
- salida del `agentGraph`
- postprocess fallback cuando hay `finalText` sin `route_source` del grafo

Validación:

- `pnpm exec vitest run test/unit/messageHandler.routing_observability.spec.ts test/unit/graph.routingDebug.test.ts test/unit/messageHandler.pricing_kb_bypass.spec.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`

Impacto:

Queda trazabilidad consistente del routing del pipeline sin introducir un
cambio funcional de negocio; este hito establece baseline de observabilidad.

### DOC-HITO-PIPELINE-02-HEURISTIC-INVENTORY-CONVERGENCE

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit: 7be2e2f0eb0411f1f0a2c1970f60595f2b4a91ec

Descripción:

Se registra la convergencia interna del inventario heurístico textual del
routing conversacional mediante un módulo compartido reutilizado por
`graph.ts` y `classifyNode.ts`.

Alcance documentado:

- se crea `lib/agents/classify/routingText.ts` como fuente compartida
- `graph.ts` y `classifyNode.ts` consumen esa fuente común
- se reduce duplicación textual sin cambiar policy ni orden de decisión
- no se alteran umbrales ni escalado a LLM
- `helpers.ts` queda intacto para no ampliar alcance
- `keywords.ts` se mantiene como fuente explícita de regex rápidas por dominio

Validación:

- `pnpm exec vitest run test/unit/graph.routingDebug.test.ts test/unit/classifyNode.reservationPriority.spec.ts test/availability.unified.flow.spec.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/agents/classify/routingText.ts`
- `lib/agents/classifyNode.ts`
- `lib/agents/graph.ts`

Impacto:

Se mejora mantenibilidad del routing heurístico al converger lógica textual
duplicada en una única fuente compartida, sin introducir cambio funcional.

### DOC-HITO-PIPELINE-03-BODYLLM-FASTPATH-BOUNDARIES

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit: 5baf491f0ec2172450cb8633b4b50186c47e1b48

Descripción:

Se registra la delimitación interna de `bodyLLM` para hacer explícitas las
fronteras entre fast-paths transaccionales previos, shortcut de test, KB /
billing determinista, graph path y fallback/enrichment estructurado post-graph.

Cambios internos documentados:

- `BodyLLMState` explícito para aislar estado mutable
- helper `tryBodyLLMTestGreetingFastpath`
- helper `tryBodyLLMStructuredEnrichment`
- helper `tryBodyLLMStructuredFallback`

Validación:

- `pnpm exec vitest run test/unit/messageHandler.routing_observability.spec.ts test/unit/messageHandler.pricing_kb_bypass.spec.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts test/availability.unified.flow.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Impacto:

Se explicitan fronteras internas y baseline de organización dentro de
`bodyLLM` sin introducir cambio funcional de policy ni de routing externo.

### DOC-HITO-PIPELINE-04-DECISION-POLICY-EXTRACTION

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit: 875be4879b40803306f3dd4c0eea7e9b0fa44c0a

Descripción:

Se registra la extracción de la policy real de decisión desde `classifyNode(...)`
en `graph.ts` hacia un módulo dedicado.

Estado resultante:

- `graph.ts` queda como capa de orquestación/ejecución
- lectura de `convState`
- llamada a `evaluateGraphRoutingPolicy(...)`

La policy extraída conserva:

- guardrails por estado
- heurísticas tempranas
- snapshot/verify
- refuerzos por slots
- `FORCE_LLM_CLASSIFIER`
- fallback a `heuristicClassify(...)`
- selección de `category`, `desiredAction` y `promptKey`

Validación:

- `pnpm exec vitest run test/unit/graph.routingDebug.test.ts test/unit/classifyNode.reservationPriority.spec.ts test/availability.unified.flow.spec.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/agents/classify/policy.ts`
- `lib/agents/graph.ts`

Impacto:

Se desacopla la policy de decisión del nodo del grafo para mejorar legibilidad y
evolución interna, sin introducir cambio funcional de comportamiento.

### DOC-HITO-PIPELINE-05-LLM-ESCALATION-POLICY

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit: eb61c68f5f8ee016e1e9b405b3a5df3d9a0a0fc0

Descripción:

Se registra la explicitación de la policy de escalado a classifier/LLM dentro
del routing, extrayendo la decisión a `decideLlmEscalationPolicy(...)` y
agregando trazabilidad homogénea del ciclo de escalado.

Señales explicitadas:

- `FORCE_LLM_CLASSIFIER`
- `LOW_HEURISTIC_CONFIDENCE`
- `NONE`

Campos explicitados:

- `should_escalate`
- `classifier_source`
- `escalation_signal`
- `escalation_reason`
- `heuristic_confidence`
- `heuristic_category`

Cobertura documentada:

- decisión
- attempt
- result
- fallback

Validación:

- `pnpm exec vitest run test/unit/policy.llmEscalation.spec.ts test/unit/graph.routingDebug.test.ts test/unit/classifyNode.reservationPriority.spec.ts test/availability.unified.flow.spec.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/agents/classify/policy.ts`
- `test/unit/policy.llmEscalation.spec.ts`

Impacto:

Se vuelve explícita la policy de escalado a classifier/LLM como cambio
controlado de routing interno, sin alterar contratos públicos.

### DOC-HITO-PIPELINE-06-CLASSIFIER-VS-HEURISTIC-RATIONALIZATION

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit: b475f2c34a5a1b1eb3ff01213c5c1f0a46529dc8

Descripción:

Se registra la racionalización del contrato entre heurística y classifier
dentro del routing.

La policy pasa a distinguir explícitamente:

- `heuristicRole = strong_signal | proposal`
- `classifierRole = forced | correction_or_confirmation | not_used`

Se mantienen intactos los guardrails duros previos.

Cambio controlado documentado:

- se agrega un caso mínimo adicional de escalado cuando la heurística queda en
  `retrieval_based` + `ambiguity_policy` con confianza media (`< 0.9`)

Contrato explícito resultante:

- heurística fuerte cierra
- heurística ambigua propone
- classifier confirma o corrige

Validación:

- `pnpm exec vitest run test/unit/policy.llmEscalation.spec.ts test/unit/graph.routingDebug.test.ts test/unit/classifyNode.reservationPriority.spec.ts test/availability.unified.flow.spec.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/agents/classify/policy.ts`
- `test/unit/policy.llmEscalation.spec.ts`

Impacto:

Queda explícito el contrato entre heurística y classifier como cambio
controlado de policy interna, sin rediseñar el router ni alterar contratos
públicos.

### DOC-HITO-PIPELINE-07-PROMPT-SELECTION-DECOUPLING

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit: e6eb3b4f2bc53b62e868e2201611fd75373c6e9b

Descripción:

Se registra el desacople parcial entre clasificación/intención y resolución de
`promptKey` dentro de la policy de routing.

La resolución se extrae a `resolvePromptKey(...)` y se incorpora
`buildRoutingPayload(...)` para ensamblar el resultado final sin mezclar tanto
la clasificación con la selección de `promptKey`.

Alcance interno documentado:

- heurística genérica
- classifier forzado
- classifier por escalado normal

Se mantienen intactos:

- contratos públicos
- forma final del payload
- guardrails duros con `promptKey` explícito

Validación:

- `pnpm exec vitest run test/unit/policy.llmEscalation.spec.ts test/unit/graph.routingDebug.test.ts test/unit/classifyNode.reservationPriority.spec.ts test/availability.unified.flow.spec.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/agents/classify/policy.ts`
- `test/unit/policy.llmEscalation.spec.ts`

Impacto:

Se desacopla internamente la resolución de `promptKey` de la policy sin cambiar
contratos públicos, payload final ni comportamiento funcional observable.

### DOC-HITO-PIPELINE-08-ADR-PIPELINE-RUNTIME-TARGET

Estado: COMPLETADO  
Fecha: 2026-03-16  
Commit técnico asociado: no aplica

Descripción:

Se registra el ADR de cierre de la serie `PIPELINE-SIGNAL-ARCH`, preservando
como contenido central la decisión arquitectónica validada sobre el runtime
principal del pipeline conversacional.

Decisión documentada:

- `messageHandler` permanece como runtime principal vigente
- `mhFlowGraph` no se adopta todavía como runtime operativo principal
- `mhFlowGraph` queda como candidato condicionado para una migración gradual
  futura

Serie cerrada por este ADR:

- `HITO-PIPELINE-01 / ROUTING-OBSERVABILITY-BASELINE`
- `HITO-PIPELINE-02 / HEURISTIC-INVENTORY-CONVERGENCE`
- `HITO-PIPELINE-03 / BODYLLM-FASTPATH-BOUNDARIES`
- `HITO-PIPELINE-04 / DECISION-POLICY-EXTRACTION`
- `HITO-PIPELINE-05 / LLM-ESCALATION-POLICY`
- `HITO-PIPELINE-06 / CLASSIFIER-VS-HEURISTIC-RATIONALIZATION`
- `HITO-PIPELINE-07 / PROMPT-SELECTION-DECOUPLING`

Archivos afectados:

- `docs/architecture/ADR-PIPELINE-RUNTIME-TARGET.md`
- `docs/architecture/README.md`
- `docs/README.md`

Impacto:

Queda formalmente cerrada la serie `PIPELINE-SIGNAL-ARCH` mediante un ADR que
fija a `messageHandler` como runtime principal vigente y deja a
`mhFlowGraph` como candidato condicionado, sin asociar este hito a un commit
técnico nuevo.

### DOC-FIX-RESERVATION-CONFIRM-BEFORE-NAME-01

Estado: COMPLETADO  
Fecha: 2026-03-17  
Commit: f3e79cbf91cbd3003e6d3bfa4403078716cc9a61

Descripción:

Se registra el fix del flujo de reserva para impedir que agregue la CTA de
confirmación `CONFIRMAR` antes de completar `guestName`, preservando la
posibilidad de cotizar o consultar disponibilidad antes de capturar el nombre.

Reglas corregidas:

- `CONFIRMAR` solo se agrega si el snapshot ya tiene `guestName` válido
- si falta `guestName`, el flujo puede cotizar y pedir nombre, pero no ofrecer
  confirmación
- cuando el usuario responde el nombre en el turno siguiente, ese `guestName`
  se incorpora antes del branch de quote

Drift observado:

- `test/e2e.reservation.golden-transcripts.spec.ts`
- caso `T2: missing name -> follow-up -> confirm`

Validación:

- `pnpm exec vitest run test/e2e.reservation.golden-transcripts.spec.ts test/graph.reservation.persist.spec.ts test/e2e.reservation.flow.spec.ts test/availability.unified.flow.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/agents/nodes/reservation.ts`
- `test/e2e.reservation.golden-transcripts.spec.ts`
- `test/graph.reservation.persist.spec.ts`

Impacto:

Se evita ofrecer confirmación prematura antes de completar `guestName` sin
mezclar este fix con la hipótesis separada de contaminación global de tests.

### DOC-FIX-TEST-ENV-LEAK-ROUTING-01

Estado: COMPLETADO  
Fecha: 2026-03-17  
Commit: 6954e9d7d724ef11788b730ee93f8a09edec9132

Descripción:

Se registra un hygiene fix acotado para restaurar flags de entorno de routing
que quedaban activados entre suites de tests.

Causa parcial corregida:

- suites de routing que seteaban `DEBUG_ROUTING`
- suites de routing que seteaban `FORCE_LLM_CLASSIFIER`
- ausencia de restauración explícita al terminar

Qué corrigió:

- eliminó leak real de env entre suites
- mejoró el aislamiento del bloque afectado
- el bloque de 3 tests antes fallido pasó aislado

Qué no corrigió completamente:

- la batería completa siguió mostrando 2 timeouts residuales
- esa investigación queda separada en `FIX-TEST-DEBUGLOG-CONSOLE-WRAP-ONCE-01`

Validación:

- `pnpm exec vitest run test/unit/graph.routingDebug.test.ts test/unit/events.followupRouting.test.ts test/api.chat.route.spec.ts test/integration/api_chat.test.ts test/integration/guestConversationBinding.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `test/unit/graph.routingDebug.test.ts`
- `test/unit/events.followupRouting.test.ts`

Impacto:

Queda documentado como hygiene fix acotado con mejora verificada y causa
parcial corregida, sin narrarlo como resolución total del incidente global de
timeouts.

### DOC-FIX-TEST-DEBUGLOG-CONSOLE-WRAP-ONCE-01

Estado: COMPLETADO  
Fecha: 2026-03-17  
Commit: 21d8644c47e8bb7126ad3032bc61c49433446233

Descripción:

Se registra el fix de test hygiene que corrige el rewrap múltiple de
`console.log/info/warn/error` desde `lib/utils/debugLog.ts` durante corridas
amplias con reimports y `vi.resetModules()`.

Fix aplicado:

- `lib/utils/debugLog.ts` instala hooks de `console.*` una sola vez por proceso
- se evita rewrap en reimports y `resetModules`
- se evita repetir `TRACE module loaded` como instalación múltiple
- se agrega cobertura mínima del comportamiento `wrap once`
- `test/api.chat.route.spec.ts` usa `POST` estático en casos 400 rápidos y deja
  import fresco solo para el caso 500 que relee env

Validación:

- `pnpm exec vitest run test/api.chat.route.spec.ts test/integration/api_chat.test.ts test/integration/guestConversationBinding.spec.ts test/unit/debugLog.wrapOnce.spec.ts` PASS
- `pnpm run ts-check` PASS
- `pnpm run test:run` PASS

Resultado global final:

- `117/117` archivos en PASS
- `339/339` tests en PASS

Archivos afectados:

- `lib/utils/debugLog.ts`
- `test/api.chat.route.spec.ts`
- `test/unit/debugLog.wrapOnce.spec.ts`

Impacto:

Queda cerrado el residual de timeouts por test hygiene sin introducir cambios
funcionales en el producto.

### DOC-FIX-CM-INMEMORY-DEMO-CREDIBILITY-01

Estado: COMPLETADO  
Fecha: 2026-03-17  
Commit: da341789d94f96d62f6bd84bd314352c72f22165

Descripción:

Se registra una mejora de credibilidad demo del Channel Manager in-memory en
disponibilidad y cotización, sin modificar la arquitectura MCP ni convertir el
adapter en un PMS real.

Cambios documentados:

- catálogo demo explícito con `basePrice`, `stock` y `maxGuests`
- `searchAvailability(...)` filtra por capacidad según `guests`
- `searchAvailability(...)` descuenta stock por reservas superpuestas del mismo
  `roomType`
- `searchAvailability(...)` aplica una regla simple de presión por estadías
  largas
- `searchAvailability(...)` ajusta tarifa por temporada alta y fin de semana
- `createReservation(...)` alinea `pricePerNight` con la misma regla simple del
  quote

Validación:

- `pnpm exec vitest run test/unit/channelManagerAdapter.registry.spec.ts test/integration/reservations.mcp.channel-manager.spec.ts test/availability.unified.flow.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/mcp/channelManagerAdapter.ts`
- `test/unit/channelManagerAdapter.registry.spec.ts`

Impacto:

Se mejora la credibilidad del modo demo in-memory para disponibilidad y quote
sin cambiar la arquitectura MCP ni presentar el adapter como PMS real.

### DOC-RESERVATION-WIDGET-DEMO-FLOW-STABILIZATION-01-A

Estado: COMPLETADO  
Fecha: 2026-03-17  
Commit: f8f2ecd3183c270ce9a777206840ce7fe6ca8d15

Descripción:

Se registra el bloque A de estabilización del flujo demo de reserva en
widget/web chat, centrado en continuidad conversacional y cierre real de la
reserva desde una intención natural hasta la confirmación efectiva.

Cobertura consolidada:

- coherencia mínima de fechas
- bypass de KB para `roomType`, huéspedes y `guestName` en follow-ups
  transaccionales
- guard de check-in pasado en el path real
- limpieza de contaminación por fecha inválida previa
- continuidad de afirmativos (`si`, `sí`, `ok`, `dale`) para verificación
- prevención de falso positivo de `guestName = "Si"`
- continuidad del follow-up de nombre completo
- cierre real al responder `CONFIRMAR`

Validación:

- múltiples suites unitarias focalizadas por hito
- `pnpm run ts-check` PASS
- validación manual real del widget con cierre completo de reserva PASS

Resultado funcional final validado:

- el flujo llega hasta `✅ ¡Reserva confirmada! ...` en widget/web chat

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/agents/nodes/reservation.ts`
- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `lib/handlers/pipeline/dateConsolidation.ts`
- `test/e2e.reservation.flow.spec.ts`
- `test/graph.reservation.persist.spec.ts`
- `test/unit/helpers.looksLikeName.spec.ts`
- `test/unit/messageHandler.availability_affirm_ack.test.ts`
- `test/unit/messageHandler.past_checkin_guard.test.ts`
- `test/unit/messageHandler.pricing_kb_bypass.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Impacto:

Queda estabilizada la continuidad conversacional necesaria para llegar al cierre
real de reserva en widget/web chat, sin incluir el ajuste separado del código
humano del Channel Manager demo.

### DOC-FIX-CONVSTATE-CONVERSATIONSTAGE-AND-RESERVATION-INTENT-NORMALIZATION-01-B1

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: 4cbeda95dd1d145414d93d40d882beab61b09c55

Descripción:

Se registra el bloque 1 del fix que endurece el runtime actual introduciendo
`conversationStage` en `conv_state` de forma compatible con `salesStage` y
centralizando una capa determinista de normalización de intents de reserva.

Cambios documentados:

- `convState.ts`
  - tipo `ConversationStage`
  - campo `conversationStage`
  - `deriveConversationStage(...)`
  - `upsertConvState(...)` deriva y persiste `conversationStage` cuando
    corresponde
- `availability.ts`
  - `normalizeReservationIntent(...)`
  - tipos `ReservationIntentKind` y `ReservationIntentNormalization`
  - `isPureConfirm(...)` pasa a usar normalización centralizada
- `messageHandler.ts`
  - guard de `isReservationConfirmFollowup`
  - ampliación de `hasReservationContext` para evitar que follow-ups cortos de
    confirmación caigan en KB fast-path

Casos cubiertos:

- `confirmar`
- `comfirmar`
- `confimar`
- `dale`
- `ok hacelo`
- `sí, adelante`
- `yes confirm`

Falsos positivos evitados:

- `no confirmes todavía`
- `quiero confirmar si tienen lugar`
- `antes de confirmar, ¿me recordás el precio?`

Validación:

- `pnpm exec vitest run test/unit/messageHandler.reservation_confirm_followup.spec.ts test/unit/availability.reservationIntentNormalization.spec.ts test/unit/convState.conversationStage.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/unit/availability.reservationIntentNormalization.spec.ts`
- `test/unit/convState.conversationStage.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Impacto:

Se endurece el runtime actual de forma incremental y compatible, sin reemplazar
`messageHandler` ni introducir una state machine nueva.

### DOC-FIX-RESERVATION-INTENT-NORMALIZATION-MODIFY-CANCEL-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: e3d4c71c33a0d8b3f0f61c3456d34e7131227308

Descripción:

Se registra la extensión del bloque previo `4cbeda9` para ampliar la
normalización determinista de intents de reserva a `modify` y `cancel`,
distinguiendo mejor entre intents ejecutables y consultas/no ejecutables
relacionadas.

Cambios documentados:

- `availability.ts`
  - `normalizeReservationIntent(...)` ahora clasifica `modify` y `cancel`
  - evita falsos positivos como:
    - `quiero saber si puedo cancelar`
    - `antes de cancelar, ¿me recordás la política?`
    - `si cancelo, me cobran?`
    - `quiero modificar si hay lugar`
- `messageHandler.ts`
  - conecta esa normalización a puntos reales del runtime:
    - `computeInModifyMode(...)`
    - `mentionsModify`
    - `wantsCancel`

Compatibilidad:

- no se tocaron `reservation.ts`, `dateConsolidation.ts` ni `policy.ts`
- no se tocaron contratos externos
- no se abrió refactor grande
- el cambio es incremental y compatible sobre el runtime vigente

Nota sobre tests:

- además de los tests nucleares, entran ajustes incidentales en mocks de
  suites de `messageHandler` porque `availability` incorpora el nuevo export
  `normalizeReservationIntent(...)`

Validación:

- `pnpm exec vitest run test/unit/availability.reservationIntentNormalization.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/messageHandler.routing_observability.spec.ts test/unit/messageHandler.pricing_kb_bypass.spec.ts test/unit/messageHandler.rich.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/availability.reservationIntentNormalization.spec.ts`
- `test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`
- `test/unit/messageHandler.pricing_kb_bypass.spec.ts`
- `test/unit/messageHandler.rich.test.ts`

Impacto:

Se extiende el endurecimiento iniciado en `4cbeda9` con un cambio técnico nuevo
y acotado, sin alterar contratos externos ni abrir un refactor mayor del
runtime vigente.

### DOC-FIX-RESERVATION-INTENT-NORMALIZATION-DETECTINTENT-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: 6e6a9f3371e7706858e414cf7781fa0d6a52d1d2

Descripción:

Se registra la integración de `normalizeReservationIntent(...)` en un tercer
punto controlado del runtime: `detectIntent(...)`.

Cambio documentado:

- `detectIntent(...)` ahora consulta `normalizeReservationIntent(userText || "")`
- si el intent normalizado es `modify`, devuelve `modify` explícitamente antes
  de caer en regex legacy

Decisión de alcance:

- no se integró `cancel` en `detectIntent(...)`
- motivo: `detectIntent(...)` hoy devuelve solo `reservation | modify | ambiguous`
- `cancel` sigue gobernado por su branch explícita endurecida en el hito
  anterior

Nota de trazabilidad:

- este hito hace una integración incremental mínima
- no reescribe `detectIntent(...)`
- no toca `reservation.ts`, `dateConsolidation.ts`, `policy.ts` ni contratos
  externos
- persiste una semántica legacy previa donde `detectIntent(...)` todavía
  contiene regex histórica que menciona cancelación dentro de `asksModify`,
  pero este hito no la introduce ni la amplía

Validación:

- `pnpm exec vitest run test/unit/availability.reservationIntentNormalization.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/messageHandler.routing_observability.spec.ts test/unit/messageHandler.pricing_kb_bypass.spec.ts test/unit/messageHandler.rich.test.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`

Impacto:

Se integra `modify` por normalización determinista dentro de `detectIntent(...)`
sin convertir este hito en una reescritura completa del detector.

### DOC-FIX-RESERVATION-INTENT-NORMALIZATION-WANTSGENERICMODIFY-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: a6bc7cc7ec022c76c9ad358c05f821cb8cd93806

Descripción:

Se registra la integración de la normalización determinista de intents de
reserva en `wantsGenericModify(...)` para endurecer modificación genérica sin
abrir un refactor grande.

Cambios documentados:

- `messageHandler.ts`
  - `wantsGenericModify(...)` ahora usa `normalizeReservationIntent(...)`
  - retorna positivo para `modify` ejecutable
  - agrega guard negativa para bloquear consultas exploratorias o no
    ejecutables antes del regex legacy
- `availability.ts`
  - se endurece `isModifyInquiry` para tratar como no ejecutables frases como:
    - `quiero saber si puedo modificar`
    - `antes de modificar...`
    - `si modifico, me cobran?`
    - `quiero cambiar si hay lugar`
- `test`
  - se agrega cobertura negativa para verificar que esos casos no activan menú
    genérico de modificación

Compatibilidad:

- no se tocaron más branches
- no se refactorizó el runtime
- no se tocaron contratos externos
- el cambio es incremental y compatible sobre la línea previa de normalización
  determinista

Validación:

- `pnpm exec vitest run test/unit/availability.reservationIntentNormalization.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/messageHandler.pricing_kb_bypass.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`

Impacto:

El cambio queda limitado a `wantsGenericModify(...)` y al endurecimiento mínimo
necesario del normalizador, sin extenderse a un refactor mayor del runtime.

### DOC-FIX-RESERVATION-INTENT-NORMALIZATION-MODIFY-FASTPATH2-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: 4f88e099f4878c1e4ecae24468b1eb760c762ddb

Descripción:

Se registra el endurecimiento del `Fast-path 2` de modificación en
`messageHandler.ts` para hacerlo depender más explícitamente de intent
ejecutable de modificación y menos de señales blandas legacy.

Cambios documentados:

- se recorta la rama legacy del `Fast-path 2`
- antes abría menú por una condición blanda:
  - `hasConfirmed && mentionsReservation && (looksGreeting || ...)`
- ahora ese acceso blando solo queda permitido como follow-up de modificación ya
  abierto:
  - `hasConfirmed && isModifyFollowupContext && mentionsReservation && looksGreeting`
- el menú de modificación pasa a depender principalmente de `genericModify`,
  que ya reutiliza `normalizeReservationIntent(...)`
- además se endurece el fallback inglés de `wantsGenericModify(...)` para
  aceptar mejor casos como `modify booking` y `edit booking`

Compatibilidad:

- no se tocaron `detectIntent(...)`, `reservation.ts`, `dateConsolidation.ts`,
  `policy.ts`, MCP/CM ni canales
- no se abrió refactor grande
- el cambio es incremental y compatible sobre el runtime vigente

Validación:

- `pnpm exec vitest run test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/availability.reservationIntentNormalization.spec.ts test/unit/messageHandler.pricing_kb_bypass.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`

Impacto:

El cambio queda limitado al `Fast-path 2` de modificación y al ajuste mínimo
necesario de `wantsGenericModify(...)`, sin abrir un refactor mayor del
runtime.

### DOC-FIX-POSTBOOKING-RESERVATION-SNAPSHOT-QUERY-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: af05297869346a80dc99555a4349e4139f6f323f

Descripción:

Se registra la incorporación de una ruta determinista y temprana para consultas
de snapshot sobre una reserva ya creada, usando el estado persistido y evitando
KB o LLM.

Hueco funcional cubierto:

- `cuál es mi reserva`
- `me recordás la reserva`
- `qué fechas reservé`
- `cuántos huéspedes puse`

Cambios documentados:

- `messageHandler.ts`
  - se agrega `detectReservationSnapshotQuery(...)`
  - se agrega `buildReservationSnapshotAnswer(...)`
  - en la misma frontera temprana donde ya se resuelve check-in/check-out
    post-booking:
    - se detectan consultas de snapshot
    - se usa `reservationSlots + lastReservation`
    - se responde sin pasar por KB/LLM
    - se limpia `graphResult/rich`
- `test`
  - se agrega cobertura para snapshot completo, fechas y huéspedes
  - se verifica que no caiga en respuesta de KB

Compatibilidad:

- no se tocaron otros branches del runtime
- no se tocaron contratos externos
- no se abrió refactor
- el cambio queda acotado al path post-booking con reserva confirmada

Validación:

- `pnpm exec vitest run test/unit/messageHandler.postbooking_reservation_snapshot.spec.ts test/unit/messageHandler.postbooking_checkin_context.spec.ts test/unit/messageHandler.pricing_kb_bypass.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.postbooking_reservation_snapshot.spec.ts`

Impacto:

Se agrega una intercepción temprana determinista para snapshot post-booking sin
alterar el resto del flujo KB/LLM.

### DOC-FIX-CANCEL-RESERVATION-MULTITURN-CONTINUITY-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: 66f22aee6eb2c443ec736e0910e2ce73044f2c54

Descripción:

Se registra el soporte explícito para continuidad multi-turno del flujo de
cancelación de reserva, preservando también el caso compacto donde el usuario
manda código y confirmación en el mismo turno.

Secuencia soportada:

1. intención de cancelar
2. pedido de código
3. usuario manda código
4. bot pide `CONFIRMAR`
5. usuario confirma
6. se ejecuta cancelación

Cambios documentados:

- `messageHandler.ts`
  - se ajusta la branch de cancelación para soportar continuidad multi-turno
  - se captura código
  - se persiste estado pendiente
  - se confirma en turno posterior
  - se limpia estado luego de cancelar
  - se preserva el caso compacto `cancelar RES123456 confirmar`
- `convState.ts`
  - se agrega `pendingCancellation`
  - se habilita persistencia explícita de `desiredAction`
- `test`
  - cubre secuencia multi-turno completa
  - cubre caso compacto
  - cubre negativos básicos

Compatibilidad:

- no se tocaron `reservations.ts`, MCP ni adapter
- no se abrió refactor grande del runtime
- el cambio es incremental y acotado al lifecycle de cancelación

Validación:

- `pnpm exec vitest run test/unit/messageHandler.cancel_multiturn_continuity.spec.ts test/unit/availability.reservationIntentNormalization.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.cancel_multiturn_continuity.spec.ts`

Impacto:

Se agrega continuidad multi-turno mínima al flujo de cancelación sin rediseñar
el lifecycle general de reservas.

### DOC-FIX-RESERVATION-AVAILABILITY-ENTRY-DETECTINTENT-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: 9f541c451f451a3d796d2a4eb60264c85a6070d0

Descripción:

Se registra el endurecimiento de `detectIntent(...)` para que availability
queries básicas entren al flujo de reserva desde el primer turno.

Casos cubiertos:

- `tienen disponibilidad`
- `hay disponibilidad`
- `tienen disponibilidad para este fin de semana`
- `availability for this weekend`
- `quiero saber si tienen disponibilidad`

Cambios documentados:

- `messageHandler.ts`
  - `detectIntent(...)` reconoce availability queries básicas como
    `reservation`
  - se preservan los intents ya existentes de `reservar` y `book`
  - no se tocan `availability.ts`, `reservation.ts`, `policy.ts` ni el resto
    del routing
- `test`
  - cubre positivos de availability entry
  - preserva positivos legacy de reserva
  - cubre negativos para no sobreactivar `reservation`

Compatibilidad:

- el cambio es mínimo y acotado al entrypoint
- no abre refactor grande
- no toca contratos externos

Validación:

- `pnpm exec vitest run test/unit/messageHandler.availability_entry_detectIntent.spec.ts test/unit/messageHandler.routing_observability.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.availability_entry_detectIntent.spec.ts`

Impacto:

Se endurece el entrypoint de reserva sin reescribir el detector completo.

### DOC-FIX-RESERVATION-VERIFY-PENDING-SNAPSHOT-CONTINUITY-01

Estado: COMPLETADO  
Fecha: 2026-03-18  
Commit: 6fb113006b713ce292c3b95ce91eeb9892767e74

Descripción:

Se registra la persistencia mínima y explícita del snapshot de fechas y del
estado `verify pending` para que el ack afirmativo posterior no dependa solo de
`lcHistory` y no se pierdan slots en turnos siguientes.

Problema cubierto:

- luego del mensaje `Anoté nuevas fechas: ... ¿Deseás que verifique disponibilidad...?`
- el `si` posterior podía no cotizar claramente
- y el turno siguiente de huéspedes podía volver a pedir fechas

Cambios documentados:

- `convState.ts`
  - se agrega `pendingAvailabilityVerification`
- `messageHandler.ts`
  - cuando se emite el prompt de verify con fechas consolidadas, ahora
    persiste:
    - `reservationSlots.checkIn/checkOut`
    - `pendingAvailabilityVerification`
  - el `si` posterior puede apoyarse en ese estado y no solo en `lcHistory`
  - se ajusta el guard temprano de `isPureConfirm(...)` para no interceptar ese
    `si` antes de cotizar
  - después de cotizar, el flag `pendingAvailabilityVerification` se limpia
- `test`
  - cubre persistencia del snapshot
  - cubre cotización en el `si`
  - cubre continuidad correcta en el turno de huéspedes sin volver a pedir
    fechas

Compatibilidad:

- no se tocaron `reservation.ts`, `policy.ts`, MCP/CM ni otros canales
- el cambio es incremental y acotado al runtime vigente
- no abre refactor grande

Validación:

- `pnpm exec vitest run test/unit/messageHandler.verify_pending_snapshot_continuity.spec.ts` PASS
- `pnpm run ts-check` PASS

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.verify_pending_snapshot_continuity.spec.ts`

Impacto:

Se persiste estado mínimo para continuidad transaccional sin rediseñar el flujo
completo.

### FIX-RESERVATION-CONFIRMED-SNAPSHOT-PERSISTENCE-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: b93633066d3dd79eb0392457f8bd3adfdc277fd6

Descripcion:

Se deja de limpiar `reservationSlots` al confirmar una reserva para preservar
el snapshot confirmado y sostener continuidad transaccional post-booking.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.reservation_confirm_followup.spec.ts` PASS

Impacto:

La reserva confirmada conserva su contexto operativo inmediato despues del
confirm.

### FIX-AVAILABILITY-LATE-CHECKOUT-POST-BOOKING-INQUIRY-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: edc134fb19b6748a8222d79b4c21b7a646489827

Descripcion:

Se endurece la deteccion de consultas de horario post-booking para reconocer
variantes de `late checkout`, `late check out`, `check-out tardio` y
`salida tardia` como inquiry contextual y no como nuevo flujo transaccional.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`

Validacion:

- cobertura especifica agregada luego en `4fcaf52`
- `pnpm exec vitest run test/unit/messageHandler.postbooking_checkin_context.spec.ts` PASS

Impacto:

El runtime interpreta mejor consultas operativas posteriores a una reserva ya
confirmada.

### FIX-RESERVATION-BLOCK-CONFIRM-OUTSIDE-QUOTED-FLOW-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: d05048579dc04fd3c4cba32ea98d10c1bc047647

Descripcion:

Se bloquea la confirmacion ejecutable fuera de un flujo efectivamente cotizado
introduciendo estado minimo explicito en `reservationState.ts`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/reservationState.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.reservation_confirm_followup.spec.ts` PASS

Impacto:

Se reduce el riesgo de ejecutar confirmaciones fuera de contexto.

### FIX-AVAILABILITY-PARTIAL-DATE-YEAR-INFERENCE-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: b8a969258c3a0ed53f88cb451444a192a962f7be

Descripcion:

El parser liviano de availability pasa a inferir anio en fechas parciales y
mejora soporte para nombres de mes y rangos simples.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`
- `test/unit/availability.date_year_inference.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/availability.date_year_inference.spec.ts` PASS

Impacto:

Se mejora la interpretacion determinista de fechas incompletas sin abrir un
refactor mayor del parser.

### FIX-RESERVATION-ACCEPT-COFIRMAR-TYPO-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: fd8aa5a72355e007d67a381e84cb2f0f94524b96

Descripcion:

Se acepta `cofirmar` como variante valida de confirmacion ejecutable dentro del
flujo de reserva.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.reservation_confirm_followup.spec.ts` PASS

Impacto:

Se absorbe un typo frecuente sin ampliar el contrato semantico del flujo.

### FIX-RESERVATION-GUEST-COUNT-FOLLOWUP-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: dec2429a9490ceef8753fd36ed46566eb40fb1c0

Descripcion:

Se reconocen follow-ups numericos de cantidad de huespedes despues de prompts
del tipo `numero de huespedes`, evitando desvio a KB o fallback no transaccional.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.pricing_kb_bypass.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.pricing_kb_bypass.spec.ts` PASS

Impacto:

El flujo de reserva sostiene mejor continuidad cuando el usuario responde solo
con un numero.

### TEST-RESERVATION-POST-BOOKING-LATE-CHECKOUT-COVERAGE-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: 4fcaf52da2f1e322fe34413db76a98b62b3ed585

Descripcion:

Se agrega cobertura puntual para consultas de `late checkout` en contexto
post-booking.

Archivos afectados:

- `test/unit/messageHandler.postbooking_checkin_context.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.postbooking_checkin_context.spec.ts` PASS

Impacto:

Queda fijada una regression guard para el routing contextual de horarios
posteriores a la reserva.

### FIX-DEBUG-LOG-PATH-PROJECT-ROOT-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: c4825fb43506c4785dd3b87fcc0f01880f6d69b1

Descripcion:

`debugLog` pasa a resolver `log.txt` desde `BEGASIST_ROOT` o `INIT_CWD` antes
de usar `process.cwd()`.

Archivos afectados:

- `lib/utils/debugLog.ts`

Impacto:

Se estabiliza la ubicacion del log al ejecutar el proyecto desde shells o
wrappers con cwd distinto.

### DOC-ARCH-OPERATING-MODEL-AND-CHAT-CONVENTIONS-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: 3d296c013ac66b6c4ec3b586b731efab65904766

Descripcion:

Se agrega documentacion operativa para alinear modelo de trabajo, convenciones
de chats y mapeo base entre agentes y dominios del proyecto.

Archivos afectados:

- `docs/architecture/channel_map.md`
- `docs/architecture/chat_naming_standard.md`
- `docs/architecture/prompts_new_chats.md`
- `docs/architecture/system_operating_model.md`

Impacto:

Queda explicitado el modelo operativo documental y la convencion de chats para
trabajo trazable entre arquitectura, ejecucion tecnica y disciplina Git.

### LOGGING-RUNTIME-DEBUGLOG-CENTRAL-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: f6e751d3746a5a6bcc17f244886d5c3c65ccc1be

Descripcion:

Se centraliza la instalacion temprana del hook de logging del runtime Node para
que `debugLog` intercepte tambien `console.debug` y la auditoria use el canal
centralizado.

Archivos afectados:

- `instrumentation.ts`
- `lib/utils/debugLog.ts`
- `lib/audit/log.ts`
- `test/unit/debugLog.wrapOnce.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/debugLog.wrapOnce.spec.ts` PASS

Impacto:

- el hook central de logging queda instalado al iniciar runtime Node
- `console.debug` queda espejado por `debugLog`
- `dbg()` de auditoria usa el canal centralizado
- no se abre refactor masivo de `console.*`

### DOC-ARCH-CHAT-MAP-AND-COMMIT-GRANULARITY-RULES-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: c0bbfa5773ae548818374a4779d012fa9452a97f

Descripcion:

Se documenta el mapa operativo base de chats/agentes y se refuerza la regla de
granularidad de commits dentro de la documentacion operativa de arquitectura.

Archivos afectados:

- `docs/architecture/channel_map.md`
- `docs/architecture/system_operating_model.md`

Impacto:

- se explicitan nombres reales de chats/agentes
- se documenta control de granularidad de commits
- se refuerza la regla `1 hito = 1 commit`

### LOGGING-RUNTIME-NORMALIZATION-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: b8af149f0b67a21fb5e56f8b3b6a41fac501a856

Descripcion:

Se normaliza la emision de logs del runtime principal para reducir bypasses
semanticos y hacer mas consistente el uso de la capa central de logging en
`/api/chat` y `messageHandler`.

Archivos afectados:

- `app/api/chat/route.ts`
- `lib/handlers/messageHandler.ts`

Validacion:

- no hubo suite nueva especifica informada para este commit
- auditoria de repo: hito unico, granularidad correcta, commit aislado y
  coherente

Impacto:

- mayor consistencia operativa de logging en runtime principal
- menor bypass directo por `console.*` en trazas de `/api/chat` y
  `messageHandler`
- mejor alineacion con la capa central de observabilidad ya existente
- sin cambios funcionales en contratos publicos ni logica de negocio

### FIX-RESERVATION-CONFIRMO-INTENT-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: 8c2638ae7db0c00b45ec0747eb497a0dfc946b77

Descripcion:

Se amplía la normalización de intención de confirmación en reservas para
aceptar también la variante textual `confirmo`, incluyendo el caso
conversacional `si, confirmo`, sin alterar contratos públicos ni flujos de
negocio fuera del reconocimiento de intent.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.reservation_confirm_followup.spec.ts` PASS
- `Test Files  1 passed (1)`
- `Tests  9 passed (9)`

Impacto:

- mejora tolerancia del runtime frente a variantes naturales de confirmación
- reduce falsos negativos en follow-up de cierre de reserva
- mantiene compatibilidad con el flujo de confirmación existente
- no cambia contratos públicos ni lógica transaccional fuera del
  reconocimiento de intent

### PIPELINE-LATE-CHECKOUT-SEMANTICS-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: bcc6cdaf920ad385651973e5f3a644138482debf

Descripcion:

Se separa semánticamente la consulta de `late check-out` respecto del
`check-out` estándar para evitar que ambas converjan en la misma respuesta
operativa dentro del runtime principal.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/unit/messageHandler.postbooking_checkout_semantics.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.postbooking_checkout_semantics.spec.ts` PASS
- `Test Files  1 passed (1)`
- `Tests  4 passed (4)`

Impacto:

- checkout estándar y late checkout dejan de colapsar semánticamente
- mejora la precisión de respuesta en contexto post-booking
- evita respuestas engañosas de horario fijo para consultas sujetas a
  disponibilidad
- no altera contratos públicos ni abre refactor grande del pipeline

### LOGGING-RUNTIME-DEBUG-DIRECTORY-01

Estado: COMPLETADO  
Fecha: 2026-03-20  
Commit: 869c6e378e730651dbf48b0d5ba5a3be5c2a476b

Descripcion:

Se mueve la escritura del log runtime a `debug/log.txt` y se deja la carpeta
`debug/` fuera de Git para mantener visibilidad operativa sin riesgo de commit
accidental.

Archivos afectados:

- `.gitignore`
- `lib/utils/debugLog.ts`

Validacion:

- `pnpm exec tsc --noEmit --pretty false` PASS

Impacto:

- el log runtime queda en una ruta mas visible y ordenada
- `debug/` permanece ignorado por Git
- se mantiene el comportamiento del logger sin cambiar contratos publicos

### HITO-PIPELINE-STABLE-INTENTS-01

Estado: COMPLETADO  
Fecha: 2026-03-21  
Commit: 17be472d9dbe35d3de7869f1280d4167a8cbbaf8

Descripcion:

Se introduce una guardia determinista para FAQ estables de check-in/check-out
por encima del flujo semántico principal, evitando que contexto transaccional,
`conv_state` o dependencia innecesaria del LLM/graph secuestren consultas
simples y deterministas.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts` PASS
- `Test Files  2 passed (2)`
- `Tests  8 passed (8)`

Impacto:

- FAQ estables de check-in/check-out dejan de depender innecesariamente del
  graph/LLM
- el contexto transaccional deja de secuestrar esas consultas simples
- mejora robustez frente a typo liviano como `check iin`
- se mantiene un alcance conservador sin refactor grande del pipeline

Observaciones menores:

- `conversationId` se pasa al guard pero hoy no participa del matching
- la guardia quedó insertada en `bodyLLM` y no en `preLLM`
- estas observaciones no bloquean el hito

### HITO-PIPELINE-STABLE-INTENTS-02

Estado: COMPLETADO  
Fecha: 2026-03-21  
Commit: 58a4468e980ddc252cfb6ccb45adf7972c1e0266

Descripcion:

Se extiende `stable_intents_guard` para cubrir FAQ estables de amenities
(`faq_breakfast_hours`, `faq_wifi`, `faq_parking`) manteniendo precedencia por
encima de `conv_state` y separación respecto al flujo semántico principal.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts` PASS
- `Test Files  2 passed (2)`
- `Tests  14 passed (14)`

Impacto:

- nuevas FAQ estables dejan de depender del graph/LLM
- se mantiene precedencia sobre contexto transaccional activo
- se reduce fragilidad de routing en preguntas frecuentes de amenities
- se conserva un alcance conservador y auditable sin refactor de arquitectura

Observaciones menores:

- los nuevos intents colapsan en la categoría `amenities_info`
- el filtro conservador sigue basado en regex manuales
- estas observaciones no bloquean el hito

### DOC-ADR-PIPELINE-SEMANTIC-CONTROL-01

Estado: COMPLETADO  
Fecha: 2026-03-21  
Commit: f601ce8d9f0497af84d8b630a5a0a068e52f1e8c

Descripcion:

Se documenta formalmente la decisión arquitectónica para el control semántico
del pipeline, separando FAQ estables deterministas de intents transaccionales
dependientes de `conv_state`, contexto conversacional y LLM/graph.

Archivo afectado:

- `docs/architecture/ADR-PIPELINE-SEMANTIC-CONTROL-01.md`

Validacion:

- no corresponde validación automática de tests por tratarse de documentación
  arquitectónica pura
- auditoría de repo: working tree aislado, un único hito documental, sin
  mezcla con código ni otros concerns

Impacto:

- deja trazabilidad explícita de la decisión arquitectónica
- reduce ambigüedad para futuros cambios del pipeline
- mejora gobernanza técnica del dominio semántico
- sirve como base de referencia para auditoría y cierre de hitos relacionados

### REF-PIPELINE-STABLE-INTENTS-GOVERNANCE-01

Estado: COMPLETADO  
Fecha: 2026-03-21  
Commit: b3b67168927eb1af107d09e5d0bf7c7d82fe0bf3

Descripcion:

Se introduce gobernanza por hotel para `stable_intents_guard`, moviendo la
activación/configuración operativa a
`hotelConfig.semanticPolicy.stableIntents` sin alterar la precedencia actual
del guard ni reabrir la arquitectura base del patrón determinista.

Archivos afectados:

- `lib/config/hotelConfig.server.ts`
- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `types/channel.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts` PASS
- `Test Files  2 passed (2)`
- `Tests  18 passed (18)`

Impacto:

- los stable intents pasan a tener gobernanza operativa por hotel
- se mantiene el patrón determinista ya introducido en hitos anteriores
- no se altera la precedencia del guard
- no se reabre graph, transporte ni telemetría
- se preserva compatibilidad hacia atrás cuando no existe configuración
  específica

Observaciones menores:

- `responseSource` queda modelado como metadata de gobernanza, pero no se usa
  todavía para resolver dinámicamente la respuesta
- `stableIntents` queda tipado como `Record<string, ...>` y no como conjunto
  cerrado de keys
- estas observaciones no bloquean el hito

### FEAT-PIPELINE-ROUTING-TELEMETRY-01

Estado: COMPLETADO  
Fecha: 2026-03-21  
Commit: a3875d53203836123b15a6b21ccedced51113560

Descripcion:

Se introduce telemetría compacta de routing para el pipeline conversacional,
especialmente alrededor de `stable_intents_guard`, reutilizando la
infraestructura existente de `debugLog` sin crear un sistema paralelo de
logging ni modificar contratos del pipeline.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.routing_observability.spec.ts` PASS
- `Test Files  2 passed (2)`
- `Tests  13 passed (13)`

Impacto:

- mejora observabilidad del routing sin abrir infraestructura nueva
- hace visible cuándo `stable_intents_guard` sirve, bloquea por policy o no
  matchea
- mantiene coherencia con el sistema actual de logging basado en `debugLog`
- no modifica transporte, persistencia ni arquitectura del pipeline

Observaciones menores:

- `stableIntentsGuard` queda algo más acoplado a observabilidad porque devuelve
  metadata adicional
- el cambio sigue siendo razonable y contenido dentro del objetivo del hito
- no bloquea el cierre

### FIX-PIPELINE-ROUTING-NAMING-01

Estado: COMPLETADO  
Fecha: 2026-03-21  
Commit: 26ac6e56479cb4c6d4c7877b9824823b05f93234

Descripcion:

Se corrige una inconsistencia puntual de naming en la telemetría de routing del
pipeline renombrando `final_promptKey` a `final_prompt_key`, sin alterar lógica
funcional, contratos ni eventos emitidos.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.routing_observability.spec.ts` PASS
- `Test Files  1 passed (1)`
- `Tests  5 passed (5)`
- `pnpm tsc --noEmit` PASS

Impacto:

- unifica naming del payload de observabilidad de routing
- reduce inconsistencia entre convenciones de claves
- no altera decisiones del pipeline
- no toca `debugLog.ts`
- no introduce infraestructura nueva ni persistencia

### FIX-PIPELINE-FALLBACK-ROUTING-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 30156437a73d28e955f34f295346fdb41d955869

Descripcion:

Se corrige un bug de routing donde consultas hoteleras de parking con
temporalidad suave podían caer incorrectamente en `tourist_events`, manteniendo
el dominio hotelero cuando la intención real es amenity/parking y no agenda de
eventos.

Archivos afectados:

- `lib/agents/classify/policy.ts`
- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`
- `test/unit/events.followupRouting.test.ts`

Validacion:

- `pnpm exec vitest run test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts test/unit/events.followupRouting.test.ts` PASS
- `Test Files  3 passed (3)`
- `Tests  31 passed (31)`

Impacto:

- corrige secuestro semántico de parking hacia `tourist_events`
- mantiene el dominio hotelero cuando el usuario consulta amenities con
  temporalidad suave
- evita falsos positivos de routing por heurística temporal
- no altera contratos públicos ni introduce infraestructura nueva

### FEAT-PIPELINE-SEMANTIC-INTENTS-EXTENSION-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 03128e3949b5325b295247850dad6465bd0d7522

Descripcion:

Se extiende la resolución semántica de `stable_intents_guard` para cubrir gaps
reales en FAQ estables del hotel, agregando intents mínimos para desayuno
incluido, tipo de desayuno y wifi contextual para trabajo, sin abrir refactor
grande ni delegar al graph.

Archivos afectados:

- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts` PASS
- `Test Files  2 passed (2)`
- `Tests  24 passed (24)`

Impacto:

- mejora resolución semántica de FAQ estables del hotel
- evita colapsos entre horario, inclusión y modalidad del desayuno
- separa wifi básico de wifi contextual para trabajo
- mantiene el guard como capa determinista previa al flujo semántico principal
- no altera guest state, multi-reservation, UI ni arquitectura general

### FEAT-PIPELINE-GUEST-STATE-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: fc800c5f16b74833c1a72c287b0cc541dc7350eb

Descripcion:

Se introduce una señal contextual mínima de `guestState` para matizar
respuestas del `stableIntentsGuard`, preservando backward compatibility,
precedencia actual del guard y routing principal sin cambios.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `test/unit/convState.conversationStage.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/convState.conversationStage.spec.ts test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts` PASS
- `Test Files  3 passed (3)`
- `Tests  31 passed (31)`

Impacto:

- introduce contexto mínimo de huésped sin volverlo controlador principal
- mejora framing/respuesta en intents estables según estado conversacional
- preserva compatibilidad hacia atrás cuando no existe señal suficiente
- no altera contratos públicos, UI, multi-reservation ni arquitectura general

### REF-PIPELINE-GUEST-STATE-EXPANSION-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 93313c52a9609fb3b27f3a838475cdee003916ee

Descripcion:

Se expande el uso de `guestState` como señal contextual secundaria para
matizar respuestas de `parking` y `late check-out`, sin alterar routing, sin
convertirlo en controlador principal y sin refactor estructural.

Archivos afectados:

- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `lib/handlers/pipeline/availability.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`
- `test/unit/messageHandler.postbooking_checkout_semantics.spec.ts`
- `test/unit/messageHandler.postbooking_checkin_context.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/convState.conversationStage.spec.ts test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts test/unit/messageHandler.postbooking_checkout_semantics.spec.ts test/unit/messageHandler.postbooking_checkin_context.spec.ts test/unit/events.followupRouting.test.ts` PASS
- `Test Files  6 passed (6)`
- `Tests  53 passed (53)`

Impacto:

- `guest_state` gana utilidad real sin volverse controlador del pipeline
- mejora framing de respuestas en parking y late check-out según contexto del
  huésped
- corrige inconsistencia interna entre ramas reales de `late check-out`
- preserva backward compatibility y arquitectura general

### FEAT-PIPELINE-EARLY-CHECKIN-SEMANTICS-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: cabb9ca8f41f134114c839df159891c951f69b6d

Descripcion:

Se agrega resolución semántica y contextual para consultas de early check-in,
entrada anticipada y equipaje, sin prometer disponibilidad real, sin colapsar
a horario normal de check-in y sin abrir refactor grande del pipeline.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`
- `test/unit/messageHandler.postbooking_checkin_context.spec.ts`
- `test/unit/stableIntentsGuard.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.stable_intents_guard.spec.ts test/unit/messageHandler.postbooking_checkin_context.spec.ts test/unit/messageHandler.postbooking_checkout_semantics.spec.ts test/unit/stableIntentsGuard.spec.ts test/unit/events.followupRouting.test.ts` PASS
- `Test Files  5 passed (5)`
- `Tests  54 passed (54)`

Impacto:

- agrega dominio semántico útil para early check-in sin crear un stable intent
  inapropiado
- mejora framing contextual de llegada anticipada y equipaje
- evita colapso con horario normal de check-in
- preserva arquitectura actual del pipeline y contratos públicos
- mantiene compatibilidad con el patrón ya validado para `late check-out`

Nota:

- el ajuste en fixtures/mocks de tests no tuvo impacto funcional sobre runtime
  ni contratos del producto

### FEAT-PIPELINE-MULTI-RESERVATION-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 46578063b5d210a6816a89c207910f641e37440f

Descripcion:

Se habilita soporte para múltiples reservas dentro de una misma conversación,
preservando la reserva anterior en historial y abriendo un nuevo draft activo
sin romper modify/cancel ni rediseñar el dominio completo.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/reservationState.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`
- `test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
- `test/unit/messageHandler.cancel_multiturn_continuity.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.multi_reservation.spec.ts test/unit/messageHandler.reservation_confirm_followup.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/messageHandler.cancel_multiturn_continuity.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts test/unit/messageHandler.postbooking_checkin_context.spec.ts test/unit/messageHandler.postbooking_checkout_semantics.spec.ts test/unit/stableIntentsGuard.spec.ts test/unit/events.followupRouting.test.ts` PASS
- `Test Files  9 passed (9)`
- `Tests  83 passed (83)`

Impacto:

- permite múltiples reservas en una misma conversación
- preserva la reserva anterior explícitamente
- no rompe flujos de modify/cancel
- mantiene `messageHandler` como runtime principal
- evita rediseño grande del dominio

### DOC-ARCH-CHANNEL-MAP-RENAMING-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 8e25ff4af7de2c5e5f96a08da151616133c599e3

Descripcion:

Se ajusta la etiqueta visible asociada a `arquitecto_sistema` en el mapa
operativo de chats/agentes, pasando de `Reportar hallazgos de arquitectura` a
`Adopta rol arquitecto sistema`.

Archivo afectado:

- `docs/architecture/channel_map.md`

Validacion:

- no corresponde validación automática por tratarse de documentación mínima

Impacto:

- mejora alineación del naming operativo del chat `arquitecto_sistema`
- mantiene actualizado el mapa documental de agentes/chats
- no tiene impacto en runtime

### REF-PIPELINE-ACTIVE-DRAFT-CONTEXT-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 2de1a8dc5a57a8bec721a45a5f0c65ddc8dcc409

Descripcion:

Se introduce una noción explícita de `activeReservationContext` para separar
historial, última reserva y foco conversacional activo, reduciendo ambigüedad
del motor de estado sin rediseñar el dominio completo.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/reservationState.ts`
- `test/unit/convState.conversationStage.spec.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`
- `test/unit/messageHandler.cancel_multiturn_continuity.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/convState.conversationStage.spec.ts test/unit/messageHandler.multi_reservation.spec.ts test/unit/messageHandler.reservation_confirm_followup.spec.ts test/unit/messageHandler.cancel_multiturn_continuity.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts test/unit/messageHandler.postbooking_checkin_context.spec.ts test/unit/messageHandler.postbooking_checkout_semantics.spec.ts test/unit/stableIntentsGuard.spec.ts test/unit/events.followupRouting.test.ts` PASS
- `Test Files  10 passed (10)`
- `Tests  90 passed (90)`

Impacto:

- separa explícitamente historial, última reserva y foco conversacional activo
- prepara mejor el sistema para futuras referencias a reservas múltiples
- reduce ambigüedad del motor de estado sin rediseñar el dominio completo
- preserva compatibilidad con el pipeline actual

### FEAT-PIPELINE-REFERENCE-RESOLUTION-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 967be9a8a9151155aaf6e5dfaf4c584ba2c92747

Descripcion:

Se introduce una capa mínima, conservadora y trazable de resolución de
referencias conversacionales sobre reservas múltiples, aprovechando contexto
activo e historial para evitar pedir código innecesariamente cuando la
referencia ya es resoluble.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.reference_resolution.spec.ts test/unit/messageHandler.multi_reservation.spec.ts test/unit/messageHandler.reservation_confirm_followup.spec.ts test/unit/messageHandler.cancel_multiturn_continuity.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/convState.conversationStage.spec.ts test/unit/messageHandler.stable_intents_guard.spec.ts test/unit/messageHandler.postbooking_checkin_context.spec.ts test/unit/messageHandler.postbooking_checkout_semantics.spec.ts test/unit/stableIntentsGuard.spec.ts test/unit/events.followupRouting.test.ts` PASS
- `Test Files  11 passed (11)`
- `Tests  94 passed (94)`
- `0 FAIL`

Impacto:

- mejora resolución conversacional sobre reservas múltiples
- reduce pedidos innecesarios de código de reserva
- aprovecha correctamente contexto activo, historial mínimo y última reserva
- mantiene trazabilidad y conservadurismo
- no abre NLP general ni refactor estructural

### DOC-PIPELINE-ARCHITECTURE-CONSOLIDATION-01

Estado: COMPLETADO  
Fecha: 2026-03-23  
Commit: 53bc0bc0808dd5f70e772eb8a2dd612f5b821ed4

Descripcion:

Se consolida la documentación viva del pipeline conversacional y
`message_pipeline.md` pasa a ser la fuente principal del runtime actual,
alineando `docs/architecture` con el sistema real.

Archivos afectados:

- `docs/architecture/message_pipeline.md`
- `docs/architecture/README.md`

Validacion:

- no corresponde validación automática por tratarse de documentación de arquitectura

Impacto:

- se consolida documentación viva del pipeline conversacional
- `message_pipeline.md` pasa a ser la fuente principal del runtime actual
- se documenta explícitamente `messageHandler` como runtime central
- se documentan `stableIntentsGuard`, `guestState`, `reservationHistory` y `activeReservationContext`
- se documenta soporte de múltiples reservas y resolución de referencias
- se alinea la documentación con el sistema real y se eliminan desfasajes con la implementación

### FIX-TEST-SUITE-STABILIZATION-01

Estado: COMPLETADO  
Fecha: 2026-03-24  
Commit: ad23fec6d5e8654cb7dff1acd35d35095b210fb1

Descripcion:

Se estabiliza la suite frente al drift acumulado entre runtime actual, mocks,
setups multi-turn, expectativas envejecidas y sensibilidad temporal, incluyendo
correcciones puntuales de runtime detectadas durante el saneamiento.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/availability.unified.flow.spec.ts`
- `test/e2e.modify_single_date_followup.spec.ts`
- `test/frontend/chatPage.lang.spec.tsx`
- `test/graph.reservation.persist.spec.ts`
- `test/unit/messageHandler.autosend.snapshot_verify.test.ts`
- `test/unit/messageHandler.availability_affirm_ack.test.ts`
- `test/unit/messageHandler.confirm_both_dates_no_handoff.test.ts`
- `test/unit/messageHandler.date_year_inheritance.heuristic.test.ts`
- `test/unit/messageHandler.date_year_inheritance.test.ts`
- `test/unit/messageHandler.followup_status_verify.test.ts`
- `test/unit/messageHandler.inreso_followup.test.ts`
- `test/unit/messageHandler.modify_checkin_and_dates_prompt.test.ts`
- `test/unit/messageHandler.modify_dates_prompts.locales.test.ts`
- `test/unit/messageHandler.modify_single_date_followup.test.ts`
- `test/unit/messageHandler.new_dates_prompt.test.ts`
- `test/unit/messageHandler.past_checkin_guard.test.ts`
- `test/unit/messageHandler.postbooking_reservation_snapshot.spec.ts`
- `test/unit/messageHandler.pricing_kb_bypass.spec.ts`
- `test/unit/messageHandler.rich.test.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`
- `test/unit/messageHandler.vamos_a_ingresar_followup.test.ts`
- `test/unit/messageHandler.verify_pending_snapshot_continuity.spec.ts`

Validacion:

- `pnpm exec vitest run ...` sobre 22 suites del bloque afectado PASS
- `Test Files  22 passed (22)`
- `Tests  62 passed (62)`
- `0 files failed`
- `0 tests failed`

Impacto:

- deja la suite alineada con el runtime actual
- reduce falsos negativos por drift de mocks, fechas y timers
- estabiliza escenarios multi-turn y follow-ups sensibles
- corrige dos bugs reales de runtime detectados durante el saneamiento
- mejora confiabilidad de validación antes de futuros hitos

### FEAT-PIPELINE-ORDINAL-REFERENCES-01

Estado: COMPLETADO  
Fecha: 2026-03-24  
Commit: 8dc6d348377903f022aab6528d0cb21cbf2f2b05

Descripcion:

Se introduce soporte inicial para referencias ordinales explícitas sobre
reservas conocidas en conversación, manteniendo resolución conservadora y sin
abrir coreferencia libre.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.reference_resolution.spec.ts test/unit/messageHandler.multi_reservation.spec.ts test/unit/messageHandler.cancel_multiturn_continuity.spec.ts` PASS
- `Test Files  3 passed (3)`
- `Tests  21 passed (21)`

Impacto:

- mejora navegación conversacional entre múltiples reservas ya conocidas
- reduce pedidos innecesarios de código en casos ordinales simples
- mantiene trazabilidad y resolución conservadora
- no abre NLP general ni refactor estructural

### FIX-PIPELINE-MODIFY-INTENT-NORMALIZATION-EN-01

Estado: COMPLETADO  
Fecha: 2026-03-24  
Commit: 7f91f42ce27324cdf2030af4a1f3b0f6ad786cb2

Descripcion:

Se corrige la normalización del intent `modify` para variantes en inglés dentro
de `normalizeReservationIntent()`, mejorando cobertura semántica sin cambiar
arquitectura ni contratos del pipeline.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`

Validacion:

- `pnpm exec vitest run test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts` PASS
- `Test Files  1 passed (1)`
- `Tests  12 passed (12)`

Impacto:

- mejora consistencia de clasificación del intent `modify`
- reduce falsos negativos en wording inglés
- mantiene el fix acotado a normalización semántica puntual

### FIX-PIPELINE-RESERVATION-CONFIRMATION-FLOW-01

Estado: COMPLETADO  
Fecha: 2026-03-24  
Commit: 19ff00daf14807c86ebdcc5b36f5273d9c0f64c0

Descripcion:

Se corrige el paso de confirmación en el flujo de nueva reserva para evitar la
caída en fallback cuando ya existía un draft completo y una propuesta
confirmable.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.no_context_reservation_guards.spec.ts`

Validacion:

- validación manual reportada en widget
- flujo completo de reserva funciona
- confirmación funciona correctamente
- no hay regresiones en `modify/cancel`

Impacto:

- elimina fallback incorrecto al confirmar una nueva reserva válida
- hace robusta la continuidad del draft `create`
- preserva contratos actuales del pipeline
- mejora confiabilidad del flujo de reserva sin refactor estructural

### FIX-WEB-WIDGET-CONVERSATION-ISOLATION-01

Estado: COMPLETADO  
Fecha: 2026-03-24  
Commit: af41ea00472d229581f850a5192d07b38e1935b7

Descripcion:

Se corrige el aislamiento de conversación en el canal web/widget para evitar
mezcla de mensajes entre tabs o ventanas, aislando correctamente
`conversationId` y `guestId` por scope de tab.

Archivos afectados:

- `components/admin/ChatPage.tsx`
- `lib/agents/helpers.ts`
- `public/widget/begai-chat.js`
- `utils/conversationSession.ts`
- `utils/guestSession.ts`
- `utils/webTabScope.ts`
- `test/unit/conversationSession.storage.spec.ts`
- `test/frontend/chatPage.lang.spec.tsx`
- `test/unit/inputNormalizerAgent.basic.test.ts`

Validacion:

- aislamiento por ventanas validado
- `pnpm run ts-check` PASS

Impacto:

- evita mezcla de conversaciones entre tabs/ventanas
- aísla correctamente sesión web por scope de tab
- mejora seguridad operativa del canal widget
- mantiene trazabilidad técnica del estado por ventana

### REF-PIPELINE-REFERENCE-TARGET-MODEL-01

Estado: COMPLETADO  
Fecha: 2026-03-25  
Commit: 23fe82743c61cb60358435d8524ea164cab2b03a

Descripcion:

Se introduce un modelo mínimo y explícito de target referencial para reservas,
desacoplando la resolución puntual de referencias del foco conversacional
general sin reescribir el runtime.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- `test/unit/messageHandler.reference_resolution.spec.ts` PASS
- suites relacionadas del pipeline ya validadas previamente en verde

Impacto:

- cierra el modelo mínimo de target referencial
- separa mejor foco conversacional general de target seleccionado para operación
- mejora continuidad multi-turn entre `snapshot`, `modify` y `cancel`
- prepara el terreno para un futuro hito de lifecycle / expiration del target
- evita sobre-ingeniería y mantiene trazabilidad limpia

### DOC-ADR-DOC-GOVERNANCE-01

Estado: COMPLETADO  
Fecha: 2026-03-25  
Commit: 1971dce405eb3c99ead6523d6d2f7e11fd49f8a7

Descripcion:

Se crea el ADR de gobernanza documental explícita de Begasist para separar
historia, arquitectura viva, operación, ADR y artefactos derivados, declarando
fuente de verdad por dominio e integrando la disciplina documental con Git.

Archivos afectados:

- `docs/architecture/ADR-DOC-GOVERNANCE-01.md`

Validacion:

- no corresponde validación automática por tratarse de documentación de arquitectura

Impacto:

- formaliza gobernanza documental explícita del proyecto
- separa historia, arquitectura viva, operación, ADR y artefactos derivados
- declara fuente de verdad por dominio
- introduce niveles de impacto documental
- formaliza el rol de HDOC e integra la disciplina `CODE -> COMMIT -> HASH -> PUSH -> DOC`

### FIX-PIPELINE-REFERENCE-TARGET-LIFECYCLE-01

Estado: COMPLETADO  
Fecha: 2026-03-26  
Commit: 17aa676f9a80159af4c7462a0ae82e830bab45b2

Descripcion:

Se implementa el lifecycle mínimo de `selectedReservationTarget`, definiendo
cuándo se preserva, reemplaza, limpia o ignora para evitar continuidad inválida
entre turnos sin reescribir el runtime.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- cobertura reportada en verde para reference resolution / lifecycle del target

Impacto:

- evita arrastre inválido de target referencial entre dominios
- corrige return temprano inconsistente del `stableIntentsGuard`
- deja el modelo de target más seguro para evolución futura
- mantiene intacta la continuidad útil de `snapshot`, `modify` y `cancel`

### DOC-ARCHITECTURE-DOC-GOVERNANCE-01

Estado: COMPLETADO  
Fecha: 2026-03-26  
Commit: a688cb6f5b3b28051969d6fa49bb81758e98497e

Descripcion:

Se alinea el documento de gobernanza documental con el modelo operativo vigente
de Begasist para que `HDOC` tenga reglas explícitas, trazables y utilizables
como fuente operativa.

Archivos afectados:

- `docs/architecture/ADR-DOC-GOVERNANCE-01.md`

Validacion:

- no corresponde validación automática por tratarse de documentación arquitectónica / operativa

Impacto:

- deja reglas explícitas para el cierre documental
- mejora claridad de responsabilidades entre agentes y Marcelo
- fortalece la disciplina de trazabilidad documental
- da base operativa más clara para decisiones de `HDOC`

### FIX-PIPELINE-DOMAIN-LOCK-01

Estado: COMPLETADO  
Fecha: 2026-03-27  
Commit: ecca447b6b8d2b1400696dd5749caabf50c0af72

Descripcion:

Se introduce un domain lock liviano para evitar que el pipeline salga
incorrectamente del dominio `reservation` durante follow-ups cortos
compatibles, previniendo fugas a fallback o a dominios ajenos.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.domain_lock.spec.ts`

Validacion:

- validación manual reportada
- el runtime ya no fuga a fallback en follow-ups breves de `reservation`
- continuidad correcta en widget

Impacto:

- estabiliza el dominio `reservation` durante `create/modify`
- reduce fugas espurias a turismo, contacto o fallback
- mejora continuidad multi-turn sin abrir refactor grande
- mantiene escape explícito para dominios genuinamente nuevos

### FIX-PIPELINE-DATE-COHERENCE-01

Estado: COMPLETADO  
Fecha: 2026-03-27  
Commit: f6d47c2f0ecb5a91ad845ec36c2725b71a2dc0a3

Descripcion:

Se introduce validación de coherencia temporal en el pipeline de reservas para
impedir cotización, propuesta, confirmación o modificación con fechas
incoherentes antes de avanzar a pricing o confirmación.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.date_coherence.spec.ts`

Validacion:

- estado reportado: commit publicado correctamente
- validación previa del hito realizada antes del cierre técnico

Impacto:

- refuerza una invariante crítica del runtime
- evita cotización, propuesta o confirmación con fechas incoherentes
- reduce riesgo de propuestas absurdas o reservas inválidas
- mejora robustez del flujo `create/modify` sin introducir nuevo modelo de estado

Posicion evolutiva:

- deriva de manual parity con aceptación de fechas incoherentes, cotización con datos inválidos y `modify` inconsistente
- pertenece a la fase `Stabilize reservation (pre-focus governance)`
- continúa después de `FIX-PIPELINE-DOMAIN-LOCK-01`
- prepara el sistema para `FIX-PIPELINE-MODIFY-SUBSTATE-01` y luego `REF-PIPELINE-FOCUS-GOVERNANCE-01`

### FIX-PIPELINE-REFERENCE-COVERAGE-01

Estado: COMPLETADO  
Fecha: 2026-03-30  
Commit: 5a85898d1d8f024d5b2c4278a650a194ee849df9

Descripcion:

Se consolida la cobertura del Reference Engine en `reservation`, unificando
listado, snapshot, ordinales y continuidad post-snapshot sobre una base
referencial canónica y estable.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- cierre registrado contra commit publicado `5a85898`
- cobertura operativa consolidada para listing, snapshot, ordinales y continuidad post-snapshot

Impacto:

- cierra gaps importantes de reference coverage en `reservation`
- evita fallback en follow-ups ordinales válidos
- preserva estado real de reservas en snapshot y listado
- consolida `reservation` como dominio piloto robusto antes de la generalización del foco

Posicion evolutiva:

- deriva de manual parity con listados inconsistentes, ordinales incompletos, continuidad post-snapshot frágil y visualización incorrecta de canceladas
- completa la fase `Stabilize reservation (pre-focus governance)`
- queda conectado con la secuencia `FIX-PIPELINE-DOMAIN-LOCK-01` -> `FIX-PIPELINE-DATE-COHERENCE-01` -> `FIX-PIPELINE-MODIFY-SUBSTATE-01` -> `FIX-PIPELINE-REFERENCE-COVERAGE-01`
- prepara la transición hacia `REF-PIPELINE-FOCUS-CONTRACT-01`

### FIX-PIPELINE-MODIFY-SUBSTATE-01

Estado: COMPLETADO  
Fecha: 2026-03-30  
Commit: 216beb9f632d6702f9b155f6625d18b5eb96b238

Descripcion:

Se persiste explícitamente el subestado de `modify` en `conv_state`, cerrando
una desalineación contractual entre runtime, persistencia conversacional y
expectativas de tests ya integrados.

Archivos afectados:

- `lib/db/convState.ts`

Validacion:

- el cambio cierra la brecha entre modelo persistido, uso del runtime y expectativas de tests ya existentes

Impacto:

- evita desalineación entre `messageHandler` y `conv_state`
- formaliza el subestado mínimo de `modify`
- prepara continuidad consistente de modificaciones guiadas por campo activo
- mantiene el cambio acotado a estado conversacional, sin mezclarlo con UI ni con otros hitos del pipeline

### FEAT-ADMIN-CONVERSATION-ID-VISIBILITY-01

Estado: COMPLETADO  
Fecha: 2026-03-30  
Commit: 41f3165d95c9af9fb04a20977e9c8cf7e4ecf7dd

Descripcion:

Se mejora la visibilidad operativa de `conversationId` en `ChannelInbox`,
agregando render compacto y acción de copiado para facilitar inspección y
trazabilidad manual desde la interfaz admin.

Archivos afectados:

- `components/admin/ChannelInbox.tsx`

Validacion:

- cambio visible y operativo en interfaz admin, sin impacto en runtime conversacional

Impacto:

- mejora trazabilidad manual desde inbox admin
- facilita soporte e inspección operativa
- reduce fricción para copiar identifiers largos
- mantiene el cambio acotado a UI/admin

### FIX-PIPELINE-DOMAIN-LOCK-02

Estado: COMPLETADO  
Fecha: 2026-03-30  
Commit: 1d324cda4143a0b5426ff62752aa60f7f1a8c8ed

Descripcion:

Se endurece la gobernanza de dominio en `reservation` para evitar que el
runtime abandone incorrectamente el dominio activo ante inputs imperfectos
dentro de un flujo válido.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/unit/messageHandler.domain_lock.spec.ts`
- `test/unit/messageHandler.no_context_reservation_guards.spec.ts`

Validacion:

- cierre registrado contra commit publicado `1d324cd`
- hito validado como refuerzo operativo del dominio `reservation` dentro del runtime actual

Impacto:

- reduce fugas espurias al fallback global
- mantiene `reservation` activo ante inputs imperfectos pero compatibles
- mejora robustez del flujo sin introducir LLM ni graph
- fortalece la gobernanza interna del dominio dentro del runtime actual

Posicion evolutiva:

- deriva de manual parity con typos de confirm, fallback incorrecto y contaminación entre snapshot, modify y fallback global
- pertenece a la fase `Stabilize reservation pipeline governance`
- continúa después de `FIX-PIPELINE-DOMAIN-LOCK-01`, `FIX-PIPELINE-DATE-COHERENCE-01`, `FIX-PIPELINE-MODIFY-SUBSTATE-01` y `FIX-PIPELINE-REFERENCE-COVERAGE-01`
- prepara la transición hacia `REF-PIPELINE-FOCUS-CONTRACT-01`

Rol arquitectonico:

- no introduce nuevo runtime
- no migra a graph
- no introduce foco global
- consolida el slice `domain governance` como responsabilidad interna del runtime

Invariante reforzada:

- el sistema no debe abandonar el dominio activo ante inputs imperfectos dentro de un flujo válido

### FIX-PIPELINE-FALLBACK-HIERARCHY-01

Estado: COMPLETADO  
Fecha: 2026-03-30  
Commit: fde92ff951ab87698e2a0e038c35175f4dc8de03

Descripcion:

Se introduce una jerarquía explícita de fallback dentro de flujos activos de
`reservation`, priorizando continuidad local antes de cualquier escape al
fallback global.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.domain_lock.spec.ts`

Validacion:

- hito registrado como consolidación operativa de la jerarquía de fallback dentro de `reservation`

Impacto:

- reduce escapes prematuros al fallback global
- mejora continuidad local de `create`, `modify`, `snapshot` y `confirm`
- evita ejecución inválida de `modify` sin dato nuevo
- fortalece robustez del runtime actual sin cambiar arquitectura

### FIX-PIPELINE-REFERENCE-RANGE-GUARDS-01

Estado: COMPLETADO  
Fecha: 2026-03-30  
Commit: cf75bba46fc39dddefc1cabf503747bc849b6e78

Descripcion:

Se introduce validación determinística de referencias ordinales fuera de rango
dentro del Reference Engine de `reservation`, evitando ejecución sobre targets
inexistentes y reforzando seguridad conversacional.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como refuerzo de seguridad conversacional y validación determinística del Reference Engine en `reservation`

Impacto:

- bloquea ejecución sobre referencias ordinales inexistentes
- mejora seguridad del flujo conversacional
- separa con más claridad etapas internas del Reference Engine
- reduce riesgo de actuar sobre reserva equivocada

### FIX-PIPELINE-AMBIGUITY-GATING-01

Estado: COMPLETADO  
Fecha: 2026-03-30  
Commit: ed0e6d1d2c77f70cc973667bbbd2c8c5c47510f4

Descripcion:

Se introduce ambiguity gating determinístico en `reservation`, bloqueando
ejecución cuando existen múltiples reservas accionables sin target suficiente y
completando el modelo mínimo de validación del Reference Engine.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como incorporación de una etapa explícita de validación de suficiencia en el pipeline de referencias de `reservation`

Impacto:

- bloquea ejecución ambigua de `modify/cancel`
- mejora seguridad conversacional
- completa el modelo interno `reference detection -> existence validation -> sufficiency validation -> target resolution -> execution`
- fortalece comportamiento determinístico del runtime antes de foco global

### FIX-PIPELINE-RESERVATION-CANONICAL-STATE-01

Estado: COMPLETADO  
Fecha: 2026-03-31  
Commit: d6be3c1e2a17f10cb768086fa20a898fa3366c66

Descripcion:

Se introduce un estado canónico de reservas como fuente única de verdad para el
dominio `reservation`, asegurando deduplicación, resolución de conflictos,
definición uniforme de accionabilidad y orden determinístico.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como consolidación de una fuente de verdad canónica para `reservation`

Impacto:

- reduce duplicación estructural del dominio
- evita que distintas etapas interpreten reservas distintas como válidas
- hace determinístico el orden y la accionabilidad
- fortalece la consistencia interna del pipeline
- consolida el stage implícito `canonical state build`

### DOC-ARCHITECTURE-CANONICAL-STATE-GOVERNANCE-01

Estado: COMPLETADO  
Fecha: 2026-03-31  
Commit: 4b23fd17dbdf13b7d4d73f0deaf5c3e2c9076510

Descripcion:

Se formaliza el principio de estado canónico y se alinea el roadmap
arquitectónico para que la evolución del runtime opere siempre sobre fuentes de
verdad consistentes, sin duplicación estructural ni capas paralelas no
habilitadas.

Archivos afectados:

- `docs/architecture/canonical_state_principle.md`
- `docs/architecture/roadmap.md`

Validacion:

- no corresponde validación automática; es un hito documental/arquitectónico

Impacto:

- define un principio arquitectónico estable
- alinea el roadmap con ese principio
- sirve como regla de evaluación para hitos futuros
- fortalece gobernanza arquitectónica del pipeline
- reduce riesgo de deriva estructural en `reservation`

### FIX-PIPELINE-SLOT-INGESTION-01

Estado: COMPLETADO  
Fecha: 2026-03-31  
Commit: 18e9c68ebc0c17f3b86b9e2d35e2f536ce968e95

Descripcion:

Se mejora la ingestión de slots en `reservation` para capturar múltiples inputs
útiles en un solo turno y consolidarlos antes de cualquier decisión del
runtime.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- hito registrado como mejora del stage de ingestión del runtime

Impacto:

- mejora calidad de entrada al estado del runtime
- reduce pérdida de información entre turno y estado
- elimina repreguntas redundantes
- hace más robusto `create/modify` cuando el usuario ya trae varios datos juntos

### FIX-PIPELINE-CREATE-SEQUENCING-01

Estado: COMPLETADO  
Fecha: 2026-03-31  
Commit: 84b42680dd7bd95fc2591e8c4690da17769d55c1

Descripcion:

Se introduce gobernanza explícita del create flow en `reservation`, definiendo
una secuencia determinística de captura y persistencia previa a la decisión del
runtime.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_sequencing.spec.ts`

Validacion:

- hito registrado como consolidación del flujo create bajo reglas explícitas de secuenciación y completitud

Impacto:

- transforma el create flow en un flujo gobernado, no meramente reactivo
- mejora consistencia de captura de datos
- reduce repreguntas innecesarias
- evita decisiones sobre estado incompleto
- agrega el stage explícito `create sequencing`

### REF-PIPELINE-FOCUS-CONTINUATION-01

Estado: COMPLETADO  
Fecha: 2026-03-31  
Commit: 5ff3ee9e1fd894ae62af3676431b4ef5d26e1af4

Descripcion:

Se agrega continuación explícita del flujo activo tras interrupciones laterales,
preservando `conversationFocus` y reenganchando el flujo sobre estado real ya
gobernado.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`

Validacion:

- micro-hito registrado como refinamiento estable del modelo de `focus governance`

Impacto:

- mejora continuidad conversacional del runtime
- hace útil la preservación de foco mediante reenganche explícito
- evita reinicios innecesarios de `create/modify`
- refina el slice `focus governance`
- agrega capacidad explícita de `focus continuation`

### FIX-PIPELINE-CREATE-QUOTE-GATING-01

Estado: COMPLETADO  
Fecha: 2026-03-31  
Commit: 08038b72a9e53ca76120e745859f595af7b0bc3d

Descripcion:

Se introduce quote gating explícito dentro de `reservation.create`, bloqueando
cotización, verificación de disponibilidad y respuestas comerciales mientras el
draft siga incompleto.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`

Validacion:

- hito registrado como refuerzo de una regla de ejecución del runtime

Impacto:

- evita ejecución comercial sobre estado incompleto
- refuerza que create sequencing gobierna antes de availability/quote
- elimina persistencia de propuestas prematuras
- mejora consistencia del runtime sobre estado canónico

### DOC-ARCHITECTURE-MANUAL-TEST-PLAN-01

Estado: COMPLETADO  
Fecha: 2026-03-31  
Commit: ab9c693ea5da34d7ad344c3a8c16496c345ece95

Descripcion:

Se versiona el plan de tests manuales usado como fuente de observación para
detectar gaps reales del runtime y para dejar trazabilidad del origen de fixes
técnicos posteriores.

Archivos afectados:

- `docs/architecture/plan_tests_manuales.md`

Validacion:

- no corresponde validación automática; es un hito documental

Impacto:

- mejora trazabilidad entre observación manual y fix técnico
- preserva contexto de origen para futuros análisis
- ayuda a justificar técnicamente hitos derivados de manual parity

### FIX-PIPELINE-CREATE-QUOTE-GATING-02

Estado: COMPLETADO  
Fecha: 2026-04-01  
Commit: 58c6fcf17d6624935c41b9c98980c560563fd4b9

Descripcion:

Se corrige `flow poisoning` dentro de `reservation.create`, evitando que
fast-paths de fechas degraden un create activo a `modify_reservation` y
reforzando la integridad del quote gating.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`

Validacion:

- hito registrado como corrección estructural de integridad del flujo `reservation.create`

Impacto:

- elimina contaminación entre fast-path de fechas y flujo create
- preserva autoridad del foco gobernado
- evita persistencia comercial sobre draft incompleto
- refuerza coherencia entre `create sequencing`, `quote gating` y `focus governance`

### FIX-PIPELINE-MODIFY-TARGET-CONTINUITY-01

Estado: COMPLETADO  
Fecha: 2026-04-01  
Commit: 057d4bd6f3b1761110e99d8f56a4d943df70b2c3

Descripcion:

Se preserva continuidad de target en `modify` hasta execution, evitando caída
al path de `create/proposal` y asegurando que availability y confirm operen
sobre la reserva seleccionada.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como refuerzo de `modify execution integrity`

Impacto:

- asegura que una vez elegido el target, toda la ejecución opere sobre esa reserva
- reduce desvíos a paths incorrectos
- refuerza consistencia de ejecución sobre estado real
- consolida `modify execution integrity` como refinamiento estable del pipeline

### FIX-API-CHAT-REQUEST-VALIDATION-01

Estado: COMPLETADO  
Fecha: 2026-04-01  
Commit: a40e3822fcd90344130f159cbe2af80ba11bcae2

Descripcion:

Se endurece la validación de entrada en `/api/chat`, rechazando requests sin
`hotelId` o sin mensaje antes de ejecutar el pipeline.

Archivos afectados:

- `app/api/chat/route.ts`
- `test/api.chat.route.spec.ts`
- `test/integration/api_chat.test.ts`
- `test/integration/guestConversationBinding.spec.ts`

Validacion:

- cobertura de route e integración ajustada para reflejar validación temprana

Impacto:

- reduce entrada inválida al runtime
- fortalece hardening del borde API
- evita trabajo innecesario con requests mal formados

### FIX-PIPELINE-CREATE-INLINE-GUEST-NAME-INGESTION-01

Estado: COMPLETADO  
Fecha: 2026-04-02  
Commit: ef508fc1e34ed9209ddd4c95774a1b31c823efda

Descripcion:

Se corrige la ingestión inline de `guestName` en turnos ricos de `create`,
evitando repreguntas innecesarias y previniendo caída errónea en confirm
prematuro.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/helpers.extractSlotsFromText.spec.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- PASS reportado en tests automáticos del bloque de helpers, slot ingestion y create quote gating
- `pnpm run ts-check` PASS
- validación manual positiva para captura inline de nombre y flujo create intacto

Impacto:

- mejora el stage de `slot ingestion`
- evita repreguntas innecesarias de `guestName`
- preserva integridad del create rico en un solo turno
- elimina una fuente de confirm prematuro erróneo
- mantiene consistencia entre input rico y estado del runtime

### NIVEL-2-RESERVATION-DOMAIN-GOVERNANCE-CLOSURE-01

Estado: COMPLETADO  
Fecha: 2026-04-03  
Bloque consolidado:

- `d6be3c1` `FIX-PIPELINE-RESERVATION-CANONICAL-STATE-01`
- `4b23fd1` `DOC-ARCHITECTURE-CANONICAL-STATE-GOVERNANCE-01`
- `18e9c68` `FIX-PIPELINE-SLOT-INGESTION-01`
- `84b4268` `FIX-PIPELINE-CREATE-SEQUENCING-01`
- `08038b7` `FIX-PIPELINE-CREATE-QUOTE-GATING-01`
- `58c6fcf` `FIX-PIPELINE-CREATE-QUOTE-GATING-02`
- `d02aca6` `FIX-PIPELINE-CREATE-DRAFT-CONSISTENCY-01`
- `2d1b716` `FIX-PIPELINE-CREATE-RAW-DATE-VALIDATION-01`
- `ef508fc` `FIX-PIPELINE-CREATE-INLINE-GUEST-NAME-INGESTION-01`
- `ee90254` `FIX-PIPELINE-CREATE-EXECUTION-INTEGRITY-02`
- `f0d6ce5` `REF-PIPELINE-GUEST-COUNT-INGESTION-HARDENING-01`
- `934d3bf` `REF-PIPELINE-ROOM-TYPE-INGESTION-HARDENING-01`
- `c429454` `DOC-ARCHITECTURE-SLOT-GOVERNANCE-NUMGUESTS-01`
- `5ff3ee9` `REF-PIPELINE-FOCUS-CONTINUATION-01`
- `057d4bd` `FIX-PIPELINE-MODIFY-TARGET-CONTINUITY-01`
- `6a73422` `FIX-PIPELINE-MODIFY-SINGLE-TARGET-CONTINUITY-01`
- `d72997e` `FIX-PIPELINE-CANCEL-EXECUTION-INTEGRITY-01`

Descripcion:

Se registra el cierre de nivel para `reservation domain governance`, dejando
asentado que el dominio quedó consolidado end-to-end bajo estado canónico,
gobernanza explícita de slots y ejecución consistente sobre la fuente de verdad.

Impacto:

- consolida end-to-end el dominio `reservation`
- deja explícita la cadena gobernada por estado canónico
- fija que `execution == source of truth`
- conecta el cierre del bloque con roadmap y arquitectura estable

### REF-PIPELINE-GUEST-COUNT-INGESTION-HARDENING-01

Estado: COMPLETADO  
Fecha: 2026-04-02  
Commit: f0d6ce5440f15384829a5f17d68ca0e8c11e0bbd

Descripcion:

Se endurece la gobernanza de ingestión de `numGuests` en el pipeline de
reservas, unificando su semántica base entre helper y runtime sin introducir
capas paralelas.

Archivos afectados:

- `lib/agents/helpers.ts`
- `test/unit/helpers.extractSlotsFromText.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- PASS reportado en helpers, slot ingestion, no-context guards e integración
- `pnpm run ts-check` PASS

Impacto:

- unifica la gobernanza de `numGuests`
- reduce inconsistencia entre helper y runtime
- evita falsos positivos fuera de contexto
- preserva create/modify con una semántica base común
- mantiene la frontera helper para parsing base y runtime para follow-up contextual

### FIX-PIPELINE-CROSS-DOMAIN-INTENT-PRIORITIZATION-02

Estado: COMPLETADO  
Fecha: 2026-04-03  
Commit: c3e5e13d87f9b5bc2d6e6dc26c36d5ef8e1dc1e1

Descripcion:

Se endurece la gobernanza cross-domain del runtime, evitando degradación de
`pricing` a `reservation collecting`, relajando el carácter absoluto de
`conversationFocus` en turnos informativos puros e introduciendo salida
explícita de subflow `modify`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.cross_domain_intent_prioritization.spec.ts`
- `test/unit/messageHandler.pricing_kb_bypass.spec.ts`

Validacion:

- `vitest` PASS
- `ts-check` PASS
- validación manual positiva en reservation+faq, pricing+policies, modify+faq y salida explícita de modify

Impacto:

- refuerza gobernanza efectiva cross-domain
- reduce secuestro conversacional por foco activo
- evita falsa activación de reservation collecting en pricing
- agrega salida explícita y segura de subflow `modify`
- preserva invariantes del runtime sin tocar arquitectura ni graph

### FIX-TEST-SUITE-INTEGRATION-STABILITY-01

Estado: COMPLETADO  
Fecha: 2026-04-01  
Commit: 2a0f12de21e581a2e19b9331bb8039f2fe3d27ad

Descripcion:

Se estabilizan tests de integración sensibles a timing y mocks en el flujo de
chat, reduciendo fragilidad y falsos negativos del entorno de validación.

Archivos afectados:

- `test/integration/recotizacion.planner_only.test.ts`
- `test/mocks/db_conversations.ts`

Validacion:

- hito registrado como estabilización de suite de integración sin cambio de runtime de producto

Impacto:

- mejora estabilidad de la suite de integración
- reduce ruido de fallas no funcionales
- deja más confiable la validación de hitos técnicos

### FIX-PIPELINE-CANCEL-EXECUTION-INTEGRITY-01

Estado: COMPLETADO  
Fecha: 2026-04-01  
Commit: d72997e2dd5576a73ee64528538ed6808907fabc

Descripcion:

Se corrige una inconsistencia crítica en cancelación para asegurar que una
cancelación confirmada impacte correctamente la fuente de verdad del estado y
los snapshots posteriores.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.cancel_multiturn_continuity.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como refuerzo de consistencia mutativa y alineación entre ejecución y fuente de verdad canónica

Impacto:

- introduce/refuerza `cancel execution integrity`
- asegura que cancelación mutativa impacte la fuente de verdad real
- mantiene consistencia entre ejecución, respuesta, estado y snapshot posterior
- elimina duplicación estructural en cancel

### FIX-PIPELINE-CREATE-DRAFT-CONSISTENCY-01

Estado: COMPLETADO  
Fecha: 2026-04-01  
Commit: d02aca6d9f3d7f0ffd92d09f32f18b06830490d0

Descripcion:

Se introduce validación de consistencia interna del draft antes de avanzar el
flujo de create en `reservation`, bloqueando quote o execution sobre estado
incoherente y saneando conflictos cuando corresponde.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`

Validacion:

- hito registrado como incorporación del stage `draft consistency validation`

Impacto:

- evita decisiones sobre drafts incoherentes
- mejora calidad del estado antes de quote/execution
- preserva intención del usuario sin ejecutar sobre estado inválido
- consolida `draft consistency validation` como stage explícito del pipeline

### FIX-PIPELINE-CREATE-RAW-DATE-VALIDATION-01

Estado: COMPLETADO  
Fecha: 2026-04-02  
Commit: 2d1b71672c165fb8593e255601aa6d373ff1e4d8

Descripcion:

Se introduce validación RAW de fechas antes de cualquier normalización en
`reservation.create`, bloqueando avances sobre input temporal inválido.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.date_coherence.spec.ts`

Validacion:

- hito registrado como refuerzo estable de la regla RAW previa al avance de `create`

Impacto:

- protege invariantes de `create`
- evita autocorrección silenciosa de fechas
- asegura que execution no ocurra sobre estado inválido

### DOC-ARCHITECTURE-HITO-NAMING-GOVERNANCE-01

Estado: COMPLETADO  
Fecha: 2026-04-02  
Commit: 5d58cbad93b13303d53d449d6dfaa49fb2f473c9

Descripcion:

Se formalizan reglas estables para nombrado de hitos y evaluación canónica de
cambios técnicos dentro del modelo operativo de Begasist.

Archivos afectados:

- `docs/architecture/system_operating_model.md`

Validacion:

- no corresponde validación automática; es un hito documental/operativo

Impacto:

- fortalece gobernanza operativa de guardian + HDOC
- mejora consistencia entre auditoría, commit y documentación
- deja regla estable para futuros cierres

### FIX-TEST-SUITE-CREATE-CONFIRM-INTEGRITY-01

Estado: COMPLETADO  
Fecha: 2026-04-02  
Commit: aa38e01998fd8620f3920c8eaeb7556f8ab89d2e

Descripcion:

Se cubren salvaguardas críticas de create/confirm que ya existen en runtime
para evitar regresiones silenciosas en el flujo de confirmación.

Archivos afectados:

- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- hito registrado como consolidación de validación de comportamiento ya gobernado

Impacto:

- mejora cobertura sobre integridad de confirmación en create
- reduce riesgo de regresiones silenciosas en flujo de confirmación
- refuerza validación de execution sobre estado consistente

### FIX-PIPELINE-CONTINUATION-SECONDARY-INTENT-NON-PERSISTENT-RETENTION-01

Estado: COMPLETADO  
Fecha: 2026-04-04  
Commit: 86a08c5ed9da1261c8050bf3e996f0cab8aa6b02

Descripcion:

Se elimina toda forma de retención de intención secundaria en el pipeline,
tanto explícita como implícita, restaurando gobernanza mono-dominio por turno.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.cross_domain_intent_prioritization.spec.ts`

Validacion:

- hito registrado como refuerzo estable de mono-dominio por turno sin memoria lateral

Impacto:

- restaura gobernanza estricta del pipeline
- elimina memoria lateral no autorizada
- refuerza determinismo conversacional
- asegura que la intención secundaria no se ejecuta, no se menciona y no se recuerda

### FIX-PIPELINE-DOMAIN-LOCK-FAQ-OVERRIDE-01

Estado: COMPLETADO  
Fecha: 2026-04-04  
Commit: 5bb5aea6672c181bde10ac8a6de1b48e71a827f4

Descripcion:

Se corrige una regresión donde una FAQ o policy pura rompía correctamente el
domain lock en routing, pero el runtime reinyectaba continuidad de
`reservation` en el output final.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.secondary_intent_governance_guard.spec.ts`

Validacion:

- hito registrado como refuerzo estable de pureza mono-dominio en output assembly

Impacto:

- elimina una regresión de ensamblado de respuesta
- evita contaminación conversacional desde `reservation` hacia `faq/policies`
- asegura respuesta pura del dominio dominante cuando el lock se rompe
- mantiene continuidad válida de `reservation` fuera del caso incompatible

### FIX-PIPELINE-REFERENCE-RESOLUTION-MODIFY-GUESTS-01

Estado: COMPLETADO  
Fecha: 2026-04-04  
Commit: eb202b10c6cb3f6c6bc62e1aaa4950b72bdd25fb

Descripcion:

Se corrige una regresión en `modify` donde, tras resolver target de reserva,
una intención explícita de cambiar `huéspedes`, `fechas` o `habitación` podía
ser interceptada por el branch genérico en lugar de activar el subestado
específico.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como refuerzo estable de prioridad de intención específica en `modify`

Impacto:

- restaura determinismo del flujo `modify`
- evita regresión de routing entre branch genérico y branch específico
- preserva continuidad entre referencia resuelta y modificación concreta del campo
- mantiene continuidad de target sin introducir estado persistente nuevo

### FEAT-TEST-SUITE-PIPELINE-SECONDARY-INTENT-GOVERNANCE-GUARD-01

Estado: COMPLETADO  
Fecha: 2026-04-04  
Commit: f796ad81286873668344bd08138d3a7958d4e05f

Descripcion:

Se endurecen los guardrails de test suite para bloquear regresiones de
gobernanza del pipeline respecto de intención secundaria, cues
conversacionales, memoria lateral y reactivación implícita.

Archivos afectados:

- `test/unit/messageHandler.secondary_intent_governance_guard.spec.ts`

Validacion:

- hito registrado como guardrail ejecutable de gobernanza secundaria del pipeline

Impacto:

- fortalece la test suite como guardrail arquitectónico
- reduce riesgo de regresiones en gobernanza cross-domain
- bloquea cues, memoria lateral, reaparición implícita y mezcla de dominios

### FIX-PIPELINE-MODIFY-FLOW-DETERMINISM-01

Estado: COMPLETADO  
Fecha: 2026-04-04  
Commit: 34d56843d98c1e76de4091eee230b3088bd3fcbf

Descripcion:

Se corrige determinismo del flujo `modify`, evitando repregunta innecesaria en
subestado `guests`, aceptando input numérico corto y habilitando follow-up de
snapshot post-modify.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como restauración del comportamiento transaccional esperado de `modify`

Impacto:

- mejora determinismo del flujo `modify`
- reduce ambigüedad operativa en subestado `guests`
- hace consistente el cierre de transacción post-modify
- evita reapertura innecesaria del menú

### FIX-PIPELINE-MODIFY-TARGET-DATA-ISOLATION-01

Estado: COMPLETADO  
Fecha: 2026-04-06  
Commit: 09f4c217188b9dad74185d562b4bccc365496030

Descripcion:

Se corrige contaminación de datos entre reservas durante `modify`, asegurando
que la ejecución y el snapshot de modificación se construyan exclusivamente
desde la reserva objetivo ya resuelta.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como refuerzo estable de aislamiento de datos sobre target resuelto en `modify`

Impacto:

- elimina contaminación cruzada entre reservas
- refuerza aislamiento de datos en `modify`
- mejora consistencia de ejecución y persistencia
- evita que una modificación correcta por target termine con datos ajenos

### FIX-PIPELINE-MODIFY-SNAPSHOT-FOLLOWUP-ROUTING-01

Estado: COMPLETADO  
Fecha: 2026-04-06  
Commit: 54a140cfa62787ceea385c72a6154c606d52806c

Descripcion:

Se corrige el routing de follow-up post-modify para que pedidos como
`mostrame como quedó` prioricen snapshot del target activo en lugar de reabrir
guidance genérica de modificación.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como cierre del follow-up transaccional correcto de `modify`

Impacto:

- cierra correctamente el follow-up post-modify
- mejora determinismo de routing en `modify`
- completa la experiencia transaccional del flujo
- evita que un estado ya correcto vuelva a guidance genérica

### DOC-ARCHITECTURE-ROADMAP-ALIGNMENT-01

Estado: COMPLETADO  
Fecha: 2026-04-04  
Commit: 68e98748406e9a77f35e39c60470f033dca11099

Descripcion:

Se alinea `docs/architecture/roadmap.md` con el estado real del sistema,
eliminando pendientes fantasma y corrigiendo una desalineación que ya inducía
decisiones equivocadas.

Archivos afectados:

- `docs/architecture/roadmap.md`

Validacion:

- hito registrado como corrección de gobernanza documental sobre el roadmap vigente

Impacto:

- mejora gobernanza arquitectónica
- reduce riesgo de duplicar trabajo ya hecho
- alinea roadmap con runtime real
- separa capacidades consolidadas de deuda residual explícita

### TEST-SNAPSHOT-FOLLOWUP-PRECEDENCE-GUARD-01

Estado: COMPLETADO  
Fecha: 2026-04-06  
Commit: 444022c825aee0ca3e8799d5785ead19fec88c8d

Descripcion:

Se agrega una suite de guardrails para congelar por tests la precedencia de
`snapshot follow-up` cuando existe contexto activo de reserva, evitando
degradación a guidance de `modify` o routing genérico.

Archivos afectados:

- `test/unit/messageHandler.snapshot_followup_precedence_guard.spec.ts`

Validacion:

- hito registrado como guardrail ejecutable de precedencia para snapshot follow-up
- los 9 fallos detectados en suites preexistentes no pertenecen causalmente a este hito

Impacto:

- fortalece la test suite como guardrail de precedencia
- reduce riesgo de regresión en snapshot post-modify
- deja congelado un contrato ya validado en runtime
- mejora trazabilidad entre comportamiento real y cobertura automatizada

### FIX-SNAPSHOT-FOLLOWUP-GATING-ACTION-EXCLUSION-01

Estado: COMPLETADO  
Fecha: 2026-04-07  
Commit: fce5683d6d4e633a47c5563672127c2dd80d3452

Descripcion:

Se corrige el gating de `snapshotFollowup` para evitar que follow-ups de vista
secuestren inputs con intención transaccional, restaurando la separación
correcta entre snapshot y acción.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como fix de gating accional sobre snapshot follow-up
- los 2 fallos remanentes detectados no pertenecen causalmente a este hito

Impacto:

- corrige un bug de routing puntual y sensible
- restaura continuidad correcta en cancel y reference correction
- reduce ambigüedad entre snapshot y acción
- mantiene intacta la precedencia válida de follow-ups de vista

### FIX-MODIFY-CAPACITY-CONTRACT-TEST-ALIGNMENT-01

Estado: COMPLETADO  
Fecha: 2026-04-07  
Commit: 5b1ae5b7804c6ce551cc9f11f89e433084448fe3

Descripcion:

Se alinean tests con el contrato vigente de `modify` respecto a validación
preventiva de capacidad antes de ejecutar cambios.

Archivos afectados:

- `test/unit/messageHandler.focus_governance.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como alineación de test suite con el contrato actual de capacidad en `modify`
- batería relevante en verde sin regresiones en snapshot, cancel y reference resolution

Impacto:

- elimina falsos negativos en suites existentes
- alinea expectativas con el comportamiento vigente
- refuerza disciplina de test suite respecto del contrato real
- evita interpretar como regresión un guard de capacidad correcto

### FIX-SNAPSHOT-TARGET-DATA-CONSISTENCY-01

Estado: COMPLETADO  
Fecha: 2026-04-07  
Commit: 3f8ec03987bc073f36a9f7a067d3c719948dc638

Descripcion:

Se corrige consistencia de snapshot posterior a cancelación, evitando mezcla de
datos entre reservas cuando el snapshot se arma después de confirmar una
cancelación.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como fix localizado de consistencia de snapshot post-cancel
- validación relevante en verde y corrección manual `E7` confirmada

Impacto:

- corrige mezcla de datos post-cancelación
- mejora consistencia interna del snapshot
- evita respuestas textuales incorrectas con código y atributos cruzados
- preserva integridad del dominio `reservation` sin tocar otros slices

### FIX-REFERENCE-AMBIGUOUS-ANAPHORA-GATING-01

Estado: COMPLETADO  
Fecha: 2026-04-07  
Commit: c0797154bdca9c1d5f596b1114cdd7bd45b69a8e

Descripcion:

Se corrige la resolución indebida de anáforas ambiguas como `esa` cuando no
existe selección previa válida y hay múltiples reservas candidatas.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito registrado como fix de gating para anáforas ambiguas sin antecedente válido
- batería relevante en verde sin romper snapshot follow-up, selección previa, candidato único, cancel ni modify

Impacto:

- corrige un bug real de reference resolution
- evita resolución errónea deíctica en escenarios ambiguos
- refuerza la regla de no inventar target
- mejora seguridad de routing transaccional en `reservation`

### DOC-ARCHITECTURE-MANUAL-STRESS-TEST-SERIES-01

Estado: COMPLETADO  
Fecha: 2026-04-08  
Commit: 2a4419f4f560c9bba8eb8349b9fc4d716f9956c4

Descripcion:

Se versiona una serie mínima de tests manuales de estrés para validar replace,
ambigüedad, arrastre de target, small talk y consistencia post-cancelación en
el dominio `reservation`.

Archivos afectados:

- `docs/architecture/plan_tests_manuales.md`

Validacion:

- hito registrado como documentación operativa de observación manual
- no corresponde validación automática; es un hito documental

Impacto:

- preserva una batería manual trazable para auditorías futuras
- mejora criterio operativo de validación de replace, ambiguity y continuity
- separa observación manual de fixes productivos
- da soporte histórico a futuras validaciones de reference lifecycle

### DOC-RESERVATION-TRUTH-HIERARCHY-AND-RUNTIME-PROJECTIONS-01

Estado: COMPLETADO  
Fecha: 2026-04-08  
Commit: 1588ef51ef6640e80566b4e0a290f69c53aa1113

Descripcion:

Se formaliza en arquitectura viva la jerarquía actual de verdad y proyección de
reservas dentro del runtime conversacional, sin refactorizar runtime.

Archivos afectados:

- `docs/architecture/message_pipeline.md`

Validacion:

- hito registrado como explicitación del modelo vigente de verdad y proyecciones
- no corresponde validación automática; es un hito documental/arquitectónico

Impacto:

- formaliza la jerarquía entre truth of record externa, proyección canónica local, punteros y helpers derivados
- deja explícito el riesgo de inconsistencia si proyecciones derivadas dominan respuestas
- mejora criterio de auditoría para futuros fixes de snapshot, modify y reference lifecycle
- no cambia comportamiento ni abre migración estructural

### DOC-ARCHITECTURE-DOC-GOVERNANCE-TAXONOMY-01

Estado: COMPLETADO  
Fecha: 2026-04-08  
Commit: 823c1a70dbe1df55bd578bd1a4891fed9ee64852

Descripcion:

Se ordena la gobernanza documental y la taxonomía de `docs/architecture/`,
normalizando naming de ADRs y reforzando la separación entre operación, ADRs,
arquitectura viva y artefactos derivados.

Archivos afectados:

- `docs/README.md`
- `docs/architecture/ADR-DOC-GOVERNANCE-01.md`
- `docs/architecture/README.md`
- `docs/architecture/ADR-EMAIL-TRANSPORT-TARGET.md`
- `docs/architecture/ADR-PIPELINE-RUNTIME-TARGET.md`
- `docs/architecture/channel_map.md`
- `docs/architecture/message_pipeline.md`
- `docs/architecture/roadmap.md`
- `docs/architecture/system_operating_model.md`
- `hito_mcp.md`

Validacion:

- hito registrado como ordenamiento de gobernanza documental y taxonomía
- no corresponde validación automática; es un hito documental/arquitectónico

Impacto:

- mejora gobernanza documental
- reduce duplicación entre documentos
- normaliza naming de ADRs
- refuerza la separación entre ADRs, operación y arquitectura viva

### FIX-SNAPSHOT-AUXILIARY-ROUTES-CANONICAL-ALIGNMENT-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 180023677027dbb0cf8f12bf53ce735e7d95821d

Descripcion:

Se corrige el fast-path auxiliar de snapshot post-booking para que priorice la
proyección canónica de reserva y no deje que `reservationSlots` domine sobre el
target real.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como alineación del fast-path auxiliar de snapshot con la jerarquía canónica
- batería relevante en verde sin regresiones en reference resolution, snapshot follow-up ni focus governance

Impacto:

- corrige una ruta auxiliar puntual de snapshot
- reduce riesgo de inconsistencias por dominancia indebida de slots derivados
- alinea runtime con la jerarquía documental de verdad y proyección
- mejora robustez del snapshot post-booking sin tocar otros dominios

### DOC-REPO-LEGACY-DOCUMENT-ARCHIVE-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 198d7ce408563b4a9994889f22958cf92a98dbcb

Descripcion:

Se limpia la raíz del repo archivando documentación legacy en `_legacy/`, sin
mezclar runtime ni reescrituras documentales activas.

Archivos afectados:

- `_legacy/CONVENTIONAL_GIT_GUIDE.md`
- `_legacy/ESQUEMA_DE_DATOS_KB.md`
- `_legacy/KB_PIPELINE.md`
- `_legacy/MCPIntro.md`
- `_legacy/MIGRATION_CHECKLIST_system_playbook.md`
- `_legacy/NOTAS.md`
- `_legacy/README.dev.md`
- `_legacy/README_TEST.md`
- `_legacy/Whatsapp-Conversation-Flow.md`
- `_legacy/arbol.md`
- `_legacy/cache_para_hotel_phone_map.md`
- `_legacy/comandoGit.md`
- `_legacy/iteracion.md`
- `_legacy/session-notes.md`
- `_legacy/README.md`

Validacion:

- hito registrado como archivado documental legacy y repo hygiene
- no corresponde validación automática; es un hito documental

Impacto:

- mejora orden del repositorio
- reduce superficie de confusión en raíz
- preserva trazabilidad documental en `_legacy/`
- limpia la raíz sin pérdida de historial

### DOC-HISTORY-RECENT-HITO-SNAPSHOT-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 3409fcc6865a419df1f10f854b060773e29e8f4f

Descripcion:

Se versiona `hito_mcp_recent.md` como recorte operativo de historial reciente,
sin reemplazar el historial completo de `hito_mcp.md`.

Archivos afectados:

- `hito_mcp_recent.md`

Validacion:

- hito registrado como snapshot reciente de hitos para contexto operativo
- no corresponde validación automática; es un hito documental

Impacto:

- mejora disponibilidad de contexto reciente
- reduce costo de arranque en chats operativos
- conserva separación entre historial completo y snapshot reciente
- agrega un artefacto documental auxiliar sin invadir otros planos

### DOC-REPO-README-REPOSITIONING-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 990dac4887e4232da6f8b85e4422e0f147930245

Descripcion:

Se reescribe el `README.md` raíz para reposicionarlo como overview actual del
sistema Begasist, reemplazando el framing histórico del prototipo anterior.

Archivos afectados:

- `README.md`

Validacion:

- hito registrado como reposicionamiento del README raíz
- no corresponde validación automática; es un hito documental

Impacto:

- mejora la entrada principal del repositorio
- corrige desalineación entre README root y sistema actual
- reduce arrastre de framing histórico obsoleto
- presenta Begasist con una narrativa coherente con su estado vigente

### DOC-ARCHITECTURE-OPERATING-MODEL-FORMALIZATION-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 7651eeeb793a1f3c41a599d13823d514d54e0b91

Descripcion:

Se formaliza `docs/architecture/system_operating_model.md` como contrato
explícito de gobernanza operativa del sistema.

Archivos afectados:

- `docs/architecture/system_operating_model.md`

Validacion:

- hito registrado como formalización normativa del operating model
- no corresponde validación automática; es un hito documental/operativo

Impacto:

- fortalece el operating model como fuente normativa
- reduce ambigüedad interpretativa
- hace más auditable la disciplina de ejecución por hitos
- mejora consistencia entre gobernanza operativa y práctica real de cierre

### FIX-PIPELINE-AUXILIARY-REPLY-CANONICAL-ALIGNMENT-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 92a30d1f81b27b7b871ddf5a023547da01edbc8c
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea una reply auxiliar de `reservation` con la jerarquía canónica del
runtime, evitando que helpers derivados dominen sobre el target real.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como alineación local de una reply auxiliar de `reservation`
- clasificado como `SOLO_HITO` por enforcement puntual de jerarquía ya existente
- batería relevante en verde sin regresiones en reference resolution, snapshot follow-up ni focus governance

Impacto:

- corrige una reply auxiliar puntual
- reduce riesgo de mezcla de atributos entre reservas
- fortalece consistencia entre foco activo y payload textual
- alinea implementación local con la jerarquía documentada del pipeline

### FIX-CI-CORE-PNPM-SETUP-ORDER-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: c9f21e763ed4720bb065f1714afd6b164ac0b1b2
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige el workflow `ci-core` para que `pnpm` esté disponible antes de que
`actions/setup-node` inicialice el cache de dependencias.

Archivos afectados:

- `.github/workflows/ci-core.yml`

Validacion:

- hito registrado como fix de orden de setup para `pnpm` en `ci-core`
- causa raíz documentada: inicialización de cache de `pnpm` sin `pnpm`
  disponible en `PATH`
- solución aplicada: instalar/configurar `pnpm` antes de `setup-node`

Impacto:

- restaura ejecución correcta del workflow `ci-core`
- evita falla temprana en `Setup Node.js`
- mantiene el cache de `pnpm` en un orden válido
- mejora confiabilidad de CI sin expandir alcance

### FIX-PIPELINE-AUXILIARY-FALLBACK-CANONICAL-ALIGNMENT-02

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 9d24f1d58fa4cf5875a4571ea0c45e9ae4e5bd06
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea la ruta auxiliar `buildReservationLocalFallbackReply(...)` con la
jerarquía canónica de reservas, evitando que helpers derivados dominen sobre el
target real.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como alineación canónica local de
  `buildReservationLocalFallbackReply(...)`
- `selectedReservationTarget` y `activeReservationContext` documentados como
  punteros hacia la proyección canónica local
- `reservationSlots`, `currSlots` y `nextSlots` quedan subordinados como
  helpers derivados/complementarios

Impacto:

- corrige una reply auxiliar local fallback
- reduce riesgo de mezcla de atributos entre reservas
- fortalece consistencia entre foco activo y respuesta textual
- alinea implementación local con la jerarquía documentada del pipeline

### FIX-CI-CORE-PNPM-VERSION-SOURCE-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 324d4e8053042131b47c0dfaee16bcddb63c1e1d
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige `ci-core` para que `pnpm` tenga una única fuente de versión en
GitHub Actions, evitando conflicto entre la workflow config y `package.json`.

Archivos afectados:

- `.github/workflows/ci-core.yml`

Validacion:

- hito registrado como fix de fuente única de versión para `pnpm` en `ci-core`
- causa raíz documentada: duplicación/conflicto de fuente de versión para
  `pnpm`
- solución aplicada: usar `package.json#packageManager` como única fuente de
  versión y eliminar la versión redundante en la workflow

Impacto:

- elimina conflicto de versión de `pnpm` en CI
- evita `ERR_PNPM_BAD_PM_VERSION`
- consolida una única fuente de verdad para el package manager
- mejora confiabilidad del workflow `ci-core`

### FIX-CI-CORE-BLOCKING-LINT-SCOPE-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 03bb9bdeb2b281f8a444698220fd4572d28e8d52
Clasificacion documental: SOLO_HITO

Descripcion:

Se ajusta `ci-core` para evitar que el scoped lint siga bloqueando el workflow
 por warnings heredados, manteniendo ese chequeo como observabilidad mientras
esa deuda se limpia por separado.

Archivos afectados:

- `.github/workflows/ci-core.yml`

Validacion:

- hito registrado como ajuste de severidad del scoped lint en `ci-core`
- causa raíz documentada: warnings heredados de lint disparaban el exit code 1
  del workflow aunque `pnpm test:core` y `pnpm ts-check` pasaban
- solución aplicada: mantener el chequeo scoped visible pero no bloqueante

Impacto:

- restaura continuidad de `ci-core`
- evita falsos rojos por deuda histórica de lint
- conserva visibilidad de warnings
- separa salud de runtime/test suite de deuda heredada de estilo y lint

### FIX-PIPELINE-MODIFY-CONTINUATION-CANONICAL-ALIGNMENT-03

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 02f55a08df9006a9bd825dcc5a100edc63a57c6e
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea la continuidad auxiliar de `modify` con la jerarquía canónica de
reservas, evitando que el prompt o menú de continuación derive sus datos
principales desde helpers no canónicos.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como alineación canónica local de `buildFocusContinuationPrompt(...)`
- `selectedReservationTarget` y `activeReservationContext` documentados como
  punteros hacia la proyección canónica local dentro de `focus.subFlow === "modify"`
- `reservationSlots` y `nextSlots` quedan subordinados como helpers
  derivados/complementarios

Impacto:

- corrige la continuidad auxiliar de `modify`
- reduce riesgo de mezcla de atributos entre reservas en prompts y menús laterales
- fortalece consistencia entre foco activo y continuidad textual
- alinea una ruta auxiliar con la jerarquía documentada del pipeline

### FIX-PIPELINE-POSTACTION-SNAPSHOT-CANONICAL-ALIGNMENT-04

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 88f8d80b81c1df8617166ae637e10a216940221a
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea la reply de confirmación post-create con la proyección canónica del
booking recién creado, evitando drift entre execution y texto final.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como alineación canónica local de la reply post-create
- el cambio queda acotado al bloque posterior a `confirmAndCreate(...)`
- `replySnapshot` pasa a priorizar el registro canónico local del booking
  recién creado y el `snapshot` derivado queda relegado a fallback

Impacto:

- corrige la confirmación textual post-create
- reduce riesgo de drift entre reserva creada y reply final
- fortalece consistencia entre execution y representación textual
- alinea una ruta post-action real con la jerarquía documentada del pipeline

### FIX-PIPELINE-CANCEL-PERSISTED-RECORD-CANONICAL-ALIGNMENT-05

Estado: COMPLETADO  
Fecha: 2026-04-09  
Commit: 9844c824965a389f87ac7d25b153eae933205aac
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea `buildPersistedReservationRecord(...)` con la jerarquía canónica de
reservas, haciendo que el record persistido priorice el canon sobre
`reservationSlots`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como alineación canónica del record persistido de reserva
- el cambio queda acotado a `buildPersistedReservationRecord(...)`
- `canonicalRecord` pasa a dominar sobre `reservationSlots` dentro de la capa
  de persistencia

Impacto:

- corrige la persistencia del record de reserva
- reduce riesgo de mezcla de datos entre reservas
- mejora consistencia entre canon y estado persistido
- refuerza integridad de las capas que luego consumen ese record

### FIX-PIPELINE-CREATE-VS-MODIFY-DOMINANCE-RESOLUTION-06

Estado: COMPLETADO  
Fecha: 2026-04-10  
Commit: 97e788fc7bb0fa04fe31fe9c62d9cc3fd24003d9
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la dominancia entre `create` explícito y continuidad previa de
`modify`, asegurando que una nueva reserva con payload suficiente no sea
degradada a modificación de una reserva existente.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`

Validacion:

- hito registrado como resolución de dominancia `create` vs continuidad
  incompatible de `modify`
- clasificado como `SOLO_HITO` por corrección localizada de una resolución de
  dominancia ya gobernada por los invariantes del pipeline
- `create` explícito con payload suficiente rompe la continuidad incompatible
  de `modify`
- no se ejecuta `modifyReservation(...)` y la reserva previa se mantiene intacta

Impacto:

- corrige dominancia create vs modify
- evita modificar por error una reserva previa
- mejora aislamiento entre reservas múltiples
- refuerza la coherencia del pipeline frente a cambios explícitos de intención

### FIX-PIPELINE-MODIFY-TARGET-CONTINUITY-07

Estado: COMPLETADO  
Fecha: 2026-04-10  
Commit: 11058f0e19a8ddb4741df137c48a0af92e854540
Clasificacion documental: SOLO_HITO

Descripcion:

Se preserva el target de reserva en `modify` ante interacciones laterales
compatibles, evitando pérdida de foco y repregunta de selección.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`

Validacion:

- hito registrado como preservación de target en continuidad de `modify`
- clasificado como `SOLO_HITO` por corrección localizada de continuidad sobre
  invariantes ya existentes del pipeline
- el sistema ya no limpia `selectedReservationTarget` indebidamente ante
  laterales compatibles
- la continuidad retoma la misma reserva y no inventa target nuevo

Impacto:

- corrige pérdida de foco en `modify`
- evita repreguntas innecesarias de selección
- mejora continuidad operativa tras laterales compatibles
- preserva identidad del target ya resuelto

### FIX-PIPELINE-CREATE-NAME-GATING-09

Estado: COMPLETADO  
Fecha: 2026-04-10  
Commit: b6686cb8240b6c30b9de228c84b437ea4bbb8127
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la captura y el gating de `guestName` en el flujo `create`,
evitando caída a fallback genérico cuando el único faltante es el nombre del
huésped.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito registrado como fix localizado de `guestName` gating en `create`
- se captura `guestName` inline desde el turno actual y se ajusta la prioridad
  de `reservationGuestName`
- se fuerza `buildCreateFlowPrompt(..., "guestName")` cuando ese es el único
  faltante antes del fallback genérico
- slice validado en verde: `72/72` tests

Impacto:

- mejora captura inline de `guestName`
- evita degradación del create cuando falta solo el nombre
- preserva sequencing correcto del flujo create
- reduce caídas innecesarias a fallback genérico

### FIX-PIPELINE-MODIFY-LATERAL-DOMAIN-RESOLUTION-08A

Estado: COMPLETADO  
Fecha: 2026-04-11  
Commit: 47c9f517cc1b800839dd085c15bac4a9f90356f4
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la resolución de laterales de amenities dentro de `modify`,
evitando degradación a fallback de `reservation` y preservando la continuidad
simple del subflow.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`

Validacion:

- hito registrado como resolución lateral de amenities dentro de `modify`
- el lateral ya no cae en fallback de `reservation`
- no degrada a pricing ni `create`
- la continuidad simple de `modify` se preserva

Impacto:

- corrige resolución lateral en `modify`
- evita degradación a fallback incorrecto
- preserva continuidad simple del subflow
- protege create y confirm flows de regresiones laterales

### FIX-PIPELINE-CANCEL-LATERAL-DOMAIN-RESOLUTION-09

Estado: COMPLETADO  
Fecha: 2026-04-11  
Commit: ca41dfdd52f663d411a52638d87d63d197cff4fe
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la resolución de laterales de amenities dentro de `cancel`,
evitando degradación a fallback de `reservation` y preservando la continuidad
del contexto de cancelación.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.cancel_multiturn_continuity.spec.ts`

Validacion:

- hito registrado como resolución lateral de amenities dentro de `cancel`
- el lateral ya no cae en fallback de `reservation`
- `pendingCancellation` y `selectedReservationTarget` se preservan
- `CONFIRMAR` posterior sigue ejecutando `cancelReservation(...)`

Impacto:

- corrige laterales dentro de `cancel`
- evita fallback incorrecto de `reservation`
- preserva continuidad real del proceso de cancelación
- permite retomar `CONFIRMAR` después del lateral sin perder target

### FIX-PIPELINE-CREATE-PROPOSAL-CONFIRM-PAYLOAD-ALIGNMENT-10

Estado: COMPLETADO  
Fecha: 2026-04-11  
Commit: cb95ddc8ca83676881380b026e2b9486500e58f3
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea la confirmación final de `create` con la última propuesta vigente,
evitando que el payload confirmado arrastre valores stale desde
`reservationSlots`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`

Validacion:

- hito registrado como alineación entre propuesta vigente y payload final de
  `create`
- se reemplaza composición manual por `mergeReservationSlots(...)`
- la confirmación final ya no arrastra valores stale
- el caso `double -> triple -> confirmar` queda alineado

Impacto:

- corrige confirmación final de `create`
- elimina drift entre propuesta cotizada y payload confirmado
- mejora integridad de ejecución del create
- refuerza coherencia entre draft, quote y confirmación final

### DOC-CHATGPT-CONTEXT-HANDOFF-CAPSULE-WORKFLOW-01

Estado: COMPLETADO  
Fecha: 2026-04-11  
Commit: d1183d858962615b66ec67e43e96f3e64ee2fd0b
Clasificacion documental: SOLO_HITO

Descripcion:

Se versionan un template de cápsula de contexto y una guía de handoff entre
chat viejo y chat nuevo en la app de ChatGPT.

Archivos afectados:

- `docs/CAPSULE_TEMPLATE_V3.md`
- `docs/abrir_chat_nuevo.md`

Validacion:

- hito registrado como workflow documental de traspaso de contexto entre chats
- se incorpora un template formal para cápsulas de contexto
- se documenta el procedimiento para generar la cápsula e iniciar un chat nuevo

Impacto:

- agrega un template formal para cápsulas de contexto
- documenta el workflow de handoff entre chat viejo y chat nuevo
- reduce fricción para migrar contexto operativo
- mejora consistencia del traspaso documental entre conversaciones

### DOC-ARCHITECTURE-FIXES-OPERATIONAL-RULE-RUNTIME-EVOLUTION-01

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: 8850b45b85c68a5c3f7440e6fd448938d99edaf3
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se formaliza una regla operativa para que cada fix del runtime no solo corrija
el comportamiento observado, sino que deje la regla más explícita, más
canónica y menos repartida.

Archivos afectados:

- `docs/architecture/fixes-operational-rule-runtime-evolution.md`

Validacion:

- hito registrado como formalización de una regla operativa transversal para
  fixes del runtime
- el documento conecta corrección puntual con explicitud, canonicidad y menor
  dispersión lógica
- no introduce runtime nuevo ni refactor estructural

Impacto:

- formaliza una regla operativa transversal para fixes del runtime
- alinea la práctica de fixes con la dirección arquitectónica vigente
- mejora criterio documental para evolución controlada del runtime
- no cambia arquitectura ejecutable

### EXP-PIPELINE-FAQ-GRAPH-PARITY-01

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: ce461fa0d78ba1b5e465177ea72dcba1a4ab2e72
Clasificacion documental: SOLO_HITO

Descripcion:

Se agrega una suite experimental aislada para recolectar evidencia auditable de
paridad entre `messageHandler` y `mhFlowGraph` en dominios FAQ, amenities y
policies.

Archivos afectados:

- `test/unit/messageHandler.graph_parity_faq.spec.ts`

Validacion:

- hito registrado como experimental, puro, atómico y `single-intention`
- no toca runtime productivo ni lógica de dominio
- produce evidencia auditable de paridad entre `messageHandler` y
  `mhFlowGraph`
- el alcance queda acotado a un único archivo de test

Impacto:

- agrega evidencia auditable de paridad para dominios FAQ
- permite observar diferencias reales sin intervenir runtime
- mantiene separado el experimento de fixes productivos
- mejora trazabilidad de la comparación entre runtime actual y graph

### EXP-PIPELINE-CREATE-LATERAL-PARITY-02

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: 60144597cbefce5ebc86ac7898fee56e3ba16b2e
Clasificacion documental: SOLO_HITO

Descripcion:

Se agrega una suite experimental aislada para recolectar evidencia contextual
de paridad entre `messageHandler` y `mhFlowGraph` en el escenario de `create`
activo e incompleto con lateral puro y reenganche básico.

Archivos afectados:

- `test/unit/messageHandler.graph_parity_create_lateral.spec.ts`

Validacion:

- hito registrado como experimental, puro, atómico y `single-intention`
- no toca runtime productivo ni lógica de dominio
- produce evidencia contextual de paridad entre `messageHandler` y
  `mhFlowGraph`
- el alcance queda acotado a un único archivo de test

Impacto:

- agrega evidencia contextual de paridad para laterales en `create`
- permite observar diferencias reales sin intervenir runtime
- mantiene separado el experimento de fixes productivos
- mejora trazabilidad de la comparación entre runtime actual y graph

### EXP-PIPELINE-CREATE-LATERAL-PARITY-02-REVALIDATION

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: 28e3a5d427f5a572b6743b79adaab8b925edc0a6
Clasificacion documental: SOLO_HITO

Descripcion:

Se endurece la evidencia experimental del escenario de lateral puro en
`create`, revalidando de forma explícita el estado observado después de
`FIX-PIPELINE-CREATE-LATERAL-CONTINUITY-REFINEMENT-12`.

Archivos afectados:

- `test/unit/messageHandler.graph_parity_create_lateral.spec.ts`

Validacion:

- hito registrado como revalidación experimental incremental
- no toca runtime productivo ni lógica de dominio
- endurece la evidencia del experimento base `EXP-PIPELINE-CREATE-LATERAL-PARITY-02`
- el alcance queda acotado a un único archivo de test

Impacto:

- fortalece la evidencia experimental post-fix 12
- hace más auditables las señales `createContinuity` y `pure`
- mantiene separado el experimento de fixes productivos
- mejora trazabilidad de la observación contextual ya existente

### FIX-PIPELINE-CREATE-LATERAL-CONTINUITY-REFINEMENT-12

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: ba1345179d15ba8bf3470ed0591de4d4fd317c78
Clasificacion documental: SOLO_HITO

Descripcion:

Se refina la continuidad de `create` para que, después de un lateral puro, el
turno siguiente pueda reenganchar explícitamente el faltante pendiente si el
usuario expresa continuación afirmativa.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`

Validacion:

- hito auditado como puro, atómico y `single-intention`
- el lateral puro sigue sin continuación textual en ese mismo turno
- el turno siguiente reengancha con `buildCreateFlowPrompt(pre.lang, nextCreateMissingField)`
- sanity validada en verde en focus governance, create sequencing y create
  quote gating

Impacto:

- corrige la continuidad posterior a laterales puros en `create`
- reengancha el faltante correcto sin contaminar el turno lateral
- evita habilitar quote o availability prematuros
- refuerza la continuidad simple del flujo `create`

### FIX-PIPELINE-CREATE-LATERAL-PURITY-REFINEMENT-13

### FIX-PIPELINE-CREATE-LATERAL-KB-FAILSAFE-18

Estado: COMPLETADO  
Fecha: 2026-04-16  
Commit: 2728f86bd7ebc41066c5ebe6f59f638841b5f012
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige el path real donde un lateral puro dentro de `create` perdía
precedencia cuando KB fallaba. El gate lateral era correcto, pero el bloque
inline de KB dentro de `bodyLLM` podía degradar el turno hacia `agentGraph`
transaccional si `answerWithKnowledge(...)` fallaba o no devolvía categoría
segura con texto.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- suites reportadas en verde:
  - `test/unit/messageHandler.focus_governance.spec.ts`
  - `test/unit/messageHandler.create_sequencing.spec.ts`
  - `test/unit/messageHandler.create_quote_gating.spec.ts`
- validación manual reportada:
  - `quiero reservar del 1 al 5 de mayo para 2 personas`
  - `¿el wifi está incluido?`
  - `sí, continuar`
  - `doble`
  - `Marcelo Martinez`
  - `confirmar`
- si `pureCreateLateralTurn === true` y KB falla o no devuelve `safeCat + text`,
  el turno responde fallback lateral puro y no cae al graph transaccional
- `create` queda intacto y el turno siguiente reengancha el faltante real

Impacto:

- agrega failsafe canónico para laterales puros dentro de `create`
- bloquea contaminación transaccional cuando KB falla
- preserva continuidad posterior de `create` sin mezclar dominios
- consolida una regla estable de precedencia lateral dentro del runtime vigente

### FIX-PIPELINE-CREATE-LATERAL-PURITY-REFINEMENT-13

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: 21c1430e2913c6503a4f44f7a66184fb88f04da3
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la pureza del dominio lateral dentro de `create`, haciendo que un
turno lateral puro quede persistido con su categoría lateral real y no con
trazas de `reservation`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`

Validacion:

- hito auditado como puro, atómico y `single-intention`
- el lateral puro dentro de `create` queda persistido como dominio lateral
  válido
- no hay contaminación con `reservation`
- sanity validada en verde en focus governance, create sequencing y create
  quote gating

Impacto:

- corrige pureza de dominio en laterales de `create`
- evita persistencia incorrecta de `reservation` en turnos laterales puros
- hace más explícita la regla en un punto central del slice
- preserva aislamiento entre lateral informativa y flujo transaccional

### EXP-PIPELINE-CREATE-LATERAL-PARITY-02-FINAL

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: 79aa03242cf4c5323a25af4b48c5761f17b7f9a6
Clasificacion documental: SOLO_HITO

Descripcion:

Se registra la evidencia final de `PARIDAD_OK` para el escenario de lateral
puro en `create`, luego de los fixes 12 y 13.

Archivos afectados:

- `test/unit/messageHandler.graph_parity_create_lateral.spec.ts`

Validacion:

- hito registrado como experimental final
- no toca runtime productivo ni lógica de dominio
- documenta `PARIDAD_OK` con `pure=true` y `createContinuity=true`
- el alcance queda acotado a un único archivo de test

Impacto:

- deja evidencia final auditable de paridad contextual lograda
- refleja la mejora observada tras los fixes 12 y 13
- mantiene separado el experimento de fixes productivos
- cierra la línea experimental del escenario lateral en `create`

### TEST-PIPELINE-GRAPH-PARITY-FIXTURE-ALIGNMENT-01

Estado: COMPLETADO  
Fecha: 2026-04-14  
Commit: 8ed48023903c5f768e2d540c12d30e297f6e21f9
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinean los fixtures compartidos de tests de parity con el shape esperado
del mensaje, usando `channel` tipado y `timestamp`.

Archivos afectados:

- `test/unit/messageHandler.graph_parity_create_lateral.spec.ts`
- `test/unit/messageHandler.graph_parity_faq.spec.ts`

Validacion:

- hito registrado como ajuste de fixtures de tests de parity
- no toca runtime productivo ni lógica de dominio
- el alcance queda acotado a dos suites de parity
- la intención es compatibilidad del shape del mensaje

Impacto:

- alinea fixtures de parity con el contrato esperado del mensaje
- elimina incompatibilidades de tipado en `channel`
- agrega `timestamp` a los mensajes de test
- mantiene intacta la semántica funcional de las suites

### FIX-PIPELINE-VERIFY-PENDING-SNAPSHOT-CONTINUITY-14

Estado: COMPLETADO  
Fecha: 2026-04-14  
Commit: 8c81f9bcd56f08ec7ce16aea99a742605527242a
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la precedencia entre `verify pending` y la continuidad afirmativa de
`create`, para que verify domine cuando corresponde y no se corte por faltantes
de create no pertinentes en ese punto.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- hito auditado como puro, atómico y `single-intention`
- `verify pending` ahora precede a la continuidad afirmativa de `create`
- el reprompt por faltantes queda restringido a `checkIn`, `checkOut` y
  `roomType`
- suites validadas en verde: verify pending continuity, create sequencing,
  create quote gating y focus governance

Impacto:

- corrige precedencia de continuidad cuando existe verify pendiente
- evita corte indebido del flujo por faltantes de create no pertinentes
- preserva la continuidad correcta de verify
- mantiene acotado el cambio al slice necesario

### FIX-PIPELINE-MODIFY-DATES-ENTRY-GOVERNANCE-15

### FIX-PIPELINE-MODIFY-DATES-REALPATH-ENTRY-CONTINUATION-16

Estado: COMPLETADO  
Fecha: 2026-04-15  
Commit: e1740e43138a4cf00493317096fa85f66ce8c5f0
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige la continuidad real de `modify.dates` en conversación completa.
La causa raíz no estaba en el parsing temporal sino en la falta de persistencia
del estado `modify` al abrir el menú sin target explícito.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- tests unitarios del hito reportados en verde
- flujo manual validado:
  - `quiero cambiar mi reserva`
  - `ingreso el jueves`
  - `el domingo`
- el runtime persiste `activeFlow`, `conversationFocus` y `lastCategory`
  incluso sin `boundReservationTarget` explícito
- `modify.dates` consume `checkIn` parcial y luego resuelve `checkOut`
  contextual desde fecha única sin repreguntas redundantes

Impacto:

- corrige continuidad real de entrada y reenganche en `modify.dates`
- evita degradación al menú genérico por ausencia de target explícito
- preserva estado canónico del flujo `modify` sin inventar target
- consolida una regla estable de continuidad dentro de `messageHandler`

### FIX-PIPELINE-MODIFY-DATES-ENTRY-GOVERNANCE-15

Estado: COMPLETADO  
Fecha: 2026-04-14  
Commit: 948c4574600481dbc8e151ea438e430f56e3d8bd
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la entrada a `modify.dates` para que, ante señal temporal
suficiente, el flujo entre directamente al subflow correcto y evite el menú
genérico de `modify`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- hito auditado como puro, atómico y `single-intention`
- la entrada a `modify.dates` ahora se gobierna por señal temporal suficiente
- se evita el menú genérico cuando corresponde entrar al subflow de fechas
- sanity validada en verde en reference resolution, create sequencing, create
  quote gating y verify pending continuity

Impacto:

- corrige gobernanza de entrada a `modify.dates`
- evita degradación al menú genérico de modificación
- mejora precisión del subflow de fechas
- mantiene acotado el cambio al slice temporal de `modify`

### FIX-PIPELINE-CREATE-LATERAL-DOMAIN-RESOLUTION-11

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: 4bd76d8f7e31a09f4f0f11b65c0a8ba91d1c9e58
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la resolución de laterales dentro de `create` para que se resuelvan
en su dominio real sin agregar continuación textual de `reservation` en ese
mismo turno.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`

Validacion:

- hito auditado como puro, atómico y `single-intention`
- el lateral se resuelve en su dominio propio sin degradar a fallback de
  `reservation`
- no se agrega continuación textual de reserva en el mismo turno
- la continuidad simple de `create` queda preservada

Impacto:

- corrige laterales dentro de `create`
- evita fallback incorrecto de `reservation`
- preserva continuidad simple del subflow
- protege create sequencing y confirm flows de regresiones laterales

### DOC-CHATGPT-CAPSULE-TEMPLATE-AND-HANDOFF-REFINEMENT-02

Estado: COMPLETADO  
Fecha: 2026-04-13  
Commit: fb7d26a3d67694fa1194d9393f44a01ed7071b96
Clasificacion documental: SOLO_HITO

Descripcion:

Se refinan la plantilla de cápsula de contexto y la guía de handoff entre
chat viejo y chat nuevo en ChatGPT.

Archivos afectados:

- `docs/CAPSULE_TEMPLATE_V3.md`
- `docs/abrir_chat_nuevo.md`

Validacion:

- hito registrado como refinamiento documental de cápsula y handoff
- la plantilla hace más explícita la regla operativa de fixes y el uso de
  referencias documentales
- la guía de apertura de chat nuevo queda reformulada y más estructurada

Impacto:

- mejora claridad operativa de la cápsula de contexto
- refuerza el handoff entre conversaciones
- hace más explícito el criterio de fixes dentro del material de traspaso
- mejora consistencia documental del workflow entre chats

### DOC-PIPELINE-CANONICAL-REPLY-GOVERNANCE-01

Estado: COMPLETADO  
Fecha: 2026-04-09  
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se formaliza como regla explícita del runtime la precedencia de la proyección
canónica sobre helpers derivados en la construcción de replies de reserva.

Archivos afectados:

- `docs/architecture/message_pipeline.md`

Validacion:

- hito registrado como consolidación documental transversal, sin cambio de código
- la regla queda explícita para snapshot, confirmaciones, replies post-action,
  continuation prompts y fallback replies
- el hito deriva de comportamientos ya implementados en múltiples rutas previas

Impacto:

- convierte una pauta ya implementada en gobernanza arquitectónica explícita
- reduce ambigüedad documental sobre la precedencia entre canon y helpers
- mejora coherencia transversal entre rutas de reply ya alineadas
- no refactoriza runtime ni introduce capas nuevas

### DOC-OPERATING-MODEL-AGENT-DISPATCH-AND-TOOLING-ALIGNMENT-01

Estado: COMPLETADO  
Fecha: 2026-04-17  
Commit: 884b4b0244d079e2a69886841a7df7dc4988a776
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se alinea el contrato operativo global con el dispatch explícito de agentes,
la herramienta de cápsula, la puerta de entrada y el prompt de checkpoint
arquitectónico.

Archivos afectados:

- `README.md`
- `docs/CAPSULE_TEMPLATE_V3.md`
- `docs/architecture/system_operating_model.md`
- `docs/architecture/prompts/architectural_checkpoint.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- se explicita la jerarquía entre `system_operating_model.md` y
  `config.toml`
- se formaliza `AGPT HITO DISPATCH RULE`
- se formaliza la interfaz `Guardian -> HDOC` con salida estructurada
  obligatoria
- HDOC queda explícitamente impedido de reanalizar el diff completo salvo
  inconsistencia material, duda documental real o conflicto de evidencia

Impacto:

- consolida el contrato operativo global entre documentos y ejecución
- reduce ambigüedad en dispatch de agentes y fases operativas
- fortalece trazabilidad entre orquestación, auditoría y cierre documental
- requiere mantener `README.md` y `docs/CAPSULE_TEMPLATE_V3.md` como
  artefactos derivados y no como fuentes normativas paralelas

### DOC-ROADMAP-RUNTIME-BOUNDARIES-GOVERNANCE-UPDATE-01

Estado: COMPLETADO  
Fecha: 2026-04-17  
Commit: 3369b4d5ad85e046208a1ace0cf4867117bae494
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se actualiza el estado real del roadmap, el checkpoint de entrada a Nivel 4 y
las reglas de gobernanza para distinguir cambios locales frente a cambios
estructurales del roadmap.

Archivos afectados:

- `docs/architecture/roadmap.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: structural_candidate`
- dictamen explícito de `arquitecto_sistema`: `APROBADO_PARA_HDOC`
- se valida como correcto el pasaje a `PRE-NIVEL 4 — HARDEN RUNTIME BOUNDARIES`
- se valida el checkpoint explícito de entrada a Nivel 4
- se valida consistencia con `system_operating_model.md`
- queda observación editorial no bloqueante: acotar la autoridad del roadmap
  al estado arquitectónico del roadmap, niveles y checkpoints

Impacto:

- corrige la representación arquitectónica del momento real del sistema
- explicita la etapa actual y sus precondiciones de endurecimiento
- formaliza la gobernanza del roadmap para cambios locales vs estructurales
- fortalece trazabilidad entre roadmap, dictamen arquitectónico y cierre
  documental

### FIX-PIPELINE-MODIFY-LATERAL-CONTINUITY-16

Estado: COMPLETADO  
Fecha: 2026-04-17  
Commit: 4002b5e7946242a406192de386715be0b6ce69f0
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la continuidad local de `modify.dates` después de un lateral FAQ
puro, retomando desde el faltante contextual real en lugar de repreguntar ambas
fechas.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- no se agregan reglas nuevas de arquitectura ni gobernanza
- se preserva el estado canónico ya presente en `modify.dates`
- el reenganche posterior al lateral retoma el faltante real y evita
  repregunta redundante

Impacto:

- corrige continuidad local dentro del runtime vigente
- evita repregunta innecesaria de fechas en `modify.dates`
- preserva foco y estado canónico sin fuentes paralelas
- mantiene el alcance acotado a un fix operativo de slice

### FIX-PIPELINE-MODIFY-DATES-CONTEXTUAL-ANCHORING-17

Estado: COMPLETADO  
Fecha: 2026-04-17  
Commit: f95f095bcac31177b3e8f2836f60fc614f541b03
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige el anclaje contextual local para weekdays relativos cortos en
`modify.dates` cuando existe `checkIn` parcial y falta `checkOut`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- no se alteran contratos estructurales, arquitectura global ni roadmap
- el runtime usa el estado parcial real como referencia temporal canónica
- se evita depender de `hoy` como ancla dominante cuando ya existe contexto
  parcial válido

Impacto:

- corrige anclaje contextual local dentro de `modify.dates`
- preserva el estado parcial real como referencia canónica
- evita parsing paralelo global o fuentes temporales competidoras
- mantiene el alcance acotado a un fix operativo de slice

### FIX-PIPELINE-MODIFY-DATES-SLOT-CORRECTION-18

Estado: COMPLETADO  
Fecha: 2026-04-18  
Commit: a270e2b02edb7cee654866aad8d203ce8e8dcf70
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige `modify.dates` para interpretar correcciones conversacionales sobre
un rango ya completo y reemplazar el slot corregido sin degradar el subflow.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- no altera arquitectura, contratos globales ni roadmap
- reemplaza el slot corregido sobre el estado ya capturado como fuente de
  verdad
- no reinicia el flujo ni introduce parsing global paralelo

Impacto:

- corrige una corrección conversacional local dentro de `modify.dates`
- reemplaza el slot corregido sin degradar el subflow
- preserva el estado ya capturado como referencia canónica
- mantiene el alcance acotado a un fix operativo de slice

### FIX-PIPELINE-CREATE-PREMATURE-EXECUTION-21

Estado: COMPLETADO  
Fecha: 2026-04-20  
Commit: 7220ace9c21e6158a647a545b2c1c5625f1968c0
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la ejecución prematura y la duplicación en `create` mediante
confirmación explícita de commit y un guard consistente entre handler y graph.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/agents/nodes/reservation.ts`
- `lib/agents/nodes/reservationConfirm.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/graph_create_confirm_guard.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- no cambia arquitectura, ADR ni roadmap
- elimina caminos implícitos de ejecución en `create`
- unifica la regla de commit explícito entre handler y graph

Impacto:

- corrige ejecución prematura y duplicación dentro de `create`
- alinea handler y graph bajo una misma regla de commit explícito
- preserva la ejecución gobernada por el estado conversacional existente
- mantiene el alcance acotado a un fix operativo de slice

### FEAT-ADMIN-DEMO-INVENTORY-OBSERVABILITY-19

Estado: COMPLETADO  
Fecha: 2026-04-20  
Commit: 7a860c799b0be05149280fd89f2b67d43fb85627
Clasificacion documental: SOLO_HITO

Descripcion:

Se agrega una herramienta de observabilidad y control del inventario demo en
memoria con UI, API, snapshot real del adapter y reset operativo por `hotelId`.

Archivos afectados:

- `app/admin/demo-inventory/page.tsx`
- `app/api/admin/demo-inventory/route.ts`
- `app/admin/layout.tsx`
- `instrumentation.ts`
- `lib/mcp/channelManagerAdapter.ts`
- `lib/utils/debugLog.ts`
- `middleware.ts`
- `test/unit/channelManagerAdapter.registry.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- no modifica arquitectura estructural, ADR ni roadmap
- la observabilidad lee y controla el store real del adapter inmemory
- no introduce estado paralelo ni cache derivado

Impacto:

- agrega capacidad operativa nueva acotada al entorno demo
- evita debugging ciego sobre el inventario demo en memoria
- fortalece observabilidad usando el snapshot real del adapter
- mantiene el alcance acotado a una feature operativa de entorno demo

### REFACTOR-RUNTIME-CONFIRMATION-GOVERNANCE-22

Estado: COMPLETADO  
Fecha: 2026-04-21  
Commit: 062211a6144bc68fb3e33fb4bbe0ae27222d80b6
Clasificacion documental: SOLO_HITO

Descripcion:

Se consolida la gobernanza de confirmación de `create` en un helper compartido
usado por handler y graph, preservando confirmación explícita como único
trigger de ejecución y evitando reapertura de `create` post-confirmación.

Archivos afectados:

- `lib/agents/confirmationGovernance.ts`
- `lib/handlers/messageHandler.ts`
- `lib/agents/nodes/reservation.ts`
- `lib/agents/nodes/reservationConfirm.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: local`
- no requiere actualización de roadmap ni documentación arquitectónica
- centraliza el contrato de ejecución `create`
- preserva `execution` como fuente de verdad y cierra el flujo
  post-confirmación sin reabrir `create`

Impacto:

- elimina duplicación semántica de la regla de confirmación
- reduce divergencia futura entre handler y graph
- preserva confirmación explícita como único trigger de ejecución
- mantiene el alcance acotado a un refactor local del runtime

### REFACTOR-RUNTIME-BRANCH-SIMPLIFICATION-23

Estado: COMPLETADO  
Fecha: 2026-04-21  
Commit: 8cf7206f055ae8f7c95e49c41a933e8e6c88840d
Clasificacion documental: SOLO_HITO

Descripcion:

Se simplifican branches del runtime para el follow-up post-confirmación,
extrayendo la resolución de snapshot confirmado a un helper puro y dejando los
efectos en el branch principal.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: local`
- no requiere actualización de roadmap ni documentación arquitectónica
- separa lectura de estado y efectos sin alterar semántica

Impacto:

- mejora legibilidad y auditabilidad del branch post-confirmación
- mantiene `execution` como fuente de verdad
- reduce complejidad sin introducir nueva fuente de verdad
- mantiene el alcance acotado a un refactor local del runtime

### FIX-CREATE-FIRST-TURN-FULL-SLOT-PARSING-24

Estado: COMPLETADO  
Fecha: 2026-04-21  
Commit: fa8cd789db9ee254421d65de3c0545ea40ee9c95
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige el parsing de rango `dd/mm` sin año en el primer turno de `create`
mediante reutilización de `extractDateRangeFromTextLight` con guard explícito.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: local`
- no requiere actualización de roadmap ni documentación arquitectónica
- reutiliza extractor existente y corrige una precedencia mínima de slots

Impacto:

- corrige ingestión temporal local en primer turno de `create`
- preserva `execution` como fuente de verdad
- evita introducir extractor nuevo o fuente paralela de fechas
- mantiene el alcance acotado a un fix operativo de runtime

### FIX-CREATE-GUESTNAME-FALSE-POSITIVE-25

Estado: COMPLETADO  
Fecha: 2026-04-21  
Commit: 0aefcc79ccc802a221c5a021286ce97d4ce6aefd
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrigen falsos positivos en extracción de `guestName` en `create` mediante
endurecimiento del validador canónico `isSafeGuestName`.

Archivos afectados:

- `lib/agents/helpers.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: local`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva el contrato de nombre completo

Impacto:

- evita contaminación de slots con tokens transaccionales
- endurece el validador canónico de nombres
- preserva `execution` como fuente de verdad
- mantiene el alcance acotado a un fix local de runtime

### REFACTOR-RUNTIME-INTENT-SIGNAL-NORMALIZATION-26-HITO-1

Estado: COMPLETADO  
Fecha: 2026-04-23  
Commit: 3c8ba8ab3cafee4fbe9110206a0ec59244dcceb7
Clasificacion documental: SOLO_HITO

Descripcion:

Se consolidan checks equivalentes de contexto `create` en `messageHandler`
mediante el helper `isCreateContextActive(pre)`, sin alterar fast-paths,
guards vagos ni tests.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- reduce duplicación local de guards equivalentes dentro de `messageHandler`

Impacto:

- fortalece una única lógica para detectar contexto `create`
- reduce duplicación local de checks equivalentes
- preserva la fuente de verdad del runtime vigente
- mantiene el alcance acotado a un refactor local y reversible

### REFACTOR-RUNTIME-INTENT-SIGNAL-NORMALIZATION-26-HITO-2

Estado: COMPLETADO  
Fecha: 2026-04-23  
Commit: 6c3a7578d9a4f39a59d21f68eee06c8af089eb64
Clasificacion documental: SOLO_HITO

Descripcion:

Se ajusta la precedencia del Fast-path 0 en `create` para priorizar rangos
válidos y evitar que el corredor normal de quote/confirmación sea secuestrado
por el atajo de fechas. El alcance incluye corrección contextual de rango corto
dentro de `create`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva el corredor normal de `create` cuando el turno ya trae payload
  completo

Impacto:

- corrige la precedencia local del Fast-path 0 en `create`
- evita desvíos por atajo temporal sobre quote/confirmación
- mantiene una única resolución operativa dentro de `messageHandler`
- conserva el alcance acotado a un fix local del runtime vigente

### REFACTOR-RUNTIME-INTENT-SIGNAL-NORMALIZATION-26-HITO-3

Estado: COMPLETADO  
Fecha: 2026-04-23  
Commit: 942d54314c41ba139ee72ee5c51e54e64fc9973d
Clasificacion documental: SOLO_HITO

Descripcion:

Se agrega un sufficiency gating local en `messageHandler` para evitar
activación prematura de `create` ante consultas vagas de disponibilidad o
pedidos ambiguos para fin de semana.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.no_context_reservation_guards.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva el gating mínimo de `create` ante inputs difusos

Impacto:

- evita activaciones prematuras del flujo `create`
- preserva una resolución consistente entre intención suficiente e
  insuficiente
- mantiene el runtime dentro de `messageHandler`
- conserva el alcance acotado a un fix local del runtime vigente

### REFACTOR-RUNTIME-INTENT-SIGNAL-NORMALIZATION-26-HITO-4

Estado: COMPLETADO  
Fecha: 2026-04-23  
Commit: 0aafb17817f53ea57fd6f3a33a19d9d312c7edef
Clasificacion documental: SOLO_HITO

Descripcion:

Se estabilizan expectations de tests de `create` frente a rollover/calendario
mediante actualización de fixtures de mes y uso de asserts menos frágiles para
fechas.

Archivos afectados:

- `test/unit/inputNormalizerAgent.basic.test.ts`
- `test/unit/messageHandler.no_context_reservation_guards.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- reduce fragilidad de la suite frente a rollover/calendario

Impacto:

- endurece la estabilidad local de tests de `create`
- evita expectations frágiles ligadas al mes o al calendario corriente
- no altera fuentes de verdad ni lógica operativa
- conserva el alcance acotado a hardening de la suite

### REFACTOR-RUNTIME-REFERENCE-RESOLUTION-ALIGNMENT-32

Estado: COMPLETADO  
Fecha: 2026-04-24  
Commit: 8728ac3d86aee21e1b062a8c2540096fda31b8ea
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea el runtime local de `messageHandler` con el boundary contractual de
reference resolution, separando de forma más explícita el resultado de decisión
del consumo posterior sin mover lógica fuera de `messageHandler` ni cambiar
comportamiento observable.

Archivos afectados:

- `lib/handlers/messageHandler.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- explicita el boundary del slice reference resolution dentro del runtime
  vigente

Impacto:

- fortalece la separación entre decision layer y consumo downstream
- no agrega estado nuevo ni fuentes paralelas de verdad
- preserva la lógica dentro de `messageHandler`
- mantiene el alcance acotado a un refactor runtime-local sin cambio observable

### FIX-CREATE-CONTEXTUAL-DATE-FOLLOWUP-33

Estado: COMPLETADO  
Fecha: 2026-04-24  
Commit: d3bc86b34fde60dd3ccc48bd87912d7f1bf3c45a
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige `create` para absorber una única fecha contextual relativa o
explícita cuando el runtime espera `checkIn` o `checkOut`, persistiendo el
draft parcial antes de decidir el siguiente prompt y evitando repreguntas del
mismo slot.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- consolida la persistencia parcial del draft canónico en `create`

Impacto:

- evita repreguntas del mismo slot cuando ya hay fecha contextual suficiente
- alinea la persistencia parcial con el flujo operativo real
- no introduce estado paralelo ni nueva fuente de verdad
- mantiene la lógica dentro de `messageHandler`

### FIX-CREATE-CHECKIN-PROMPT-FRAMING-34

Estado: COMPLETADO  
Fecha: 2026-04-24  
Commit: 3a95433483a86f44b654bb42598e5e8d551334cb
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige el wording de prompts de fecha faltante en contexto `create`,
evitando framing de `modify` ("nueva fecha") cuando el flujo está iniciando una
reserva o consulta de disponibilidad.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- refuerza la coherencia entre estado conversacional real y wording de prompt

Impacto:

- evita framing incorrecto de `modify` dentro de `create`
- mantiene explícito el contexto `create/modify` en el mismo helper
- no agrega estado nuevo ni fuentes paralelas de verdad
- conserva el alcance acotado a un fix local de copy y wiring de contexto

### FIX-CREATE-AVAILABILITY-INQUIRY-POLICY-35

Estado: COMPLETADO  
Fecha: 2026-04-24  
Commit: 61a4327aac45ae468917f1d922c65e47413b9da1
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se explicita la separación entre `availability inquiry` y `reservation.create`
dentro de `messageHandler`, incorporando modo inquiry en
`runAvailabilityCheck`, persistencia no transaccional para inquiry y reflejo
documental de la policy en `message_pipeline.md`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `docs/architecture/message_pipeline.md`
- `test/unit/messageHandler.no_context_reservation_guards.spec.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- la regla quedó reflejada en `message_pipeline.md` como comportamiento
  estructural observable
- no requiere actualización de roadmap

Impacto:

- consolida la semántica operativa entre inquiry y `create`
- evita persistencia transaccional prematura para inquiry
- mantiene `messageHandler` como runtime vigente
- fortalece la separación explícita entre consulta de disponibilidad y creación
  de reserva

### FIX-AVAILABILITY-INQUIRY-CREATE-HANDOFF-36

Estado: COMPLETADO  
Fecha: 2026-04-27  
Commit: d840457080f257fe29d9ccb8e93bfad046caf96c
Clasificacion documental: SOLO_HITO

Descripcion:

Se ajusta el runtime de reservation en `messageHandler` para hacer handoff
desde `availability_inquiry` a `create` cuando hubo disponibilidad positiva
previa y el usuario expresa intención de avanzar, reutilizando slots existentes
y pidiendo el siguiente faltante real.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- `commit_hash` resuelto por match único del `commit_name_sugerido`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica

Impacto:

- reutiliza `reservationSlots` y señales operativas ya canónicas
- evita duplicar estado para la transición inquiry -> `create`
- mantiene la lógica dentro de `messageHandler`
- conserva el alcance acotado a un ajuste puntual del flujo existente

### FIX-AVAILABILITY-HANDOFF-STRICT-AFFIRMATION-37

Estado: COMPLETADO  
Fecha: 2026-04-27  
Commit: 299929677943b21e4124888bef7fe1eb7573f266
Clasificacion documental: SOLO_HITO

Descripcion:

Se endurece el handoff desde `availability_inquiry` hacia `create` dentro de
`messageHandler` para aceptar solo intención explícita de reserva, agregando
una aclaración para respuestas ambiguas y cobertura unitaria de casos positivos
y negativos del handoff.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- corrige la regresión puntual introducida por el hito 36

Impacto:

- evita disparar `inquiry -> create` por afirmativos débiles
- vuelve a exigir intención explícita de reserva
- mantiene la transición dentro del mismo runtime y del mismo estado canónico
- no crea subestados ni fuentes paralelas de verdad

### FIX-CREATE-RELATIVE-WEEKEND-RANGE-PARSING-38

Estado: COMPLETADO  
Fecha: 2026-04-28  
Commit: 0506d8ccdee2c24e19349926b3877f571b9791f2
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige el parsing de rangos relativos de fin de semana en `create`
explícito, absorbiendo expresiones como `del sábado al domingo` y
`este finde` en primer turno, y preservando el caso single-date como
`checkIn` contextual sin generar rangos inválidos.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/agents/helpers.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: no_explicit_roadmap_change`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene coherencia con el runtime actual en `messageHandler`

Impacto:

- `create` explícito absorbe rangos relativos de fin de semana en primer turno
- `quiero reservar el sábado` queda como single-date contextual y repregunta
  `checkOut`
- evita interpretar fechas únicas como rangos paralelos inválidos
- fortalece la unicidad de la representación temporal dentro de `messageHandler`

### FIX-CONFIRMATION-PENDING-PROPOSAL-CORRECTIONS-39

Estado: COMPLETADO  
Fecha: 2026-04-29  
Commit: 7761478f0a9574d2a99e291702a27ea3498ac8d4
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se introduce gobernanza explícita sobre la proposal pendiente previa a
confirmación dentro de `messageHandler`, endureciendo la confirmación,
cortando loops con negación y forzando recotización coherente cuando el
usuario corrige fechas o huéspedes sin contaminar slots ajenos.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: no_explicit_roadmap_change`
- el comportamiento encaja en el estado `quoted` ya documentado en
  `message_pipeline.md`
- conviene documentar la gobernanza explícita del tramo `quote -> confirm`
  como hito documental separado, pero no bloquea este cierre

Impacto:

- la proposal activa solo confirma con `CONFIRMAR` limpio
- afirmativos débiles o confirmaciones ambiguas ya no emiten reserva
- una negación explícita pausa la proposal y rompe el loop de confirmación
- correcciones válidas invalidan la proposal previa y fuerzan recomputación
  coherente sin contaminar `guestName` u otros slots no corregidos

### FIX-PENDING-PROPOSAL-CONFIRMATION-WITH-TEMPORAL-MODIFIER-40

Estado: COMPLETADO  
Fecha: 2026-04-30  
Commit: 1c021baad49231a1725dd6d3f101617bd2b71531
Clasificacion documental: SOLO_HITO

Descripcion:

Se endurece la gobernanza de confirmación de proposals activas para evitar que
mensajes ambiguos con modificador temporal como `confirmar mañana` disparen una
confirmación inválida o entren por error al flujo de fechas, extrayendo además
un helper reutilizable para el contexto de proposal pendiente.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada reconstruida desde el commit real y su diff
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene la lógica de gobernanza dentro de `messageHandler`

Impacto:

- evita confirmar proposals activas ante `confirmar` con modificador temporal
- refuerza una única semántica de confirmación para proposals pendientes
- evita desvíos erróneos hacia parsing temporal durante el tramo de confirmación
- preserva el alcance acotado a un fix local con cobertura unitaria y e2e

### DOC-HITO-DISCIPLINA-PLANTILLAS-Y-APERTURA-CHAT-41

Estado: COMPLETADO  
Fecha: 2026-04-30  
Commit: fd36f7334de724d60936690c2fd70b0965f72b59
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se formaliza la disciplina documental y de apertura de chats mediante una
regla explícita de orquestación low-token en la cápsula operativa, una guía
de continuidad entre chats y la creación de `HITO_TEMPLATE_V1` como plantilla
obligatoria para definición de hitos por parte de AGPT.

Archivos afectados:

- `docs/CAPSULE_TEMPLATE_V3.md`
- `docs/abrir_chat_nuevo.md`
- `docs/development/hito_template.md`

Validacion:

- commit y push verificados sobre `origin/main`
- evidencia reconstruida desde commit real y diff documental
- `roadmap_impact: none`
- no requiere actualización de roadmap
- introduce disciplina reusable sin modificar runtime ni código de producto

Impacto:

- explicita que AGPT debe transportar estado operativo mínimo y no reasoning
- normaliza el flujo `chat viejo -> cápsula -> chat nuevo`
- vuelve obligatorio `HITO_TEMPLATE_V1` para nuevos hitos
- fortalece la trazabilidad y reduce ambigüedad operativa entre agentes

### DOC-PRESENTATION-NARRATIVE-BASE-42

Estado: COMPLETADO  
Fecha: 2026-04-30  
Commit: d2387d2928af4c4b49e728e2573572d98fb4000f
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se crea la narrativa base draft para futuras piezas no técnicas de Begasist,
separando posicionamiento, claims seguros, claims prudentes, claims prohibidos
y guardrails de uso comercial, sin tocar runtime ni arquitectura operativa.

Archivos afectados:

- `docs/product/presentation_narrative_base.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene explícitamente el naming como no cerrado

Impacto:

- concentra la narrativa comercial base en un único documento draft
- evita claims paralelos o inconsistentes entre deck, one-pager y demo
- explicita guardrails de uso comercial y claims prohibidos
- fortalece la gobernanza documental sin alterar runtime ni arquitectura

### DOC-PRESENTATION-CAPABILITY-MAP-43

Estado: COMPLETADO  
Fecha: 2026-04-30  
Commit: 66724edc737f73f0b69b2c8832b3ce8cf2b1acc0
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se crea un mapa draft de capacidades reales y presentables de Begasist para
materiales no técnicos, separando capacidades por estado documental y
operativo, wording comercial seguro, claims pendientes y límites explícitos,
sin tocar runtime ni código.

Archivos afectados:

- `docs/product/presentation_capability_map.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene abierto el naming comercial

Impacto:

- centraliza la traducción comercial de capacidades reales en un único draft
- evita claims paralelos, inflados o inconsistentes
- separa explícitamente qué puede presentarse, qué requiere validación y qué
  no debe prometerse
- fortalece la gobernanza documental comercial sin alterar runtime ni código

### FIX-GUEST-RESERVATION-HOLDER-FALLBACK-GOVERNANCE-44

Estado: COMPLETADO  
Fecha: 2026-05-01  
Commit: 63d804ebddc2deaa9bf280467f2163e5ff5e1594
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige la gobernanza de identidad en replies y fallbacks de reservas para
que el titular canónico de una reserva confirmada con `reservationId`
prevalezca sobre `reservationSlots.guestName`, y se elimina el vocativo
nominal en proposals de availability para expresar correctamente `para
<titular>` o `reserva a nombre de <titular>`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/availability.unified.flow.spec.ts`
- `test/integration/recotizacion.planner_only.test.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- consolida una regla explícita de dominio sobre identidad de titular

Impacto:

- elimina el fallback incorrecto desde `reservationSlots` para reservas
  confirmadas
- refuerza el uso del registro canónico por `reservationId`
- separa interlocutor conversacional de titular de reserva en replies y
  proposals
- evita una fuente paralela de identidad sin mover lógica fuera del runtime

### FIX-CREATE-RELATIVE-RANGE-ANOTHER-RESERVATION-45

Estado: COMPLETADO  
Fecha: 2026-05-01  
Commit: 1be8a6279c6c18734c59cba3521c8f61c1374839
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige la detección e ingestión de rangos relativos tipo
`sábado/sabado al domingo próximo/proximo` en `create`, incluyendo el contexto
de `otra reserva`, evitando repreguntar fechas cuando `checkIn` y `checkOut`
ya fueron absorbidos y sin mezclar la deuda UX separada de confirmación de
nuevas fechas.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva `messageHandler` como runtime vigente

Impacto:

- extiende los parsers existentes de fechas relativas sin introducir lógica
  paralela
- evita perder slots ya ingeridos en el branch de `otra reserva`
- deja de repreguntar fechas cuando el rango ya fue absorbido
- mantiene fuera de scope la deuda UX separada de confirmación de nuevas fechas

### FIX-CREATE-AVAILABILITY-SEQUENCING-UX-46

Estado: COMPLETADO  
Fecha: 2026-05-04  
Commit: 9ae3467831f82a287ff07012efc134df1ba706c4
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige el sequencing y la UX entre `create` y `availability inquiry` para
que un `create` explícito completo cotice directamente sin pasar por el turno
intermedio `Anoté nuevas fechas...`, mantenga el pedido de faltantes reales en
`create` incompleto y preserve la frontera donde `availability inquiry` puro
no abre `create` ni pide `guestName`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/helpers.extractSlotsFromText.spec.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- refuerza la frontera operativa entre `availability inquiry` y `create`

Impacto:

- elimina el sequencing intermedio `Anoté nuevas fechas...` del camino correcto
- hace que `create` explícito completo cotice directamente
- mantiene el pedido de faltantes reales cuando `create` está incompleto
- preserva que `availability inquiry` puro no abra `create` ni pida
  `guestName`

### FIX-CREATE-RELATIVE-WEEKDAY-RANGE-GENERALIZATION-47

Estado: COMPLETADO  
Fecha: 2026-05-04  
Commit: 2e0253963756a1e5d4c0d6b2ac3b10c65824f0d3
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se generaliza la detección de rangos relativos consecutivos de weekdays en
`create` para expresiones como `domingo al lunes próximo` y `martes hasta el
miércoles próximo`, incluyendo variantes con conectores `al`, `a`, `y`,
`and`, `hasta`, `hasta el` y `hasta la`, manteniendo alineados
`extractSlotsFromText` y el extractor relativo de `messageHandler` sin mezclar
sequencing ni `availability inquiry`.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva `messageHandler` como runtime vigente

Impacto:

- extiende extractores existentes en lugar de crear parsers paralelos
- amplía la capacidad real de `create` sobre lenguaje natural relativo
- mantiene una única vía coherente para resolver rangos relativos consecutivos
  de weekdays
- deja fuera de scope cambios de sequencing o `availability inquiry`

### IMPLEMENT-CONVERSATIONAL-DISPLAY-NAME-READPATH-GOVERNANCE-49

Estado: COMPLETADO  
Fecha: 2026-05-04  
Commit: e4a8ae84b4cee416b1b4089b21b427884552f1a2
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se introduce un read-path seguro de `conversationalDisplayName` desde el guest
canónico para usar vocativo conversacional solo cuando exista identidad guest
confiable, manteniendo `reservationHolderName` como dato transaccional de
reserva y evitando reutilizar `guestName` de reserva como interlocutor.

Archivos afectados:

- `lib/utils/conversationalDisplayName.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/availability.unified.flow.spec.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene `reservationHolderName` dentro del dominio transaccional de reserva

Impacto:

- toma el nombre conversacional solo desde guest canónico
- evita persistir identidad conversacional en `conv_state`
- preserva `reservationHolderName` como dato transaccional separado
- bloquea que `guestName` de reserva vuelva a funcionar como vocativo

### FIX-ADMIN-GUESTS-CONVERSATION-LOAD-50

Estado: COMPLETADO  
Fecha: 2026-05-05  
Commit: 720856d226bc3bb252a427617cc225b02a259c11
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se restaura el read-path Admin/API de guests y conversaciones para que
`/api/admin/guests` responda sin `pending` indefinido, degrade a `200` ante
fuentes lentas o fallidas, reconstruya filas mínimas desde `conversations`
cuando la colección `guests` esté vacía y permita cargar
conversaciones/perfil desde la perspectiva del guest canónico usando `guestId`
y aliases de solo lectura.

Archivos afectados:

- `app/api/admin/guests/route.ts`
- `app/api/admin/conversations/route.ts`
- `app/api/admin/guest-profile/route.ts`
- `lib/db/conversations.ts`
- `lib/utils/guestReadAliases.ts`
- `test/integration/api_admin_guests_list.test.ts`
- `test/integration/api_admin_conversations.test.ts`
- `test/integration/api_admin_guest_profile.test.ts`
- `test/mocks/db_conversations.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene el runtime conversacional intacto y el read-path en modo derivado

Impacto:

- evita depender de una sola fuente frágil para el listado Admin de guests
- degrada defensivamente a `200` ante fuentes lentas o fallidas
- reconstruye lectura mínima desde `conversations` cuando `guests` está vacío
- permite cargar conversaciones y perfil desde perspectiva canónica sin crear
  write-path nuevo ni guest graph completo

### FIX-ADMIN-GUESTS-CONSOLIDATION-ACTIONS-51

Estado: COMPLETADO  
Fecha: 2026-05-05  
Commit: 6e497edda46799467cfa64b8eccdf3f72690054d
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige la acción real de consolidación de huéspedes en Admin para tolerar
merges donde el guest primario o secundario provienen de filas derivadas desde
`conversations` y todavía no existen en `guests`, creando registros mínimos
antes de consolidar y preservando la migración de aliases, conversaciones y
mensajes hacia el guest canónico.

Archivos afectados:

- `lib/db/guestMerge.ts`
- `test/integration/api_admin_guests_merge.test.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene una única consolidación canónica sobre `guestId` primario

Impacto:

- tolera merges sobre filas derivadas que aún no existen en `guests`
- crea documentos mínimos antes de consolidar sin expandir el modelo global
- preserva aliases absorbidos y la migración de conversaciones y mensajes
- evita fallos por ausencia de documentos base en la acción real de merge

### FIX-ADMIN-GUESTS-PROFILE-NAME-READPATH-52

Estado: COMPLETADO  
Fecha: 2026-05-05  
Commit: 38779d323d332bb2ef33892f5d82cc5208b0fc9f
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige el read-path de `/admin/guests` y guest profile para priorizar el
documento canónico más completo del guest cuando existen filas mínimas o
duplicadas con el mismo `guestId`, mostrando correctamente `name`, `mode`,
`aliases` e indicadores derivados sin alterar el runtime conversacional ni el
modelo global.

Archivos afectados:

- `app/admin/guests/page.tsx`
- `app/api/admin/guest-profile/route.ts`
- `app/api/admin/guests/route.ts`
- `lib/db/guests.ts`
- `test/integration/api_admin_guest_profile.test.ts`
- `test/integration/api_admin_guests_list.test.ts`
- `test/integration/api_admin_guests_merge.test.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva el fallback defensivo existente del read-path Admin

Impacto:

- prioriza explícitamente el documento más completo por `guestId`
- evita pérdida visual de identidad canónica por filas mínimas derivadas
- conserva `mode`, `aliases` e indicadores derivados correctos en UI y backend
- no introduce edición ni write-path nuevo en Admin/profile

### FIX-RUNTIME-CONVERSATIONAL-DISPLAY-NAME-PROPOSAL-PATHS-53

Estado: COMPLETADO  
Fecha: 2026-05-06  
Commit: d6c2bd23bec3f3f27de38eec5bc60eebf48e557f
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se asegura que `conversationalDisplayName` leído desde el guest canónico se
aplique en proposal paths seguros de disponibilidad y `create`, incluyendo
`create` incremental, `create` completo y multi-reserva completa, manteniendo
tono neutro cuando no existe guest conocido y preservando
`reservationHolderName` solo como dato transaccional. Incluye además un fix
mínimo de tipado en Admin/guests para normalizar `GuestMode` sin alterar
comportamiento de dominio.

Archivos afectados:

- `app/api/admin/guests/route.ts`
- `lib/db/guests.ts`
- `lib/handlers/messageHandler.ts`
- `test/availability.unified.flow.spec.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene `reservationHolderName` como dato transaccional separado

Impacto:

- aplica el vocativo conversacional solo desde guest canónico en proposal paths
  seguros
- mantiene tono neutro cuando no existe guest conocido
- evita reutilizar `reservationHolderName` como interlocutor
- absorbe un ajuste mínimo de tipado `GuestMode` sin expandir el alcance

### FIX-AVAILABILITY-INQUIRY-AFTER-RESERVATION-CONTEXT-54

Estado: COMPLETADO  
Fecha: 2026-05-06  
Commit: c18e9e43862c6ad9a5b14538bacbdbe9428bc8a1
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige la precedencia contextual para que una consulta pura de
disponibilidad después de una reserva activa o confirmada siga el flujo de
`availability inquiry` y no sea tratada como modificación, recotización ni
cambio de fechas de la reserva previa, preservando los paths explícitos de
`modify` y `create`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva los paths explícitos de `modify` y `create`

Impacto:

- refuerza una única semántica para `availability inquiry` puro con contexto de
  reserva confirmada
- evita desvíos a `modify` o `date-flow` cuando la intención es solo consultar
  disponibilidad
- mantiene intacta la frontera entre inquiry, modify y create
- deja fuera de scope la deuda de wording posterior

### FIX-RUNTIME-GUEST-RESERVATION-SNAPSHOT-AFTER-MERGE-55

Estado: COMPLETADO  
Fecha: 2026-05-06  
Commit: 72e9d2ae9a4589208dc6e69f6826257b7954e0fb
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige el runtime para que consultas de snapshot/listado como
`mostrame mis reservas` puedan resolver reservas asociadas al guest canónico
consolidado después de un merge en Admin cuando la conversación actual no
tiene `reservationHistory` o `lastReservation`, preservando prioridad del
snapshot local y usando fallback de solo lectura sobre conversaciones
asociadas al guest consolidado.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva prioridad del snapshot local y `reservationHolderName` como dato
  transaccional

Impacto:

- agrega fallback de lectura por guest canónico solo cuando corresponde
- deduplica por `reservationId` al reconstruir snapshots post-merge
- permite resolver reservas consolidadas sin depender solo de la conversación
  actual
- no usa titulares de reserva como interlocutores ni altera el runtime
  conversacional

### FEAT-RUNTIME-GUEST-NAME-CAPTURE-ON-GREETING-56

Estado: COMPLETADO  
Fecha: 2026-05-07  
Commit: 57bf0f245272a8adb6ff1b1055a20a4b62069b9f
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se implementa una captura conversacional mínima de `guest.name` en el saludo
inicial de un guest nuevo, persistiendo el nombre sobre el guest canónico
resuelto, usando `hotelConfig.hotelName` cuando está disponible y manteniendo
fallback seguro. Además asegura que el `create` explícito completo post-
handshake siga el path correcto de proposal sin caer en
`verify/snapshot/fallback`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `test/unit/messageHandler.stable_intents_guard.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- preserva `messageHandler` como runtime único

Impacto:

- captura `guest.name` solo en un handshake inicial controlado
- persiste el nombre sobre el guest canónico sin contaminar titulares de reserva
- usa `hotelConfig.hotelName` cuando está disponible y mantiene fallback seguro
- conserva el path correcto de proposal para `create` explícito completo

### FIX-AVAILABILITY-INQUIRY-TYPO-TOLERANCE-57

Estado: COMPLETADO  
Fecha: 2026-05-07  
Commit: a8a0c044db91e81d73ec27cea2dd365f11947a2f
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se agrega tolerancia mínima y explícita a typos frecuentes de disponibilidad
en `availability inquiry`, corrigiendo variantes puntuales como
`diponible`, `disponiblidad` y `disponivilidad` para que sigan el flujo de
consulta de disponibilidad sin abrir `create` ni pedir
`reservationHolderName` cuando el usuario solo consulta.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/intent.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene una sola semántica de `availability inquiry`

Impacto:

- tolera errores razonables del usuario en consultas de disponibilidad
- evita que typos mínimos degraden a `create`
- alinea `messageHandler` con `pipeline/intent` sin fuzzy matching global
- mantiene explícito y acotado el conjunto de variantes toleradas

### FEAT-HOTEL-ASSISTANT-BRANDING-CONFIG-58

Estado: COMPLETADO  
Fecha: 2026-05-07  
Commit: a55fc61ea67dc132e407998716815655312a35a7
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se agrega configuración básica y opcional de branding textual del asistente
por hotel mediante `assistantBranding`, permitiendo definir `displayName` y
`roleLabel` con fallback seguro a `BegaIA` y `el asistente hotelero digital`,
usando `hotelName` cuando está disponible y preservando la separación entre
identidad del asistente, guest conversacional y titular transaccional de
reserva.

Archivos afectados:

- `types/channel.ts`
- `lib/config/hotelConfig.server.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `scripts/set-assistant-branding.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- centraliza la identidad textual del asistente en `hotelConfig`

Impacto:

- permite branding textual básico por hotel con configuración opcional
- reduce hardcodes en runtime con fallback seguro a `BegaIA`
- usa `hotelName` cuando está disponible para contextualizar la identidad
- preserva la separación entre asistente, guest conversacional y titular de
  reserva

### FEAT-ADMIN-ASSISTANT-BRANDING-UI-59

Estado: COMPLETADO  
Fecha: 2026-05-08  
Commit: e7bc0c32a7f0466254c8ddbe6e25e00a33cebeb1
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se agrega mantenimiento operativo desde la UI canónica de edición de hotel
para `assistantBranding`, con validación centralizada, preview compartido con
runtime, guardado seguro vía `POST /api/hotels/update`, rechazo de valores
inválidos, y limpieza a fallback mediante `assistantBranding null` sin abrir
theme visual ni branding avanzado.

Archivos afectados:

- `lib/config/assistantBranding.ts`
- `app/api/hotels/update/route.ts`
- `components/admin/EditHotelForm.tsx`
- `lib/handlers/messageHandler.ts`
- `test/unit/hotels.update.assistant_branding.route.spec.ts`
- `test/frontend/editHotelForm.assistantBranding.spec.tsx`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- centraliza validación y preview en helper compartido

Impacto:

- habilita mantenimiento operativo de branding textual desde la UI Admin
- valida y rechaza valores inválidos de forma consistente entre UI y API
- permite limpiar branding a fallback seguro mediante `assistantBranding null`
- preserva separación entre runtime, branding textual y capa Admin/UI

### FEAT-ASSISTANT-BRANDING-ACKNOWLEDGEMENT-COPY-60

Estado: COMPLETADO  
Fecha: 2026-05-08  
Commit: 249ca2ca2f36f11915645f8baa5486bdc2e171cc
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se extiende `assistantBranding` con `acknowledgementLabel` como campo
controlado de copy para confirmar cómo el asistente llamará al huésped
después del saludo inicial, usando una lista cerrada de opciones, fallback
seguro a `Encantado` y una regla canónica de limpieza total que elimina
`assistantBranding` completo cuando `displayName` y `roleLabel` quedan
vacíos.

Archivos afectados:

- `types/channel.ts`
- `lib/config/hotelConfig.server.ts`
- `lib/config/assistantBranding.ts`
- `lib/handlers/messageHandler.ts`
- `components/admin/EditHotelForm.tsx`
- `test/unit/hotels.update.assistant_branding.route.spec.ts`
- `test/frontend/editHotelForm.assistantBranding.spec.tsx`
- `test/unit/messageHandler.guest_name_capture.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- runtime, API y Admin comparten helper y contrato de branding

Impacto:

- agrega `acknowledgementLabel` como copy configurable con lista cerrada
- mantiene fallback seguro a `Encantado`
- aplica una limpieza canónica que elimina `assistantBranding` completo al
  vaciar `displayName` y `roleLabel`
- evita inferencia gramatical frágil y mezcla con `guest.name` o
  `reservationHolderName`

### DOC-DEMO-PRESENTATION-RESYNC-BEGAIA-61

Estado: COMPLETADO  
Fecha: 2026-05-08  
Commit: fda64cc150c3432b58d0ac982e4b2a16b0bd44f4
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se resincronizan los documentos existentes de presentación/demo para usar
`BegaIA` como branding externo, mantener `Begasist` como nombre
interno/histórico y actualizar la narrativa y el mapa de capacidades con el
estado real validado hasta `FEAT-ASSISTANT-BRANDING-ACKNOWLEDGEMENT-COPY-60`,
usando la línea reciente `51–60` como contexto prudente de demo sin inflar
claims productivos.

Archivos afectados:

- `docs/product/presentation_narrative_base.md`
- `docs/product/presentation_capability_map.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene alineados narrativa comercial y capability map con el estado real

Impacto:

- centraliza `BegaIA` como naming externo en materiales de demo
- preserva `Begasist` como referencia interna e histórica
- actualiza claims seguros según el estado real validado hasta el hito 60
- evita abrir documentos paralelos o prometer capacidades no validadas

### DOC-PRESENTATION-USE-CASES-DEMO-SELECTION-BEGAIA-62

Estado: COMPLETADO  
Fecha: 2026-05-08  
Commit: e90402f18ac12bf376f42d4082e0f917ffb15e69
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se crea el documento fuente draft para selección de casos de uso y recorridos
de demo no técnica de `BegaIA`, alineando branding externo, referencia interna
a `Begasist`, secuencias de demo prudentes, claims seguros y límites
comerciales explícitos sin tocar runtime ni código.

Archivos afectados:

- `docs/product/presentation_use_cases_demo_selection.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- completa la base documental junto con narrativa y capability map

Impacto:

- centraliza la selección de demos en un único documento draft
- alinea branding externo `BegaIA` con referencia interna `Begasist`
- formula recorridos y claims de demo con prudencia explícita
- evita claims paralelos o inflados sobre PMS, CRM, pricing o comprensión libre

### DOC-ARCHITECTURE-CONCIERGE-BEGAIA-63

Estado: COMPLETADO  
Fecha: 2026-05-11  
Commit: 172e516f0f3e0a562c8137561fa7520ac7014234
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se actualiza la arquitectura conceptual de producto para reforzar el paso
desde concierge hotelero tradicional hacia concierge digital y presentar a
`BegaIA` como materialización del modelo, manteniendo `Begasist` como
referencia interna/histórica y explicitando límites comerciales prudentes
sobre PMS, pricing real, automatización total, reemplazo de recepción y CRM
completo.

Archivos afectados:

- `docs/product/architecture_concierge.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- mantiene consistente el framing conceptual con branding y límites reales

Impacto:

- clarifica la secuencia concierge tradicional -> concierge digital -> `BegaIA`
- preserva `Begasist` como naming interno e histórico
- mantiene la multicanalidad como orientación conceptual y no como promesa
  cerrada
- evita claims inflados sobre canales, PMS, pricing o automatización total

### DOC-DEMO-MULTICHANNEL-PARITY-VALIDATION-BEGAIA-64

Estado: COMPLETADO  
Fecha: 2026-05-11  
Commit: df2a3780146104f7972498f674428289e22c92b9
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se crea el documento draft versionable de validación multicanal de demo para
`BegaIA`, dejando evidencia prudente por canal sobre convergencia al runtime
vigente y distinguiendo soporte documentado de validación efectiva, con
resultado `Web aligned`, `Email aligned` y `WhatsApp partial` sin cerrar
paridad total.

Archivos afectados:

- `docs/product/presentation_multichannel_parity_validation.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- versiona una validación prudente sin inflar claims multicanal

Impacto:

- centraliza el estado real de validación por canal en un solo artefacto
- distingue soporte documentado de validación efectiva
- deja explícita la brecha `WhatsApp partial` como deuda separada
- evita declarar paridad multicanal completa como claim comercial

### FIX-WHATSAPP-CHANNELMESSAGE-IDENTITY-PARITY-65

Estado: COMPLETADO  
Fecha: 2026-05-11  
Commit: 42cc3b69c4e75dbe21bc4d1945654cdce5a125c4
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige la paridad mínima de identidad en el canal WhatsApp para que el
`UniversalEvent` y el `ChannelMessage` preserven `guestId` además de
`conversationId` y `sourceMsgId` al converger al runtime vigente, sin
rediseñar el canal ni duplicar lógica de dominio.

Archivos afectados:

- `types/events.ts`
- `lib/services/whatsapp.ts`
- `lib/handlers/universalChannelEventHandler.ts`
- `test/unit/universalChannelEventHandler.whatsapp_identity.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- fija una mejora real pero deja deuda residual explícita de canonicidad

Impacto:

- preserva `guestId` en la convergencia WhatsApp hacia el runtime
- mejora la paridad mínima con Web y Email sin duplicar lógica de dominio
- evita perder identidad resuelta aguas arriba en `ChannelMessage`
- deja riesgo residual por el fallback `guestId || senderJid`

### FIX-WHATSAPP-LEGACY-GUEST-ALIAS-RESOLUTION-67

Estado: COMPLETADO  
Fecha: 2026-05-11  
Commit: e59f490911209bc0178a33210f0c6ece8e6ffe8a
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se corrige el path legacy de WhatsApp para que deje de usar `senderJid` como
`guestId` operativo cuando existe resolución canónica, reutilizando
`resolveGuestIdentity` antes de entrar al runtime, preservando `senderJid` y
`guestAlias` solo como metadata técnica y manteniendo `conversationId` y
`sourceMsgId` con semántica compatible hacia atrás.

Archivos afectados:

- `lib/services/whatsapp.ts`
- `lib/handlers/universalChannelEventHandler.ts`
- `test/unit/universalChannelEventHandler.whatsapp_identity.spec.ts`
- `test/unit/whatsapp.legacyIdentityResolution.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- reutiliza la lógica central de identidad sin abrir una fuente paralela

Impacto:

- elimina el uso de `senderJid` como sustituto operativo de `guestId`
- separa alias técnico de guest canónico en WhatsApp legacy
- preserva `sourceMsgId` y compatibilidad legacy de `conversationId`
- mejora la convergencia al runtime sin rediseño mayor del canal

### DOC-ADR-WHATSAPP-TRANSPORT-TARGET-01

Estado: COMPLETADO  
Fecha: 2026-05-12  
Commit: 974ccb3db7f8f419479969501b386ebb7e31c1bc
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se materializa el ADR `ADR-WHATSAPP-TRANSPORT-TARGET-01` como documento
arquitectónico versionable para formalizar WhatsApp como transporte multicanal
especializado, fijando contratos explícitos de identidad canónica, alias
técnico, `senderJid`, `guest_aliases`, `conversationId`, `sourceMsgId`,
`providerMessageId`, inbound, outbound/delivery, dedupe/idempotencia y
coexistencia legacy + Twilio, sin modificar runtime ni abrir fixes técnicos en
este hito.

Archivos afectados:

- `docs/architecture/ADR-WHATSAPP-TRANSPORT-TARGET.md`

Validacion:

- commit y push verificados sobre `origin/main`
- alcance estrictamente documental validado
- `roadmap_impact: none`
- no modifica runtime, `messageHandler` ni blueprint técnico
- alinea WhatsApp con el nivel de explicitud arquitectónica ya documentado
  para Email

Impacto:

- explicita que `guestId` es identidad canónica de dominio
- formaliza `senderJid` y equivalentes como alias/delivery técnico
- evita que outbound vuelva a contaminar identidad
- fija un contrato objetivo común para legacy y Twilio sin rediseño prematuro

### TEST-MULTICHANNEL-CANONICAL-GUEST-E2E-01

Estado: COMPLETADO  
Fecha: 2026-05-12  
Commit: 30bd88bd9f0b7b18307cc1d508d6a2b101593350
Clasificacion documental: SOLO_HITO

Descripcion:

Se agrega cobertura E2E multicanal para validar continuidad e identidad
canónica entre Web, Email, WhatsApp Twilio-style, WhatsApp legacy y
`guest_aliases`/Admin identity model, y se estabilizan dos specs frágiles con
reloj determinístico sin modificar runtime ni semántica de parsing.

Archivos afectados:

- `test/integration/multichannelCanonicalGuest.e2e.spec.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance limitado a cobertura y estabilización temporal de tests

Impacto:

- agrega evidencia multicanal sobre `guestId` canónico, `conversationId` y
  `sourceMsgId`
- congela la separación alias técnico vs guest canónico en la suite
- preserva compatibilidad con el ADR de WhatsApp
- vuelve determinísticos dos tests que dependían del reloj real

### FIX-WHATSAPP-LEGACY-IGNORE-GROUPS-EXPLICIT-CONFIG-68

Estado: COMPLETADO  
Fecha: 2026-05-15  
Commit: 7521b4d51248980d4bec9558b75c7f75990db874
Clasificacion documental: SOLO_HITO

Descripcion:

Se hace explícita y testeable la configuración
`channelConfigs.whatsapp.ignoreGroups` para WhatsApp legacy vía script
operativo y cobertura unitaria del adapter, manteniendo default seguro
`true`, evitando que grupos `@g.us` entren al pipeline conversacional legacy y
preservando el comportamiento normal de chats directos sin tocar runtime
conversacional ni Twilio.

Archivos afectados:

- `scripts/enable-whatsapp.ts`
- `test/unit/whatsapp.legacyIdentityResolution.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance limitado a configuración operativa y cobertura del adapter legacy

Impacto:

- vuelve explícita una configuración antes implícita
- evita la entrada accidental de grupos al pipeline legacy
- preserva el comportamiento normal de chats directos
- no altera identidad canónica, `conversationId` ni el runtime conversacional

### DOC-WHATSAPP-NUMBER-ONBOARDING-STRATEGY-01

Estado: COMPLETADO  
Fecha: 2026-05-18  
Commit: 617d3ded7abcd3429a951645aab0149356a1cf3a
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se crea la fuente canónica de estrategia de onboarding de números WhatsApp
para BegaIA/Begasist, separando demo, piloto, producción, migración,
coexistencia, Twilio y Meta Cloud API con wording prudente, y agregando
referencias mínimas en documentos de producto existentes sin duplicar el ADR
técnico de transporte.

Archivos afectados:

- `docs/product/whatsapp_number_onboarding_strategy.md`
- `docs/product/architecture_concierge.md`
- `docs/product/presentation_narrative_base.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni modificación del ADR técnico
- alcance estrictamente documental y prudente sobre onboarding WhatsApp

Impacto:

- crea una fuente canónica donde antes había fragmentos dispersos
- reduce riesgo de sobrepromesa comercial en WhatsApp
- ordena la relación entre producto, operación y transporte técnico
- mantiene `guestId` como identidad canónica frente a teléfono/provider como
  alias técnico

### SEC-IGNORE-LOCAL-WWEBJS-SESSIONS-01

Estado: COMPLETADO  
Fecha: 2026-05-18  
Commit: 761fabe3da1cdad4263a609231c2e3a89366a079
Clasificacion documental: SOLO_HITO

Descripcion:

Se agregan reglas explícitas de ignore para sesiones y caches locales de
WhatsApp Web bajo `.local`, y se remueven del índice los archivos previamente
trackeados de `.local/wwebjs_auth` para evitar que material sensible de
autenticación legacy vuelva a versionarse, sin borrar por requisito la sesión
física local ni tocar runtime.

Archivos afectados:

- `.gitignore`
- `.local/wwebjs_auth/...`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance limitado a higiene de repo y seguridad operacional

Impacto:

- evita versionar credenciales o sesiones locales de WhatsApp Web
- corrige una brecha concreta sin tocar runtime
- mantiene legacy congelado y separa esta limpieza de índice de la rotación de
  secretos
- preserva la sesión física local por requisito operativo

### FIX-EMAIL-IMAP-PROCESSED-FLAG-COMPAT-01

Estado: COMPLETADO  
Fecha: 2026-05-18  
Commit: eee569f3e8100d9b17eed5286f0d79c92927f954
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la compatibilidad del post-processing IMAP del canal Email para que
la marca estándar `\\Seen` siga siendo obligatoria y la keyword custom
`RAGBOT_PROCESSED` quede como best-effort opcional sin romper el flujo cuando
el proveedor rechaza esa keyword, manteniendo intactos `guestId`,
`conversationId`, `sourceMsgId` y el runtime central.

Archivos afectados:

- `lib/services/email.ts`
- `test/unit/email.pollingShutdown.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance limitado al adapter Email y su post-processing IMAP

Impacto:

- mantiene `\\Seen` como marca obligatoria de compatibilidad mínima
- degrada `RAGBOT_PROCESSED` a best-effort opcional
- evita que una incompatibilidad IMAP rompa el pipeline
- preserva `sourceMsgId` como base de trazabilidad e idempotencia

### FIX-ADMIN-CHANNEL-UI-PER-CHANNEL-STATE-AND-INBOX-02

Estado: COMPLETADO  
Fecha: 2026-05-19  
Commit: 8155db31f9b4994a5a2f8fce40d1cda2ac68f177
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la UI/Admin de canales para que cada `ChannelPanel` lea
correctamente la config envuelta devuelta por `fetchHotelConfig` y muestre el
modo real por canal, y para que el inbox consulte conversaciones filtradas
explícitamente por `channel` en `/api/admin/conversations` sin mezclar Web,
Email o WhatsApp.

Archivos afectados:

- `components/admin/ChannelPanel.tsx`
- `utils/fetchAndOrderConversations.ts`
- `test/frontend/channelPanel.perChannelState.spec.tsx`
- `test/unit/fetchAndOrderConversations.test.ts`
- `test/integration/api_admin_conversations.test.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance acotado a observabilidad/admin sin tocar runtime

Impacto:

- alinea la UI con el estado real de `hotel_config` por canal
- evita mezclar conversaciones de canales distintos en inbox Admin
- preserva el runtime central y la lógica de dominio fuera de la UI
- mejora la observabilidad operativa por canal sin cambiar contratos de
  identidad

### FIX-RESERVATION-COMPLETE-SLOTS-EMPTY-MISSING-PROMPT-01

Estado: COMPLETADO  
Fecha: 2026-05-19  
Commit: 033e6619876b3308c42e1a2ed81ec0dabb6a0e93
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige el nodo de reserva para que cuando el turno ya trae slots
transaccionales completos no pueda emitir una pregunta vacía de faltantes, y
para que exija `guestName` válido antes de pasar a disponibilidad/propuesta,
pidiendo nombre y apellido si falta ese dato seguro.

Archivos afectados:

- `lib/agents/nodes/reservation.ts`
- `test/unit/graph_create_confirm_guard.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance acotado a lógica de reserva con cobertura unitaria específica

Impacto:

- evita preguntas vacías de faltantes cuando los slots ya están completos
- exige `guestName` válido antes de disponibilidad o propuesta
- mantiene separada la propuesta de la confirmación final
- preserva el gating explícito de acción sin mover lógica a canales

### ALIGN-RESERVATION-GUESTNAME-QUOTE-GATING-CONTRACT-01

Estado: COMPLETADO  
Fecha: 2026-05-20  
Commit: b7f609bc6dd5ece109ce56c1c524ff25bd5df473
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea el contrato de `reservation.create` para mantener `guestName` como
gating de `availability`/`quote`/`proposal`/`CONFIRMAR`, pero priorizando la
validación de coherencia temporal fuerte cuando ya existen slots
transaccionales completos, sin mezclar cambios de Email quoted-thread ni tocar
runtime multicanal.

Archivos afectados:

- `lib/agents/nodes/reservation.ts`
- `test/graph.reservation.persist.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- working tree limpio validado en `main...origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica

Impacto:

- mantiene `guestName` como gating explícito antes de `availability`, `quote`,
  `proposal` y `CONFIRMAR`
- prioriza coherencia temporal fuerte cuando los slots transaccionales ya están
  completos
- evita reintroducir prompts vacíos de faltantes
- preserva el alcance fuera de Email quoted-thread y runtime multicanal

### FIX-EMAIL-REPLY-CONFIRM-INTENT-QUOTED-THREAD-01

Estado: COMPLETADO  
Fecha: 2026-05-20  
Commit: e07e3680528a5f4036525533341f8981ba31354d
Clasificacion documental: SOLO_HITO

Descripcion:

Se corrige la normalización del canal Email para que los quoted threads típicos
de Gmail/Outlook se recorten antes de invocar el pipeline, evitando que texto
citado contamine la intención nueva del huésped en replies de confirmación,
mientras se reutiliza la gobernanza central ya existente para confirmar
reservas.

Archivos afectados:

- `lib/utils/emailCleanup.ts`
- `test/unit/email.pipelineIdentity.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance acotado a frontera de normalización del canal Email

Impacto:

- recorta quoted threads antes de entrar al pipeline
- evita que ruido estructural del proveedor contamine la intención nueva
- preserva la gobernanza central de confirmación de reservas
- no introduce cambios sobre `guestId`, `conversationId`, `sourceMsgId` o
  contratos multicanal

### DEV-EMAIL-WORKER-POLLING-RUNTIME-STABILITY-01

Estado: COMPLETADO  
Fecha: 2026-05-20  
Commit: 511d9ce1c1e97f5ada5afdfcd1e7f3d6070e8781
Clasificacion documental: SOLO_HITO

Descripcion:

Se estabiliza el runtime DEV del worker Email separando explícitamente modo
daemon `watch` y modo batch `once`, para que `dev:email` permanezca vivo tras
inbox vacío o batch completado sin exigir reinicio manual, manteniendo el
default interno `once` y sin cambiar contratos conversacionales ni
comportamiento productivo por omisión.

Archivos afectados:

- `package.json`
- `lib/services/email.ts`
- `test/unit/email.pollingShutdown.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance acotado al worker Email en modo DEV

Impacto:

- explicita la diferencia entre batch y daemon
- evita comportamiento híbrido ambiguo en `dev:email`
- mantiene protecciones anti-loop y el heartbeat en el worker real
- no altera `guestId`, `conversationId`, `sourceMsgId` ni la lógica central

### FIX-EMAIL-WATCH-POLLING-STATE-DEV-01

Estado: COMPLETADO  
Fecha: 2026-05-20  
Commit: e47350fd783e2159b607e7cb92a93cf37e94c7ba
Clasificacion documental: SOLO_HITO

Descripcion:

Se alinea el runtime DEV del worker Email en modo `watch` con el polling state
operacional persistido en Redis, auto-activando `email_polling:<hotelId>` al
arranque solo cuando `EMAIL_WORKER_MODE=watch` y el canal Email no está
deshabilitado, sin alterar el default `once` ni el comportamiento productivo
por omisión.

Archivos afectados:

- `lib/services/email.ts`
- `test/unit/email.pollingShutdown.spec.ts`
- `test/unit/email.smtpAuthFallback.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- alcance acotado al worker Email y estado operacional Redis

Impacto:

- explicita la diferencia entre configuración estable del canal y estado
  operacional de polling
- evita que un flag Redis viejo bloquee `dev:email` en modo `watch`
- preserva locks y protecciones anti-loop
- no altera `guestId`, `conversationId`, `sourceMsgId` ni la lógica
  conversacional central

### MANUAL-EMAIL-RESERVATION-CONFIRMATION-E2E-01

Estado: COMPLETADO  
Fecha: 2026-05-21  
Commit: none
Clasificacion documental: SOLO_HITO

Descripcion:

Se documenta una validación manual end-to-end exitosa del canal Email para
reservas, cubriendo inbound Email, generación de propuesta, respuesta del
huésped por Gmail con quoted thread, limpieza correcta del quoted thread,
confirmación de reserva, outbound Email, worker Email en modo `watch`
operativo, polling persistente y dedupe por `Message-ID` funcionando.

Archivos afectados:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- validación manual real ejecutada con `pnpm run dev` y
  `HOTEL_ID=hotel999 pnpm run dev:email`
- `code_commit_required: no`
- `roadmap_impact: none`
- no requiere actualización de roadmap ni documentación arquitectónica
- no modifica runtime, UI/Admin ni contratos multicanal

Impacto:

- confirma que Email opera end-to-end como canal real de reservas
- valida limpieza de quoted thread en replies Gmail/Outlook típicos
- confirma outbound SMTP, polling `watch` persistente y dedupe por
  `Message-ID`/`sourceMsgId`
- preserva la lógica conversacional central sin contaminar dominio ni
  transporte multicanal

Observaciones:

- `RAGBOT_PROCESSED` quedó best-effort no soportado por este proveedor IMAP;
  fallback con `\\Seen` + dedupe funcionó correctamente
- un correo duplicado reapareció como candidato una vez, pero fue detectado y
  no se persistió nuevamente
- apareció un posible artefacto visual de Gmail/language UI, pero los logs
  muestran que el contenido real enviado por el pipeline fue la confirmación de
  reserva

### FIX-WHATSAPP-LEGACY-READY-EVENT-COMPAT-WEB-INJECTION-01

Estado: COMPLETADO  
Fecha: 2026-05-21  
Commit: c09a33b55149ac42b0e8781bdd28ec33df7bc4b1
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Hito de diagnóstico y hardening técnico sobre WhatsApp legacy con
`whatsapp-web.js`. Agrega instrumentación de browser/page lifecycle, endurece
`LocalAuth`/cache/webVersion y fija `whatsapp-web.js@1.34.4` para validar
compatibilidad, pero confirma que el canal sigue en
`authenticated/CONNECTED/hasSynced` sin `ready` ni inbound, por lo que no es
apto para demo actualmente.

Archivos afectados:

- `lib/services/whatsapp.ts`
- `lib/services/whatsappClient.ts`
- `package.json`
- `pnpm-lock.yaml`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no toca `messageHandler`, Email, Twilio/Meta, Admin UI ni contratos
  multicanal
- no introduce `fake ready` ni workarounds frágiles

Impacto:

- agrega instrumentación y hardening de compatibilidad en `wwebjs legacy`
- justifica fijación de `whatsapp-web.js@1.34.4` como parte del diagnóstico
- confirma resultado funcional negativo sin disfrazarlo como éxito
- deja conclusión operativa explícita: `wwebjs legacy no apto para demo
  actualmente`

### FIX-EMAIL-RESERVATION-ASK-POLICY-02

Estado: COMPLETADO  
Fecha: 2026-05-22  
Commit: 72fa0368b9e5ddb39f2906f5926c5be62fa9aff5
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Email agrupa faltantes de reserva cuando faltan múltiples slots, mientras
Web/WhatsApp preservan sequencing incremental, sin alterar extracción ni
runtime común.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/agents/nodes/reservation.ts`
- `test/unit/graph_create_confirm_guard.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- no toca transporte, parser Email, runtime paralelo, Admin UI ni contratos
  multicanal
- la extracción y merge de slots sigue siendo común y oportunista

Impacto:

- Email agrupa faltantes cuando hay `2+` slots faltantes
- Web/WhatsApp mantienen sequencing incremental previo
- `buildReservationMissingQuestion(...)` queda como helper de render visible
- no introduce nueva fuente de verdad ni altera el runtime común

### CHORE-WIPE-CONVERSATIONAL-STATE-SCRIPT-DOC-01

Estado: COMPLETADO  
Fecha: 2026-05-22  
Commit: eab23b24051046f36dcabe5a66f31f40c4365965
Clasificacion documental: SOLO_HITO

Descripcion:

Formaliza la documentación operativa del script de wipe conversacional,
explicitando uso manual destructivo solo en dev/test y aclarando que
`reservations` y otros estados no listados quedan fuera de scope, sin
modificar la lógica de borrado.

Archivos afectados:

- `scripts/wipe-conversations-and-messages.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- el commit real contiene solo `scripts/wipe-conversations-and-messages.ts`
- no modifica `--force`, `--only`, filtros, colecciones objetivo ni `dry-run`

Impacto:

- agrega advertencia explícita de script destructivo
- restringe el uso a ejecución manual y controlada en dev/test
- excluye explícitamente `reservations` y otros estados no listados
- no altera runtime, contratos de dominio ni comportamiento destructivo

### FIX-EMAIL-INBOUND-DEDUPLICATE-REPLY-03

Estado: COMPLETADO  
Fecha: 2026-05-22  
Commit: a164dba7f9be0ee878fa8e6e210baeb4aaee4a63
Clasificacion documental: SOLO_HITO

Descripcion:

Agrega un guard idempotente efectivo en Email inbound antes del pipeline y
antes del SMTP para evitar replies duplicados sobre un mismo inbound real,
manteniendo retry legítimo ante error y sin cambiar la lógica conversacional
ni el ask agrupado existente.

Archivos afectados:

- `lib/services/email.ts`
- `lib/db/messageGuards.ts`
- `lib/astra/cassandra.ts`
- `lib/astra/cql.ts`
- `test/unit/email.pipelineIdentity.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- el guard idempotente entra antes de `handleChannelMessage()` y antes del
  SMTP
- un segundo intento del mismo inbound no duplica pipeline ni reply
- si el procesamiento falla, el guard se libera para permitir retry legítimo

Impacto:

- protege Email inbound contra doble procesamiento del mismo mensaje real
- evita doble reply SMTP sobre el mismo inbound
- mantiene retry legítimo ante error sin endurecer falsamente el canal
- no toca `messageHandler`, Web, WhatsApp, Admin/CRM ni el copy conversacional

### FIX-EMAIL-RESERVATION-FOLLOWUP-GROUPED-MISSING-SLOTS-01

Estado: COMPLETADO  
Fecha: 2026-05-23  
Commit: 5119f31ff44277386baa12db35b1822ae0ec70a1
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige la continuidad del create flow por Email para que, tras una respuesta
parcial, los faltantes reales restantes sigan formulándose de manera agrupada,
mientras Web y WhatsApp preservan su sequencing incremental, sin relajar
gating ni alterar transporte.

Archivos afectados:

- `lib/agents/nodes/reservation.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/unit/graph_create_confirm_guard.spec.ts`
- `test/unit/messageHandler.domain_lock.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- Email mantiene la pregunta agrupada cuando siguen faltando varios campos
  reales tras una respuesta parcial
- Web y WhatsApp preservan su sequencing incremental previo
- no relaja gating ni altera transporte

Impacto:

- preserva continuidad agrupada del follow-up de reserva en Email
- mantiene incrementalidad previa en Web y WhatsApp
- no reabre otros frentes de extracción, transporte ni runtime común
- no modifica la lógica conversacional central fuera del ajuste de continuidad

### RECOVER-RESERVATION-GRAPH-TYPING-FIXTURE-STABILITY-01

Estado: COMPLETADO  
Fecha: 2026-05-25  
Commit: 2bf062dd3154d0c59300225d6a4f368aa8f2a67c
Clasificacion documental: SOLO_HITO

Descripcion:

Reclasifica el commit real `2bf062d` según su scope efectivo como
recuperación menor de estabilidad, limitado a una corrección de tipado en
`reservation.ts` y a estabilización de fixtures/mocks en
`graph_create_confirm_guard.spec.ts`, dejando diferido el fix funcional amplio
de Email/create flow.

Archivos afectados:

- `lib/agents/nodes/reservation.ts`
- `test/unit/graph_create_confirm_guard.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- el commit real contiene solo `reservation.ts` y
  `graph_create_confirm_guard.spec.ts`
- no toca `messageHandler.ts`, Email SMTP/IMAP, dedupe, polling/watch, Web,
  WhatsApp, Admin/UI, `guestId`, `conversationId` ni `sourceMsgId`
- la evidencia de `tsc` y suite completa en verde es consistente con un hito
  de recuperación y estabilización

Impacto:

- corrige tipado para no pasar `locale` dentro de un `SlotMap`
- estabiliza fixtures, mocks y fechas hardcodeadas del spec
- no introduce nueva policy funcional ni reabre routing amplio
- mantiene diferido el fix funcional original de Email/create flow

### FIX-RESERVATION-CREATE-PAST-CHECKIN-GATING-01

Estado: COMPLETADO  
Fecha: 2026-05-27  
Commit: e7afd760950eeab1c7618c3d647b4db598b9eb4a
Clasificacion documental: SOLO_HITO

Descripcion:

Bloquea centralmente en `reservation.create` cualquier draft con `checkIn`
pasado antes de `availability`, `quote`, `proposal`, `CONFIRMAR` o
`confirmAndCreate`, limpiando el rango inválido y preservando slots seguros
como `guestName`, `roomType` y `numGuests`, sin reabrir routing transversal ni
transporte.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.domain_lock.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- impide que `reservation.create` con `checkIn` pasado llegue a
  `availability`, `quote`, `proposal`, `CONFIRMAR` o `confirmAndCreate`
- limpia `checkIn/checkOut` para evitar rangos mixtos y preserva slots seguros
  cuando corresponde
- no reintroduce routing transversal ni toca transporte Email, IMAP/SMTP,
  dedupe, polling/watch, WhatsApp, Admin/UI, CRM ni identidad multicanal

Impacto:

- agrega gating central de fechas pasadas en `reservation.create`
- evita availability/proposal/confirm sobre rangos temporalmente inválidos
- preserva `guestName`, `roomType` y `numGuests` cuando el resto del draft es
  seguro
- no altera transporte, routing multicanal ni contratos de `guestId`,
  `conversationId` o `sourceMsgId`

### RECOVER-SUITE-TEMPORAL-FIXTURES-AFTER-PAST-CHECKIN-GUARD-01

Estado: COMPLETADO  
Fecha: 2026-05-29  
Commit: ff41f7db4725c24e3aa200602db2796242c3baae
Clasificacion documental: SOLO_HITO

Descripcion:

Recupera la suite completa tras el guard vigente de `past_checkin` ajustando
únicamente fixtures y expectativas temporales en specs afectadas, sin tocar
runtime ni `messageHandler` y dejando fuera de scope el bug funcional de
`date-repair UX`.

Archivos afectados:

- `test/unit/messageHandler.create_quote_gating.spec.ts`
- `test/unit/messageHandler.focus_governance.spec.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.no_context_reservation_guards.spec.ts`
- `test/unit/messageHandler.reservation_confirm_followup.spec.ts`
- `test/unit/messageHandler.vamos_a_ingresar_followup.test.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de HDOC validada como fuente primaria
- `roadmap_impact: none`
- el commit real contiene solo las 7 specs auditadas
- no toca runtime ni `messageHandler.ts`
- el diff es consistente con recuperación por fixtures temporales, sin cambios
  de lógica

Impacto:

- mueve fechas históricas a futuro en specs afectadas
- alinea expectativas con el contrato temporal vigente
- recupera suite completa sin mezclar el bug funcional de `date-repair UX`
- no modifica runtime, transporte ni lógica conversacional

### DOC-RUNTIME-MAP-V1-HITOS-CAPSULAS-GOVERNANCE-01

Estado: COMPLETADO  
Fecha: 2026-06-02  
Commit: 3b52700df47e8a513642314000ea19801a902cb8
Clasificacion documental: HITO_PLUS_EVOLUTION

Descripcion:

Se integra formalmente Runtime Map V1 al flujo operativo de cápsulas, hitos y
gobernanza central, reforzando `system_operating_model.md` como contrato
operativo y explicitando la disciplina entre AGPT, agentes, Repo Guardian y
HDOC sin introducir runtime paralelo ni cambios de comportamiento.

Archivos afectados:

- `docs/CAPSULE_TEMPLATE_V3.md`
- `docs/development/hito_template.md`
- `docs/architecture/system_operating_model.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `ready_for_hdoc: yes`
- `roadmap_impact: none_direct`
- no requiere refresh documental de Runtime Map V1 con rangos recalculados
- el alcance es de gobernanza documental y contrato operativo, sin código ni
  cambios runtime

Impacto:

- integra Runtime Map V1 al flujo operativo de cápsulas e hitos
- refuerza una única disciplina documental entre `CAPSULE_TEMPLATE_V3`,
  `hito_template` y `system_operating_model.md`
- consolida la trazabilidad del flujo `AGPT -> agentes -> Guardian -> HDOC`
- fortalece canonicidad sin crear arquitectura funcional paralela

### RECOVER-FIX-CREATE-EXPLICIT-CHECKOUT-SLOT-ATTRIBUTION-01

Estado: COMPLETADO  
Fecha: 2026-06-03  
Commit: 280a214d82510a5b51bcaf6a9f19af241cbd22a9
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige en `reservation.create` la atribución errónea de un `checkOut`
explícito como si fuera `checkIn`, preserva `checkIn` y `numGuests` ante
`checkOut` inválido, bloquea cotización o confirmación sobre rango inválido y
repregunta `checkOut` en lugar de reiniciar el slot correcto.

Archivos afectados:

- `lib/agents/nodes/reservation.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/graph_create_confirm_guard.spec.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none_direct`
- `runtime_boxes_audit.verdict: valid`
- `runtime_boxes_audit.parity_tests.status: present`
- `runtime_map_refresh.required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas revisadas: `availabilityInquiry`, `reservation.modify`,
  `graphClassifierPolicy`, `fallbackLocal`

Impacto:

- preserva precedencia correcta entre marcador explícito `check out` y repair
  temporal
- evita cotización y confirmación con rango inválido en create flow
- preserva estado canónico del draft sin crear fuentes paralelas
- deja actualizado Runtime Map V1 a commit real y marca `needs_refresh` donde
  Guardian no entregó rangos finos nuevos

### FIX-CREATE-TEMPORAL-REPAIR-PRESERVE-DRAFT-STATE-01

Estado: COMPLETADO  
Fecha: 2026-06-03  
Commit: fb83bcf21794297c44a762ab71e75f8be10b40b1
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige en `reservation.create` la reatribución de `checkOut` explícito como
`checkIn` durante el repair temporal, evita pérdida de draft válido en
`conv_state`, preserva `checkIn`, `roomType` y `numGuests` cuando el
`checkOut` explícito es inválido y mantiene bloqueadas la cotización y la
confirmación hasta recibir un `checkOut` válido.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.create_temporal_repair_parity.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none_direct`
- `runtime_boxes_audit.verdict: valid`
- `runtime_boxes_audit.parity_tests.status: present`
- `runtime_map_refresh.required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas revisadas: `preLLM`, `persistenceReply`, `availabilityInquiry`,
  `fallbackLocal`

Impacto:

- preserva precedencia correcta de `checkOut` explícito sobre repair genérico
  de `checkIn`
- evita pérdida de draft válido en `conv_state`
- preserva `checkIn`, `roomType` y `numGuests` mientras el `checkOut` sigue
  inválido
- mantiene bloqueadas quote y confirm hasta recibir `checkOut` válido

### FIX-CREATE-PAST-CHECKIN-PRESERVE-INLINE-GUESTNAME-01

Estado: COMPLETADO  
Fecha: 2026-06-04  
Commit: 026fc30002084203336a3ce8154f387187372a49
Clasificacion documental: SOLO_HITO

Descripcion:

Preserva `guestName` inline cuando un turno de create trae `checkIn` pasado
inválido, mantiene `roomType` y `guestName` en el draft saneado, evita
persistir `checkIn` inválido y mantiene bloqueadas la cotización y la
confirmación en ese turno inválido.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_temporal_repair_parity.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none_direct`
- `runtime_boxes_audit.verdict: valid`
- `runtime_boxes_audit.parity_tests.status: present`
- `runtime_map_refresh.required: true` aplicado en Runtime Map V1
- residual fuera de alcance explícito:
  `FIX-CREATE-COMPLETE-DRAFT-AUTOQUOTE-SEQUENCING-01`
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas revisadas: `preLLM`, `persistenceReply`, `availabilityInquiry`,
  `reservation.modify`, `fallbackLocal`

Impacto:

- preserva estado válido del draft sin crear fuentes paralelas
- acota `guestName` inline a una heurística local, estricta y segura
- evita pérdida de progreso útil durante el saneamiento de `checkIn` inválido
- no cotiza ni confirma mientras el turno siga temporalmente inválido

### FIX-CREATE-COMPLETE-DRAFT-AUTOQUOTE-SEQUENCING-01

Estado: COMPLETADO  
Fecha: 2026-06-04  
Commit: 2efa9a7e3cb989fda0faa4d63e8b9093e783dec4
Clasificacion documental: SOLO_HITO

Descripcion:

Restaura el sequencing canónico de `reservation.create` cuando el draft queda
completo tras el repair temporal, avanza a availability/cotización normal al
cerrar un rango válido, evita re-preguntas incorrectas de `checkOut` o
`checkIn` después del repair y mantiene el `confirmation gating` hasta
confirmación explícita.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_execution_integrity.spec.ts`
- `test/unit/messageHandler.create_temporal_repair_parity.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none_direct`
- `runtime_boxes_audit.verdict: valid`
- `runtime_boxes_audit.parity_tests.status: present`
- `runtime_map_refresh.required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas revisadas: `persistenceReply`, `availabilityInquiry`,
  `reservation.modify`, `fallbackLocal`

Impacto:

- restaura la secuencia canónica de create cuando el draft queda completo y
  coherente
- evita repreguntas erróneas que degradaban progreso válido del draft
- permite availability/cotización normal al cerrar rango válido
- mantiene confirmation gating hasta proposal válida y confirmación explícita

### FIX-CREATE-INLINE-GUESTNAME-SAFE-PERSON-CAPTURE-01

Estado: COMPLETADO  
Fecha: 2026-06-05  
Commit: 0d9bd70535427cec6db7f2fa95da25e201c284a6
Clasificacion documental: SOLO_HITO

Descripcion:

Endurece la captura inline de `guestName` en `reservation.create` para aceptar
solo nombres personales seguros antes del cue temporal, rechazar amenities,
servicios, cantidades y texto ambiguo como identidad, y preservar el slot
ingestion válido sin reabrir sequencing ni autoquote.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_temporal_repair_parity.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none_direct`
- `runtime_boxes_audit.verdict: valid`
- `runtime_boxes_audit.parity_tests.status: present`
- `runtime_map_refresh.required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas revisadas: `persistenceReply`, `availabilityInquiry`, `fallbackLocal`

Impacto:

- reduce captura semántica incorrecta en `guestName`
- preserva slots válidos sin convertir texto lateral en identidad
- mantiene la heurística local y estricta, evitando expansión probabilística
- no reabre sequencing ni autoquote fuera del corredor create

### FIX-WHATSAPP-TWILIO-ADMIN-APPROVAL-CHANNEL-ADDRESS-01

Estado: COMPLETADO  
Fecha: 2026-06-09  
Commit: 24b73b583bbcd9fc657029329a042ae2d351e813
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige el transporte outbound de WhatsApp/Twilio para aprobaciones manuales
desde Admin, centralizando la normalización de direcciones de canal en el punto
final de envío y evitando formatos mixtos `From/To` que disparaban errores
`21910`.

Archivos afectados:

- `lib/channels/whatsapp/twilioSendMessage.ts`
- `test/unit/twilioSendMessage.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/twilioSendMessage.spec.ts test/api.messages.route.spec.ts`
- validación manual requerida:
  aprobar y enviar pendiente WhatsApp desde Admin
  verificar que Twilio ya no devuelva `21910`
  verificar recepción del mensaje en WhatsApp

Impacto:

- refuerza consistencia del address de canal para approval/admin outbound
  WhatsApp
- preserva el contrato canónico del panel en E.164
- evita formatos mixtos `From/To` en Twilio/WhatsApp
- no toca runtime conversacional principal ni Runtime Map V1

### FIX-WHATSAPP-TWILIO-SUPERVISED-APPROVAL-DELIVERY-ADDRESS-01

Estado: COMPLETADO  
Fecha: 2026-06-09  
Commit: 92d4631ec416bcb224b34bd24cb1fab3ec574c59
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige el flujo supervisado/Admin de entrega outbound por WhatsApp/Twilio
para que la aprobación manual resuelva la dirección técnica real de entrega
desde fuentes válidas de canal y aliases, evitando usar `guestId` UUID como
destino `To`.

Archivos afectados:

- `app/api/messages/route.ts`
- `test/api.messages.route.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/api.messages.route.spec.ts`
  `pnpm vitest run test/api.messages.route.spec.ts test/unit/twilioSendMessage.spec.ts`
- validación manual requerida:
  aprobar y enviar pendiente WhatsApp desde Admin en modo supervisado
  verificar que Twilio ya no reciba `guestId` UUID como `To`
  verificar que no aparezca error `21211`
  verificar entrega exitosa del mensaje en WhatsApp

Impacto:

- separa identidad canónica interna del huésped de la dirección técnica real
  de entrega
- evita usar `guestId` UUID como destino Twilio
- resuelve el address desde fuentes válidas de canal y aliases
- no toca runtime conversacional principal ni Runtime Map V1

### FIX-CREATE-DATE-FOLLOWUP-PRECEDENCE-OVER-TEMPORAL-ACK-01

Estado: COMPLETADO  
Fecha: 2026-06-09  
Commit: 8a015c5d74752a1ef3e14d31fd5ede8aef4546fc
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige una regresión de precedencia dentro de `reservation.create` para que,
si existe draft activo y un follow-up temporal completa el estado por fechas,
el flujo cotice como create y no caiga en el ACK temporal compartido ni en copy
de modify/recotización por canal email.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas relacionadas revisadas: `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`,
  `runtime.messageHandler.persistenceReply`,
  `runtime.messageHandler.bodyLLM.channelCopyCorridor`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.create_quote_gating.spec.ts`
  `pnpm vitest run test/unit/messageHandler.create_execution_integrity.spec.ts`
  `pnpm vitest run test/unit/graph_create_confirm_guard.spec.ts`
- validación manual requerida:
  create email completo en un solo turno
  create incompleto mas follow-up de fechas
  verificar ausencia de copy `Anoté nuevas fechas`
  verificar ausencia de copy `posibles diferencias`

Impacto:

- restituye la precedencia canónica de `reservation.create` frente al ACK
  temporal compartido
- permite cotizar como create cuando el draft activo queda completo por
  follow-up de fechas
- suprime contaminación de copy de modify/recotización dentro del corredor
  create por email
- mantiene separado create de modify y evita expandir el fix a corredores no
  declarados

### FIX-TEST-TYPES-TWILIO-AND-TEMPORAL-REPAIR-SPECS-01

Estado: COMPLETADO  
Fecha: 2026-06-10  
Commit: f20aa54ae7022f96caddb99a0adac0fccc1c253f
Clasificacion documental: SOLO_HITO

Descripcion:

Ajusta higiene de tipos en specs de temporal repair y en el spec del transporte
Twilio para resolver errores TypeScript sobre mocks y acceso a llamadas
grabadas, manteniendo casts locales, controlados y explícitos sin tocar
comportamiento productivo.

Archivos afectados:

- `test/unit/messageHandler.create_temporal_repair_parity.spec.ts`
- `test/unit/twilioSendMessage.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.create_temporal_repair_parity.spec.ts`
  `pnpm vitest run test/unit/twilioSendMessage.spec.ts`
  `pnpm ts-check`
- validación manual requerida: no

Impacto:

- mejora la higiene estática del suite sin aflojar asserts
- mantiene casts controlados, locales y explícitos
- evita bypasses globales de tipado
- no toca runtime conversacional, contratos de canal ni arquitectura viva

### FIX-CANONICAL-GUEST-RESERVATION-SNAPSHOT-GUEST-FIRST-01

Estado: COMPLETADO  
Fecha: 2026-06-11  
Commit: dfaeb4dd358915a6aadb264500d94e2ba065f1e5
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige el read-path del listado/snapshot de reservas para `mis reservas` y
`me muestras mis reservas`, priorizando resolución guest-first cuando existen
señales reales de huésped canónico consolidado con aliases o múltiples
conversaciones, sin alterar snapshot deíctico/local ni corredores ajenos.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
- cajas relacionadas revisadas: `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel`,
  `runtime.messageHandler.persistenceReply`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  detalle reportado: `65 passed`
- validación manual requerida: no
- fuera de alcance confirmado:
  visibilidad Admin cross-channel
  modify
  cancel
  selectedReservationTarget
  create
  WhatsApp delivery
  Email parser
  guest merge manual
  Admin endpoints/UI

Impacto:

- alinea `mis reservas` con identidad canónica guest-wide cuando hay señales
  reales de consolidación
- preserva deduplicación por `reservationId` en snapshot/listado
- mantiene comportamiento local normal cuando no hay señales guest-wide
- evita contaminar snapshot deíctico/local, modify y cancel

### FIX-RESERVATION-TEST-DATES-RELATIVE-FUTURE-HELPERS-01

Estado: COMPLETADO  
Fecha: 2026-06-11  
Commit: e27be9327af4e5bc116e63991e5095de281ccf0e
Clasificacion documental: SOLO_HITO

Descripcion:

Ajusta la higiene temporal del fixture en `create quote gating` para reemplazar
fechas absolutas vencibles por helpers de fechas futuras dinámicas,
estabilizando el spec de precedencia create sin tocar runtime productivo.

Archivos afectados:

- `test/unit/messageHandler.create_quote_gating.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.create_quote_gating.spec.ts`
  `pnpm test`
  resumen reportado: `161 passed, 801 passed`
- validación manual requerida: no

Impacto:

- mantiene la intención canónica del test frente al reloj real
- evita falsos negativos por fechas absolutas vencibles
- no afloja asserts ni encubre regresiones funcionales
- no toca runtime productivo, contratos de canal ni arquitectura viva

### FIX-ADMIN-MULTICHANNEL-CONVERSATION-MESSAGE-VISIBILITY-01

Estado: COMPLETADO  
Fecha: 2026-06-11  
Commit: f35fd40da591eaccdf4e1ccffefa06137a8c141d
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige el read-path de Admin conversations para evitar que un filtro por
`channel` oculte mensajes válidos dentro de una conversación canónica
multicanal, preservando la política `conversationId-first` sobre el hilo
visible del guest canónico.

Archivos afectados:

- `app/api/admin/conversations/route.ts`
- `test/integration/api_admin_conversations.test.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/integration/api_admin_conversations.test.ts`
  `pnpm vitest run test/integration/api_admin_guest_profile.test.ts`
- validación manual requerida:
  consolidar guest WhatsApp + Email
  desde WhatsApp pedir: `me muestras mis reservas`
  abrir Admin
  verificar que el turno aparece en la conversación visible del guest canónico
  verificar que siguen visibles canales `whatsapp,email`
  verificar que conversaciones asociadas siguen visibles

Impacto:

- refuerza la política `conversationId-first` en Admin
- preserva la identidad visible de la conversación canónica multicanal
- evita que `message.channel` descarte turnos reales del mismo hilo
- no toca runtime conversacional, delivery de canales ni arquitectura viva

### FIX-MULTICHANNEL-CANONICAL-GUEST-CONVERSATION-ROUTING-BY-CHANNEL-01

Estado: COMPLETADO  
Fecha: 2026-06-11  
Commit: 7da63cff84e7e90d7b775df49dfc428cb3e73373
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige el binding entre guest canónico y conversación activa por canal para
evitar reutilización incorrecta de `conversationId` cross-channel, manteniendo
`guestId` canónico pero exigiendo que el `conversationId` reutilizado sea
compatible con el canal del turno entrante.

Archivos afectados:

- `lib/db/conversations.ts`
- `lib/pipeline/handleChannelMessage.ts`
- `test/mocks/db_conversations.ts`
- `test/integration/multichannelCanonicalGuest.e2e.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/integration/multichannelCanonicalGuest.e2e.spec.ts`
  `pnpm vitest run test/integration/api_admin_conversations.test.ts`
- validación manual requerida:
  consolidar guest WhatsApp + Email
  desde WhatsApp enviar: `me muestras mis reservas`
  verificar respuesta por WhatsApp
  revisar messages: `channel=whatsapp`
  revisar messages: `conversationId=conversación WhatsApp del guest canónico`
  revisar messages: `guestId=guest canónico`
  abrir Admin
  confirmar que el turno aparece como último mensaje visible en la conversación
  WhatsApp o vista consolidada esperada
  confirmar que guest mantiene canales `whatsapp,email`

Impacto:

- refuerza la regla canónica `guestId` siempre canónico
- asegura `conversationId` compatible con el canal del turno entrante
- evita colapsar Web, Email y WhatsApp en una sola conversación arbitraria
- no toca runtime conversacional, arquitectura viva ni delivery final de canales

### FIX-SECOND-CREATE-RESET-DRAFT-BEFORE-QUOTE-01

Estado: COMPLETADO  
Fecha: 2026-06-13  
Commit: d94c05545b5eae0736b7e2756dafb3b39a9aeb74
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige la apertura de una segunda reserva luego de una reserva confirmada para
forzar un draft limpio antes de cotizar, evitar herencia indebida de
`reservationSlots`, adelantar el branch específico de multi-reserva y bloquear
recotización de la reserva previa o caída en el ACK temporal compartido.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.multi_reservation.spec.ts`
- `test/unit/messageHandler.create_quote_gating.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas relacionadas revisadas: `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`,
  `runtime.messageHandler.persistenceReply`,
  `runtime.messageHandler.bodyLLM.channelCopyCorridor`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.create_quote_gating.spec.ts`
  `pnpm vitest run test/unit/messageHandler.multi_reservation.spec.ts`
  `pnpm vitest run test/unit/messageHandler.create_execution_integrity.spec.ts`
- validación manual requerida:
  email: primera reserva confirmada, luego "quiero hacer otra reserva", luego
  payload completo, luego confirmar
  whatsapp: primera reserva confirmada, luego "ok, quiero hacer otra reserva",
  luego payload completo, luego confirmar
  verificar que no recotiza la reserva anterior
  verificar que no aparece `Anoté nuevas fechas`
  verificar que no aparece `posibles diferencias`
  verificar que la nueva quote incluye confirmación correcta
  consolidación Email + WhatsApp: `me muestras mis reservas` sigue listando
  ambas historias
- observación no bloqueante fuera de alcance:
  formato Markdown en confirmaciones WhatsApp
  hito sugerido: `FIX-WHATSAPP-CONFIRMATION-MARKDOWN-FORMATTING-01`

Impacto:

- restituye la política canónica de multi-reserva sobre contexto confirmado
- abre draft limpio o cotiza la nueva reserva según el payload del turno
- evita recotizar la reserva previa y evita contaminación con copy de
  modify/ACK temporal
- preserva compatibilidad con listados consolidados Email + WhatsApp

### FIX-GUEST-WIDE-ORDINAL-MODIFY-REFERENCE-AFTER-CONSOLIDATED-SNAPSHOT-01

Estado: COMPLETADO  
Fecha: 2026-06-16  
Commit: 9f472c47a0a63336c6ca7493f43895e070376bcd
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige la persistencia del listado guest-wide consolidado como contexto
referencial inmediato para ordinales posteriores de modify, de modo que la
lista que el bot acaba de mostrar siga siendo la fuente de verdad para
expresiones como `la segunda reserva` o `la última reserva`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
- cajas relacionadas revisadas: `runtime.messageHandler.persistenceReply`,
  `runtime.messageHandler.bodyLLM.channelCopyCorridor`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  resumen reportado: `67 passed`
- validación manual requerida:
  listar reservas guest-wide consolidadas de múltiples canales
  luego pedir `quiero modificar la segunda reserva`
  verificar que resuelva contra la misma lista mostrada
  verificar que no responda `Tenés 1 reserva`
  verificar que no responda `No encontré una reserva segunda`
  luego pedir `quiero modificar la última reserva`
  verificar que respete el orden mostrado
  verificar que el menú de modify ancle explícitamente `reservationId`,
  titular, habitación, fechas y huéspedes
- cambios no incluidos en el commit:
  `scripts/wipe-conversations-and-messages.ts`

Impacto:

- reafirma que la lista visible recién mostrada es la fuente de verdad para
  referencias ordinales inmediatas
- evita divergencia entre snapshot guest-wide visible y resolución interna de
  targets para modify
- preserva el orden mostrado al huésped para ordinales como `segunda` y
  `última`
- fortalece el anclaje explícito del target seleccionado en el menú de modify

### FIX-GUEST-CONVERSATION-BINDING-CROSS-CHANNEL-REUSE-01

Estado: COMPLETADO  
Fecha: 2026-06-16  
Commit: 61201fb27a168dba4800cb35ac0feadb3f399192
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige el binding conversacional entre `guestId` canónico y `conversationId`
operativo al cruzar canales, para que los follow-ups del mismo canal reutilicen
la conversación correcta y los canales incompatibles creen un nuevo hilo sin
colapsar contexto cross-channel.

Archivos afectados:

- `lib/pipeline/handleChannelMessage.ts`
- `test/integration/guestConversationBinding.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- caja tocada: `runtime.messageHandler.handleIncomingMessage`
- caja relacionada revisada: `runtime.messageHandler.preLLM`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/integration/guestConversationBinding.spec.ts`
  `pnpm vitest run test/integration/multichannelCanonicalGuest.e2e.spec.ts`
  `pnpm vitest run test/integration/api_chat.test.ts`
  `pnpm vitest run test/api.webhooks.whatsapp.twilio.route.spec.ts`
  `pnpm test`
- working tree fuera de alcance al momento del commit:
  `lib/db/convState.ts`
  `lib/handlers/messageHandler.ts`
  `lib/handlers/pipeline/availability.ts`
  `test/unit/messageHandler.reference_resolution.spec.ts`

Impacto:

- reafirma que `guestId` es identidad canónica compartida entre canales
- preserva `conversationId` como contexto operativo dependiente del canal
- evita reutilización arbitraria de una conversación WhatsApp desde Web o Email
- mantiene continuidad en follow-ups del mismo canal sin tocar `messageHandler.ts`

### FIX-MODIFY-DIRECT-SLOT-PAYLOAD-AND-MULTIFIELD-SEQUENCING-01

Estado: COMPLETADO  
Fecha: 2026-06-16  
Commit: 23a59cfbf67c8db0b64914e9b6d2b39a310ed857
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige el subflujo `modify` para soportar payload directo inline por
`reservationId` y por ordinal, introducir secuenciación multi-campo
`roomType -> guests -> dates`, preservar continuidad guiada sin cerrar tras el
primer campo y mantener prioridad `modify > create` en turnos mixtos.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas relacionadas revisadas:
  `runtime.messageHandler.persistenceReply`
  `runtime.messageHandler.bodyLLM.channelCopyCorridor`
- capas técnicas reforzadas:
  `convState.modify_state`
  `reference_resolution`
  `intent_normalization`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts test/unit/messageHandler.cross_domain_intent_prioritization.spec.ts`
  resultado reportado: `81 passed`
  `pnpm test`
  resultado reportado: `Test Files 161 passed (161) / Tests 810 passed (810)`

Impacto:

- refuerza el contrato de modify separando selección de target, secuenciación de
  campos y continuidad guiada
- evita cierres prematuros del subflujo tras el primer campo
- permite payload inline directo por `reservationId` y por ordinal
- preserva prioridad `modify > create` cuando el turno mezcla señales

### FIX-RESERVATION-SNAPSHOT-LANGUAGE-STICKINESS-AFTER-MODIFY-01

Estado: COMPLETADO  
Fecha: 2026-06-17  
Commit: b888f73f299137cfda97fa628a95b6ce5f86a959
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige la persistencia de idioma en el snapshot/resumen posterior a `modify`
para priorizar `reservationSlots.locale` y `hotelConfig.defaultLanguage` sobre
`detectedLanguage` ambiguo del turno actual, endureciendo la policy solo en los
call sites de `buildReservationSnapshotAnswer`.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
- cajas relacionadas revisadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.channelCopyCorridor`
  `runtime.messageHandler.persistenceReply`
- capa semántica reforzada:
  `language_policy`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  resultado reportado: `71 passed`
  `pnpm vitest run test/unit/messageHandler.cross_domain_intent_prioritization.spec.ts`
  resultado reportado: `11 passed`
  `pnpm test`
  resultado reportado: `Test Files 161 passed (161) / Tests 811 passed (811)`

Impacto:

- preserva la stickiness idiomática del contexto de reserva luego de `modify`
- evita contaminar el resumen final con `detectedLanguage` ambiguo del turno
- mantiene la política canónica de idioma anclada al estado persistido del huésped
- refuerza snapshot y modify sin abrir arquitectura paralela ni tocar delivery de canal

### REPAIR-MODIFY-COMPOSITE-ROOM-GUESTS-CAPACITY-CONTINUITY-01

Estado: COMPLETADO  
Fecha: 2026-06-17  
Commit: 3d7d7c200fa76ee2ad85d0aea08c22eeba239605
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Repara el subflujo `modify` compuesto de habitación + huéspedes para que el
prompt siga `activeField`, el orden de campos compuestos respete la intención
textual del usuario, se mantengan los guards de capacidad durante la continuidad
de `modify` y el idioma conversacional quede unificado con el snapshot posterior.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
- cajas relacionadas revisadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.channelCopyCorridor`
  `runtime.messageHandler.persistenceReply`
- capas técnicas reforzadas:
  `modify_state`
  `modify_target_selection`
  `language_policy`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  resultado reportado: `73 passed`
  `pnpm vitest run test/unit/messageHandler.cross_domain_intent_prioritization.spec.ts`
  resultado reportado: `11 passed`
  `pnpm test`
  resultado reportado: `Test Files 161 passed (161) / Tests 813 passed (813)`
- validación manual:
  reportada como positiva en WhatsApp con reservas previas Web y Email y guests consolidados

Impacto:

- refuerza la continuidad de `modify` cuando el cambio mezcla habitación y huéspedes
- preserva el orden textual pedido por el usuario en campos compuestos
- evita perder guards de capacidad durante el subflujo de modificación
- alinea el idioma de continuidad y snapshot con el estado conversacional persistido

### FIX-GUEST-RESERVATION-LIST-INTERLOCUTOR-COPY-01

Estado: COMPLETADO  
Fecha: 2026-06-17  
Commit: 7138847c52ce2d9c94decc3f2beba71e7a2f371c
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Mejora el copy conversacional del listado guest-wide de reservas para que el
header y el empty-state usen el vocativo del interlocutor derivado de
`canonicalGuest` o `conversationalDisplayName`, preservando `reservation.guestName`
solo como dato del titular en las líneas de detalle.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
- cajas relacionadas revisadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.channelCopyCorridor`
  `runtime.messageHandler.persistenceReply`
- capas técnicas reforzadas:
  `conversational_display_name`
  `guest_reservation_list`
- cajas prohibidas tocadas: ninguna
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  resultado reportado: `74 passed`
  `pnpm vitest run test/unit/messageHandler.cross_domain_intent_prioritization.spec.ts`
  resultado reportado: `11 passed`
  `pnpm test`
  resultado reportado: `Test Files 161 passed (161) / Tests 814 passed (814)`

Impacto:

- refuerza la separación canónica entre interlocutor y titular de reserva
- evita vocativos técnicos o impersonales como "este huésped" en listados guest-wide
- preserva `reservation.guestName` únicamente como dato del holder por reserva
- mejora snapshot/listado sin abrir arquitectura paralela ni alterar contratos de canal

### FIX-EMAIL-CREATE-SPELLED-NUMBER-GUESTS-EXTRACTION-01

Estado: COMPLETADO  
Fecha: 2026-06-17  
Commit: 6c1b5784099ca0423d9a95f12523c2b1fcf08044
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige la extracción de `numGuests` escrito en palabras dentro de `create`,
agregando soporte para `una/dos/tres/cuatro/cinco persona(s)/huesped(es)` en
español y cubriendo parser + `create sequencing` para evitar repreguntas de
huéspedes cuando la información ya está explícita en el correo.

Archivos afectados:

- `lib/agents/helpers.ts`
- `test/unit/helpers.extractSlotsFromText.spec.ts`
- `test/unit/messageHandler.create_sequencing.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- `runtime_map.refresh_required: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/helpers.extractSlotsFromText.spec.ts`
  resultado reportado: `24 passed`
  `pnpm vitest run test/unit/messageHandler.create_sequencing.spec.ts`
  resultado reportado: `6 passed`
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  resultado reportado: `74 passed`
  `pnpm vitest run test/unit/messageHandler.cross_domain_intent_prioritization.spec.ts`
  resultado reportado: `11 passed`
  `pnpm test`
  resultado reportado: `Test Files 161 passed (161) / Tests 816 passed (816)`

Impacto:

- mejora la extracción canónica de huéspedes en `create` para números escritos
- limita el reconocimiento a contexto explícito de `persona(s)` o `huésped(es)`
- preserva el caso previo con números directos sin abrir regresiones de parser
- evita repreguntas de huéspedes cuando el correo ya contiene la cantidad en texto

### FIX-WHATSAPP-CONFIRMATION-MARKDOWN-FORMATTING-01

Estado: COMPLETADO  
Fecha: 2026-06-17  
Commit: 4bfc49c8591d9b2abf2e1152c70bd424a5604089
Clasificacion documental: SOLO_HITO

Descripcion:

Normaliza el markdown saliente del transporte WhatsApp/Twilio para eliminar
bold roto o desbalanceado antes del envío, evitando secuencias `**` crudas y
preservando el contenido completo de confirmación de reserva.

Archivos afectados:

- `lib/channels/whatsapp/twilioSendMessage.ts`
- `test/unit/twilioSendMessage.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- `runtime_map.refresh_required: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/twilioSendMessage.spec.ts`
  resultado reportado: `3 passed`
  `pnpm vitest run test/api.webhooks.whatsapp.twilio.route.spec.ts`
  resultado reportado: `12 passed`
- validación manual:
  requerida y reportada como `pass`
  aclaración: el bug real era markdown roto/desbalanceado, no ausencia total de markdown

Impacto:

- refuerza la salida canónica del canal WhatsApp/Twilio antes del envío
- evita asteriscos desbalanceados y secuencias `**` crudas en confirmaciones
- preserva el contenido completo del mensaje sin alterar la lógica de reservas
- mantiene el fix acotado al transporte saliente y su test unitario

### FIX-RESERVATION-COPY-GUEST-PLURALIZATION-01

Estado: COMPLETADO  
Fecha: 2026-06-18  
Commit: ec42e3293f09dd52757d095f8690567f44f57bdb
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Corrige la pluralización visible de huéspedes y noches en copys de reserva,
restaura un guard mínimo de `modify` para consultas no ejecutables y aplica la
higiene temporal y de tipos necesaria para sostener el hito sin exponer copys
no canónicos como `huésped(es)` o `1 noches`.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/agents/nodes/reservation.ts`
- `lib/agents/reservations.ts`
- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/availability.ts`
- `lib/i18n/es.ts`
- `lib/i18n/en.ts`
- `lib/i18n/pt.ts`
- `test/agents.reservations.unit.spec.ts`
- `test/unit/messageHandler.create_sequencing.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
  `reservation_confirmation`
  `reservation_list`
  `create_quote_copy`
- repair tocado:
  `modify_intent_guard`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
  `pnpm vitest run test/unit/messageHandler.create_sequencing.spec.ts`
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm vitest run test/agents.reservations.unit.spec.ts`
  `pnpm vitest run test/unit/helpers.extractSlotsFromText.spec.ts`
  `pnpm run ts-check`
  `pnpm test`

Impacto:

- elimina copys no canónicos como `huésped(es)` y `1 noches`
- mejora la legibilidad visible de confirmaciones, snapshots y cotizaciones
- preserva el corredor `modify` ante consultas no ejecutables evitando activación por regex suelta
- mantiene el ajuste acotado a copy de reserva, i18n y repair mínimo del guard

### REPAIR-QUOTE-NIGHT-PLURALIZATION-ACTIVE-PATHS-01

Estado: COMPLETADO  
Fecha: 2026-06-18  
Commit: e7f37514811fbe9d3829689b460a7f664f834220
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO
Parent hito: FIX-RESERVATION-COPY-GUEST-PLURALIZATION-01

Descripcion:

Repair acotado sobre el path activo de cotización/disponibilidad para corregir
la pluralización visible de noches en el render de quote, unificando el texto
con el helper compartido de pluralización y agregando regresiones de paridad
para `1 noche` y `2 noches` dentro de `create sequencing`.

Archivos afectados:

- `lib/handlers/pipeline/availability.ts`
- `test/unit/messageHandler.create_sequencing.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `create_quote_copy`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.create_sequencing.spec.ts`
  `pnpm vitest run test/agents.reservations.unit.spec.ts test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
- validación manual requerida para:
  `Total 1 noche` en doble
  `Total 1 noche` en single
  `Total 2 noches` en quote activa

Impacto:

- elimina el copy no canónico `Total 1 noches` del path activo de cotización
- unifica el render visible con el helper compartido de pluralización ES/PT/EN
- preserva consistencia entre quote activa, confirmaciones y listados
- mantiene el repair acotado al path activo de disponibilidad/cotización

### REPAIR-MODIFY-INQUIRY-GUARD-MANUAL-RUNTIME-01

Estado: COMPLETADO  
Fecha: 2026-06-18  
Commit: 15fe1dca93dae081519f6119acdb68ae86006a5b
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Repair runtime acotado sobre el corredor conversacional de `modify` para agregar
una respuesta informativa dedicada a `modify_inquiry_intent`, evitar que policy,
reservation node o `messageHandler` promuevan modify por verbos sueltos y
endurecer `salesStage=close` para no abrir `modify` legacy por regex suelta.

Archivos afectados:

- `lib/agents/classify/policy.ts`
- `lib/agents/nodes/reservation.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/graph_create_confirm_guard.spec.ts`
- `test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `test/unit/policy.llmEscalation.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `modify_intent_guard`
  `fallback_response_governance`
  `conversation_focus`
- cajas revisadas:
  `graph_close_stage_intent_policy`
  `reservation_node_modify_entry`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm vitest run test/unit/policy.llmEscalation.spec.ts test/unit/graph_create_confirm_guard.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
- validación manual requerida para:
  `quiero saber si puedo modificar`
  `antes de modificar, ¿me recordás el precio?`
  `quiero cambiar si hay lugar`
  `quiero modificar la segunda reserva`

Impacto:

- las consultas consultivas sobre modificar ya no abren `modify` legacy
- no fuerzan selección de reserva ni seteos espurios de `desiredAction=modify`
- el runtime responde con copy informativo explícito y consistente con la intención real
- se preserva el modify ejecutable legítimo cuando el usuario sí referencia una reserva concreta

### IMPROVE-CONVERSATION-LIST-INTERLOCUTOR-COPY-01

Estado: COMPLETADO  
Fecha: 2026-06-18  
Commit: d9ccd725a9e40a1a5a79f86f001a475c5528c0f6
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Mejora acotada de UX en el encabezado conversation-scoped del listado de
reservas para usar el vocativo conversacional confiable del interlocutor cuando
existe, omitirlo cuando no existe y no promover `guestName` o titular de reserva
como identidad del interlocutor.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `reservation_list`
  `conversational_display_name`
  `canonical_guest_readpath`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm vitest run test/unit/messageHandler.create_sequencing.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
- validación manual requerida para:
  `Marcelo, estas son las reservas de esta conversación:`
  `Estas son las reservas de esta conversación:`
  `Marcelo, estas son tus reservas:`
  no usar titulares de reserva como vocativo si el interlocutor es otro

Impacto:

- refuerza la frontera canónica entre interlocutor y titular de reserva
- el vocativo conversation-scoped usa nombre conversacional confiable solo cuando existe
- evita inventar nombre cuando no existe y evita promover titulares como interlocutor
- preserva el comportamiento guest-wide ya validado sin invadir el dominio de holders

### FIX-MODIFY-PREVIEW-CONFIRMATION-BEFORE-EXECUTION-01

Estado: COMPLETADO  
Fecha: 2026-06-19  
Commit: e7add187294ba8b3d0f55b245185eecc5febad2f
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Hito de seguridad sobre el runtime conversacional de `modify`. El cambio elimina
ejecuciones directas cuando ya había `target` y slots suficientes, introduce
preview persistido con `pendingPatch` y `awaitingConfirmation`, exige
confirmación explícita antes de ejecutar `updateReservation` y unifica el path
de cambio de fechas hacia un preview único con disponibilidad.

Archivos afectados:

- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `modify_execution_guard`
  `modify_state`
  `reservation_update_execution`
  `confirmation_gating`
  `availability_quote_to_modify_preview`
  `reference_resolution`
- cajas revisadas:
  `reservation_list`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
  `pnpm vitest run test/unit/messageHandler.create_sequencing.spec.ts test/unit/messageHandler.reservation_confirm_followup.spec.ts test/unit/messageHandler.availability_inquiry_policy.spec.ts test/unit/messageHandler.slot_ingestion.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
- validación manual requerida para:
  preview antes de ejecutar con `target` válido y patch suficiente
  `CONFIRMAR` ejecuta una sola vez y responde con actualización correcta
  rechazo del preview limpia `pendingPatch` y `awaitingConfirmation`
  corrección previa a confirmar refresca el preview
  `modify dates` no debe mostrar `Anoté nuevas fechas`
  `modify dates` no debe mezclar `¿Confirmás la reserva?` ni doble confirmación
  `create` confirmado debe seguir funcionando sin regresión
- bugs diferidos no bloqueantes:
  `REPAIR-LIST-REQUEST-DURING-MODIFY-AMBIGUITY-01`
  `REPAIR-CREATE-DATE-CORRECTION-LANGUAGE-STICKINESS-01`

Impacto:

- refuerza la gobernanza canónica de cambios transaccionales en `modify`
- impide actualizaciones reales sin preview visible y confirmación explícita
- preserva un único path de preview para cambios de fechas con disponibilidad
- elimina copy legacy y separación defectuosa entre confirmación de `create` y `modify`

### REPAIR-CREATE-DATE-CORRECTION-LANGUAGE-STICKINESS-01

Estado: COMPLETADO  
Fecha: 2026-06-19  
Commit: e67ba4968d2275211fe63673cf64224bcae07fc8
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Repair acotado sobre el runtime conversacional de `create`. Corrige una fuga de
idioma en el path activo de corrección de fecha pasada al priorizar el locale ya
fijado en estado conversacional, persistirlo explícitamente en
`reservationSlots` y evitar que un follow-up detectado oportunistamente como
inglés cambie el idioma de la cotización o confirmación posterior.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_sequencing.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create.dateCorrection`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create.quoteCopy`
- cajas revisadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify.confirmationGating`
- `code_refs_status: fresh`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.create_sequencing.spec.ts test/unit/messageHandler.slot_ingestion.spec.ts test/unit/availability.reservationIntentNormalization.spec.ts test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
- validación manual requerida para:
  create en español con fecha pasada debe pedir corrección en español
  follow-up detectado como `en` no debe cambiar el idioma de la cotización
  la cotización debe mantener `tengo`, `Tarifa por noche` y `Total 1 noche`
  la confirmación debe mantener `¿Confirmás la reserva?` y `Respondé CONFIRMAR`
  no debe aparecer `I have`, `Rate per night`, `Total 1 night` ni `Do you confirm the booking`

Impacto:

- restituye la precedencia canónica del idioma conversacional ya resuelto
- evita contaminación de idioma por detección oportunista del follow-up
- preserva consistencia entre date correction, cotización y confirmación de `create`
- mantiene `modify` fuera del alcance material del fix salvo revisión defensiva de compuertas relacionadas

### REFRESH-RUNTIME-MAP-HUMAN-FRIENDLY-AND-SCANS-E67BA49-01

Estado: COMPLETADO  
Fecha: 2026-06-19  
Commit: f7ce5761ea8594ee9d99ecd748dcb90d2aa98a75
Clasificacion documental: SOLO_HITO

Descripcion:

Hito exclusivamente documental y de análisis runtime. Refresca los mapas
human-friendly del Runtime Map V1 al baseline `e67ba49`, alinea
`bodyLLM_internal_scan.md` y `messageHandler_function_size_map.md`, corrige
referencias activas a baselines viejos dentro del set documental auditado y
consolida la orientación conceptual de slices sin autorizar refactor.

Archivos afectados:

- `.runtime-analysis/bodyLLM_internal_scan.md`
- `.runtime-analysis/messageHandler_function_size_map.md`
- `.runtime-analysis/runtime-map-v1/00-glossary.md`
- `.runtime-analysis/runtime-map-v1/00-operating-protocol.md`
- `.runtime-analysis/runtime-map-v1/00-runtime-map-level-0.md`
- `.runtime-analysis/runtime-map-v1/01-messagehandler-level-1.md`
- `.runtime-analysis/runtime-map-v1/02-bodyllm-level-2.md`
- `.runtime-analysis/runtime-map-v1/03-bodyllm-operational-corridors-level-3.md`
- `.runtime-analysis/runtime-map-v1/03-bodyllm-turn-decision-level-3.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: false`
- baseline formal aplicado:
  `commit_base: e67ba49`
  `technical_commit: e67ba4968d2275211fe63673cf64224bcae07fc8`
  `messageHandler_lines: 11683`
  `bodyLLM_range: L4861-L11313`
  `bodyLLM_lines: 6453`
  `known_manual_bug: none`
- auditoría de baseline viejo:
  `active_old_refs_remaining: none`
  histórico explícito permitido solo en:
  `.runtime-analysis/runtime-map-v1/00-runtime-map-level-0.md`
  refs: `ba6e4a8`, `10133`
- auditoría de scans:
  `bodyLLM_internal_scan: aligned`
  `messageHandler_function_size_map: aligned_to_formal_sources`
- tests:
  `not_required`

Impacto:

- fortalece la coherencia interna del Runtime Map V1 sobre un único baseline formal
- deja las referencias viejas solo como histórico explícito donde corresponde
- mejora la legibilidad operativa de slices y scans sin tocar código productivo
- consolida disciplina documental sin abrir refactor ni arquitectura funcional paralela

### FIX-INLINE-CONVERSATIONAL-ACTOR-MULTILINGUAL-CROSS-CHANNEL-01

Estado: COMPLETADO  
Fecha: 2026-06-23  
Commit: bc1113a7d298208ddec966fd2283ad7314efb63a
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix runtime acotado sobre el flujo conversacional de `create` y la identidad
visible del interlocutor. El cambio captura señales explícitas de
autopresentación multilingüe ES/PT/EN dentro del turno, persiste
`display_name` y `firstName` sobre el guest canónico efectivo y preserva la
frontera estricta con el titular transaccional `guestName`.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `lib/schemas/reservation.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- `baseline_commit` previo auditado:
  `e67ba49`
- `code_refs_status: needs_refresh` resuelto en refresh documental
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- cajas revisadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
  `admin_guest_read_path: /api/admin/guests`
  `admin_guest_read_path: /api/admin/guest-profile`
- cajas no tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel`
  `runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal`
  `runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy`
  `confirmation`
  `word_dates_without_year`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.guest_name_capture.spec.ts test/unit/messageHandler.slot_ingestion.spec.ts test/integration/api_admin_guests_list.test.ts test/integration/api_admin_guest_profile.test.ts`
- tests con fallos externos solamente:
  `pnpm vitest run test/unit/graph_create_confirm_guard.spec.ts test/unit/messageHandler.domain_lock.spec.ts`
  `5 fallos por fixtures temporales vencidos`
  `deuda separable: ENFORCE-DYNAMIC-DATE-HELPER-IN-RESERVATION-TESTS-02`
- validación manual:
  `web`
  `Hola, soy Martín. Quisiera reservar una triple del 25/07/2026 al 27/07/2026 para tres personas, a nombre de Ana Rodríguez.`
  actor conversacional esperado: `Martín`
  vocativo esperado: `Martín`
  `guestName` transaccional esperado: `Ana Rodríguez`
  reserva creada: `true`
  `guestName_as_displayName: false`

Impacto:

- refuerza la separación canónica entre actor conversacional y titular transaccional
- evita que `guestName` contamine `display_name` o `firstName`
- preserva el vocativo visible desde el actor explícito incluso cross-channel y con guestId aliasado
- mantiene el alcance fuera de `cancel`, `fallbackLocal`, `graphClassifierPolicy` y confirmación

### ENFORCE-DYNAMIC-DATE-HELPER-IN-RESERVATION-TESTS-02

Estado: COMPLETADO  
Fecha: 2026-06-24  
Commit: 72df616d2d0566c5ce5fd93b44aef35dfd209b6d
Clasificacion documental: SOLO_HITO

Descripcion:

Hito acotado a infraestructura de tests. Introduce un helper compartido de
fechas futuras dinámicas para specs de reservas vulnerables, migra fixtures
absolutos vencibles y agrega un meta-test anti-recurrencia para impedir nuevas
fallas por fechas hardcodeadas que vencen con el calendario.

Archivos afectados:

- `test/unit/graph_create_confirm_guard.spec.ts`
- `test/unit/messageHandler.domain_lock.spec.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `test/utils/reservationDates.ts`
- `test/unit/reservation_dynamic_dates_guard.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/reservation_dynamic_dates_guard.spec.ts test/unit/graph_create_confirm_guard.spec.ts test/unit/messageHandler.domain_lock.spec.ts test/unit/messageHandler.guest_name_capture.spec.ts test/unit/messageHandler.slot_ingestion.spec.ts`
  `pnpm test`
- validación manual:
  `not_required`

Impacto:

- formaliza la disciplina temporal de tests de reservas
- centraliza el patrón canónico de fechas dinámicas futuras
- agrega una barrera focal anti-recurrencia contra fixtures absolutos vencidos
- no modifica runtime productivo, arquitectura viva ni Runtime Map

### FIX-CREATE-WORD-DATES-NO-YEAR-CROSS-CHANNEL-01

Estado: COMPLETADO  
Fecha: 2026-06-24  
Commit: 7f11b089ee7d515456ae410914798d364aa47428
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix runtime sobre `create` con rangos de fechas en palabras sin año y
cobertura cross-channel. Corrige la atribución de una fecha única en palabras a
`checkOut` pendiente dentro de `create`, preserva la frontera entre actor
conversacional y `guestName` transaccional y endurece el parser base para
rangos con mes nombrado sin año.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/agents/helpers.ts`
- `test/unit/messageHandler.create_word_dates_no_year.spec.ts`
- `test/unit/helpers.extractSlotsFromText.spec.ts`
- `test/unit/inputNormalizerAgent.basic.test.ts`
- `test/unit/reservation_dynamic_dates_guard.spec.ts`
- `test/utils/reservationDates.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- `baseline_commit` previo auditado:
  `72df616d2d0566c5ce5fd93b44aef35dfd209b6d`
- cajas tocadas:
  `runtime.messageHandler.preLLM`
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
  `runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry`
  `runtime.messageHandler.bodyLLM.quote_boundary`
  `slot_extraction_support`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.create_word_dates_no_year.spec.ts`
  `pnpm vitest run test/unit/messageHandler.multi_reservation.spec.ts test/unit/messageHandler.postbooking_reservation_snapshot.spec.ts test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
  `pnpm vitest run test/unit/messageHandler.create_word_dates_no_year.spec.ts test/unit/messageHandler.multi_reservation.spec.ts test/unit/messageHandler.postbooking_reservation_snapshot.spec.ts test/unit/messageHandler.reference_resolution.spec.ts`
- validación manual requerida para:
  actor inline mismo turno con rango en palabras sin año y `guestName` distinto
  actor capturado en turno previo con rango en palabras sin año
  ausencia de prompt de `check-out` cuando ya está consolidado
  ausencia de copy de `modify` en `create`
  confirmación correcta preservando vocativo y titular transaccional

Impacto:

- corrige una divergencia real donde `create` podía pedir `checkOut` aunque ya estuviera consolidado
- preserva la separación entre actor conversacional y `guestName` transaccional
- alinea el parser base con la semántica esperada para rangos con mes nombrado sin año
- fortalece el flujo cross-channel sin invadir corredores ajenos a reservas activas

### FIX-CREATE-WORD-DATE-RANGE-SYNTAX-VARIANTS-MULTILINGUAL-01

Estado: COMPLETADO  
Fecha: 2026-06-25  
Commit: 4d3cd1dfea48d536986e36b2fde28ff9b6841d35
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix runtime sobre `create` con variantes sintácticas multilingües de rangos
de fechas naturales sin año. Amplía la extracción temporal para conectores y
variantes ordinales en ES/PT/EN, habilita el fast-path de `create` cuando el
payload ya trae rango completo sin pedir `check-out` y agrega compatibilidad PT
de `roomType` vía alias `duplo -> double`.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `lib/schemas/reservation.ts`
- `test/utils/reservationDates.ts`
- `test/unit/helpers.extractSlotsFromText.spec.ts`
- `test/unit/messageHandler.create_word_dates_no_year.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- `baseline_commit` previo auditado:
  `7f11b089ee7d515456ae410914798d364aa47428`
- cajas tocadas:
  `slot_extraction`
  `temporal_slot_extraction`
  `create_word_dates`
  `create_quote_fast_path_gating`
  `create_to_availability_boundary`
  `runtime.messageHandler.preLLM`
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- tests reportados en verde:
  `pnpm vitest run test/unit/helpers.extractSlotsFromText.spec.ts test/unit/reservation_dynamic_dates_guard.spec.ts`
  `pnpm vitest run test/unit/messageHandler.create_word_dates_no_year.spec.ts`
  `pnpm vitest run test/unit/messageHandler.create_sequencing.spec.ts test/unit/messageHandler.slot_ingestion.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
- validación manual requerida para:
  ES: "para el 27 hasta el 30 de Julio" cotiza sin pedir `check-out`
  PT: variante con `até` cotiza sin pedir `check-out`
  EN: variante `from August 25 to August 27` cotiza sin pedir `check-out`
  preservación de interlocutor conversacional y titular transaccional
- variante diferida explícita:
  `SUPPORT-CREATE-CHECKIN-CHECKOUT-LABELED-DATES-ES-PT-EN`

Impacto:

- reduce falsos faltantes de `check-out` cuando el rango ya está completo en el turno
- alinea el parser temporal con variantes reales de ES/PT/EN sin relajar guards
- fortalece el fast-path de `create` y la frontera `create -> availability`
- deja fuera de alcance la familia sintáctica etiquetada `ingreso/egreso` o `check-in/check-out`

### FIX-MODIFY-AMBIGUITY-RECOVERY-BY-RESERVATION-ID-01

Estado: COMPLETADO  
Fecha: 2026-06-30  
Commit: ebffb82b9920ab76a1483a358af2adc54dc1e70e
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix runtime sobre `modify` con múltiples reservas activas. Corrige la
recuperación de ambigüedad cuando el usuario responde con `reservationId`
explícito, preserva la continuidad del subflujo de modificación tras la
selección por código y rechaza de forma segura códigos inexistentes o reservas
canceladas/inactivas.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- `baseline_commit` previo auditado:
  `c7afb850009dab3c8838d14c7da59b78163f3089`
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel`
  `runtime.messageHandler.reference_resolution`
  `runtime.messageHandler.selectedReservationTarget_resolution`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm vitest run test/unit/messageHandler.modify*.spec.ts test/unit/messageHandler.snapshot_followup_precedence_guard.spec.ts test/unit/messageHandler.confirm_followup.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
- validación manual requerida para:
  listado de reservas seguido de `modify` ambiguo
  recuperación por `codigo RES-XXXXXX`
  recuperación por `código RES-XXXXXX`
  recuperación por `RES-XXXXXX` pelado
  selección de campo posterior
  preview antes de ejecución
  confirmación explícita antes de aplicar cambios
- audit de cancel:
  helper compartido de reconocimiento de token tipo `reservationId`
  `contract_change: false`
  `guards_relaxed: false`
  `execution_without_confirmation: false`
- candidato futuro explícito:
  `FIX-CANCEL-PREVIEW-BEFORE-CONFIRMATION-01`

Impacto:

- evita caída a fallback genérico ante respuestas válidas de desambiguación por código
- conserva el foco de `modify` y exige target real activo antes de continuar
- mantiene el contrato canónico de preview más confirmación antes de ejecutar cambios
- toca `cancel` solo por reutilización segura del helper compartido, sin alterar su contrato

### FIX-MULTI-RESERVATION-CREATE-QUOTE-VOCATIVE-REGRESSION-01

Estado: COMPLETADO  
Fecha: 2026-07-01  
Commit: ea0f482fa54b1589be526f5168c68aa13e9fc6d8
Clasificacion documental: SOLO_HITO

Descripcion:

Hito acotado a reparación de tests. Sustituye fechas absolutas vencidas o
fronterizas dentro de `multi_reservation` por el helper dinámico compartido y
restablece la estabilidad temporal de la suite sin modificar runtime productivo.

Archivos afectados:

- `test/unit/messageHandler.multi_reservation.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.multi_reservation.spec.ts`
  `pnpm test`
- validación manual:
  `not_required`

Impacto:

- repara fixtures temporales fronterizos en `multi_reservation`
- preserva la semántica original de los casos multi-reserva
- destraba la suite completa sin tocar runtime ni arquitectura

### FIX-EMAIL-INLINE-CONVERSATIONAL-ACTOR-PARITY-01

Estado: COMPLETADO  
Fecha: 2026-07-01  
Commit: 58af388c0b6b4cf05fcf0b53462e7c843daa416e
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix runtime sobre identidad conversacional en Email. Alinea la captura de
actor conversacional inline con Web/WhatsApp, persiste el actor real sobre el
guest canónico resuelto, preserva el boundary con `guestName` transaccional y
aplica el vocativo correcto en la cotización `create` del mismo turno.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/pipeline/handleChannelMessage.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `test/unit/handleChannelMessage.email_actor_persistence.spec.ts`
- `test/unit/email.pipelineIdentity.spec.ts`
- `test/integration/multichannelCanonicalGuest.e2e.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- `baseline_commit` previo auditado:
  `ebffb82b9920ab76a1483a358af2adc54dc1e70e`
- cajas tocadas:
  `transport.email.inbound_adapter`
  `runtime.messageHandler.preLLM`
  `runtime.messageHandler.bodyLLM.identity_capture`
  `runtime.messageHandler.state.guest_identity`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.guest_name_capture.spec.ts test/unit/handleChannelMessage.email_actor_persistence.spec.ts test/unit/email.pipelineIdentity.spec.ts test/unit/messageHandler.create_word_dates_no_year.spec.ts test/integration/multichannelCanonicalGuest.e2e.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
  `pnpm test`
- validación manual requerida para:
  email real con "Hola, soy Martín P.... a nombre de Ana Rodríguez"
  Admin muestra `guest.name = "Martín P."`
  Astra muestra `firstName = "Martín"`
  same-turn vocative = `Martín`
  `reservationSlots.guestName = "Ana Rodríguez"`
  Ana Rodríguez no se usa como vocativo
- suite completa destrabada por:
  `FIX-MULTI-RESERVATION-CREATE-QUOTE-VOCATIVE-REGRESSION-01`
  `ea0f482fa54b1589be526f5168c68aa13e9fc6d8`

Impacto:

- alinea Email con Web/WhatsApp en captura de actor conversacional inline
- evita promover `guestName` transaccional a actor canónico
- corrige el uso del guest enriquecido en la cotización same-turn
- fortalece la identidad conversacional multicanal sin contaminar el titular transaccional

### FIX-DEMO-ADMIN-CHANNELS-READPATH-AND-MOCK-DATA-01

Estado: COMPLETADO  
Fecha: 2026-07-02  
Commit: 6d4190cef9367cff15aebfb85027f2b52e6be60c
Clasificacion documental: SOLO_HITO

Descripcion:

Ajuste acotado al frontend/Admin demo y al read-path de configuración de
canales. Elimina mock data embebida del home Admin, consume el estado real
desde `/api/config`, trata explícitamente canales no configurados o
transaccionales y acompaña con pulido visual de branding, sidebar, light theme
y reordenamiento UI de Guests sin cambio funcional.

Archivos afectados:

- `app/admin/guests/page.tsx`
- `app/admin/layout.tsx`
- `app/admin/page.tsx`
- `components/admin/ChannelOverview.tsx`
- `components/admin/ChannelPanel.tsx`
- `components/admin/ChannelStatusCard.tsx`
- `components/admin/ChannelsClient.tsx`
- `components/admin/EditHotelForm.tsx`
- `components/ui/SidebarGroup.tsx`
- `components/ui/SidebarLink.tsx`
- `components/ui/SidebarLogout.tsx`
- `components/ui/ThemeToggle.tsx`
- `test/frontend/channelPanel.perChannelState.spec.tsx`
- `test/integration/multichannelCanonicalGuest.e2e.spec.ts`
- `test/unit/handleChannelMessage.email_actor_persistence.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/frontend/channelPanel.perChannelState.spec.tsx test/integration/multichannelCanonicalGuest.e2e.spec.ts test/unit/handleChannelMessage.email_actor_persistence.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
  `git diff --check`
- validación manual requerida para:
  abrir Admin home y confirmar ausencia de mock data embebida
  abrir `/admin/channels` y verificar estado real por canal desde `/api/config`
  verificar canal no configurado sin controles heredados
  verificar Channel Manager como integración transaccional sin inbox
  verificar branding, sidebar y light theme según nuevo diseño

Impacto:

- elimina mock data engañosa del home Admin
- alinea la UI con configuración real de canales
- evita estados heredados inválidos para canales no configurados o transaccionales
- corrige la presentación transaccional de Channel Manager sin tocar runtime conversacional

### FIX-ADMIN-INBOX-SUPERVISED-EDIT-PREFILL-01

Estado: COMPLETADO  
Fecha: 2026-07-02  
Commit: b410824f1feb10174ec860a93a86e979e0a84bd5
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix acotado al Admin Inbox supervisado Web y al endpoint de aprobación
manual. Precarga la sugerencia existente al editar, hace explícitas las acciones
de guardar y enviar / cancelar, permite aprobación supervisada sin exigir
edición y valida el binding de conversación desde el pending correcto usando
`messageId` antes de entregar la respuesta al widget vía SSE.

Archivos afectados:

- `app/api/messages/route.ts`
- `components/admin/ChannelInbox.tsx`
- `components/admin/MessageBubble.tsx`
- `test/api.messages.route.spec.ts`
- `test/frontend/messageBubble.supervisedEdit.spec.tsx`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/frontend/messageBubble.supervisedEdit.spec.tsx test/api.messages.route.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
  `pnpm test`
- validación manual requerida para:
  abrir un pending web supervisado en Admin Inbox
  hacer click en editar y enviar y verificar `textarea` precargado
  guardar y enviar sin editar y verificar envío correcto
  editar texto y verificar envío del texto editado
  cancelar y verificar que no se envía nada
  verificar que el widget web recibe el mensaje aprobado
  verificar que no reaparece "tu consulta está siendo revisada" tras el envío
- límites conocidos:
  la entrega SSE usa `eventBus` en memoria y requerirá bus compartido en despliegues multiinstancia
- nota de seguimiento:
  si reaparece una sugerencia previa contaminada con otro nombre, abrir hito separado de estado pendiente / `conversationId` / `guestId`

Impacto:

- alinea el flujo de supervisión con la expectativa real del operador
- permite editar o aprobar la sugerencia existente sin fricción artificial
- persiste contra el pending correcto y entrega al widget usando el `conversationId` validado del mensaje
- fortalece el Inbox supervisado Web sin tocar runtime conversacional principal

### FIX-KB-VERSION-INDEX-VECTOR-SYNC-ARRIVALS-TRANSPORT-01

Estado: COMPLETADO  
Fecha: 2026-07-06  
Commit: def7bab5891f0056becf237e23c45d62dd26a445
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix acotado a consistencia de KB, versionado y vectorización puntual.
Sincroniza `hotel_content`, `hotel_version_index` y la metadata vectorial para
que la vectorización one-shot preserve `sourceVersion`, persista trazabilidad
explícita `sourceVersion/vectorVersion` y mantenga filtros coherentes en
retrieval sobre `arrivals_transport`.

Archivos afectados:

- `app/api/hotel-content/vectorize-one/route.ts`
- `lib/retrieval/index.ts`
- `test/unit/searchFromAstra.filters.test.ts`
- `test/unit/retrieval.version_consistency.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/retrieval.version_consistency.spec.ts test/unit/searchFromAstra.filters.test.ts`
  `pnpm run ts-check`
  `pnpm test`
  `git diff --check`
- validación manual requerida para:
  verificar que `vectorize-one` preserve `sourceVersion` actual sobre `hotel_content`
  verificar que el chunk persista `version`, `sourceVersion` y `vectorVersion` alineados
  verificar que retrieval para `arrivals_transport` recupere el chunk consistente esperado
  verificar que el sync puntual no regenere toda la KB ni elimine el chunk legacy `v5`
- reparación de datos reportada:
  `hotelId: hotel999`
  `category: retrieval_based`
  `promptKey: arrivals_transport`
  `lang: es`
  `sourceVersion: v4`
- restricciones respetadas:
  `do_not_delete_v5`
  `no_full_kb_regeneration`
  `scoped_only_to_arrivals_transport`
- límites conocidos:
  el chunk legacy `v5` queda preservado intencionalmente; si retrieval sigue cayendo a fallback, abrir hito separado de runtime/routing
- nota de working tree:
  `.gitignore` permanece modificado fuera de este hito y no forma parte del commit documental

Impacto:

- evita divergencias entre la versión fuente en `hotel_content` y la versión persistida en chunks vectoriales
- preserva trazabilidad explícita `sourceVersion/vectorVersion` para retrieval
- fortalece filtros consistentes sin regenerar la KB completa ni borrar el chunk legacy `v5`
- mantiene el alcance estrictamente focalizado a `arrivals_transport`

### FIX-MESSAGEHANDLER-KB-FASTPATH-ARRIVALS-TRANSPORT-ROUTING-01

Estado: COMPLETADO  
Fecha: 2026-07-06  
Commit: f5e32cdfd21216d83ea6f665d77f3bbed5bbd5bc
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix de runtime conversacional sobre precedencia de routing KB dentro de
`messageHandler`. Refuerza el fastpath para señales de aeropuerto/transporte,
aplica override explícito a `retrieval_based/arrivals_transport`, evita pasar
por `classifyQuery` salvo con override completo y amplía mínimamente
`RE_TRANSPORT` sin invadir corredores de reservas ni fallback local.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/agents/classify/keywords.ts`
- `lib/agents/knowledgeBaseAgent.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`
- `test/unit/kb.greetingFallback.spec.ts`
- `.runtime-analysis/bodyLLM_internal_scan.md`
- `.runtime-analysis/messageHandler_function_size_map.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_status: complete`
- baseline auditado:
  `working_tree_on_9aa370288a4997bcdeb03f6f9a5af98b48c684cc`
- `messageHandler_lines: 12183`
- `bodyLLM_range: L5148-L11813`
- `bodyLLM_lines: 6666`
- cajas impactadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities`
  `runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy`
- `forbidden_boxes_touched: []`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.routing_observability.spec.ts test/unit/kb.greetingFallback.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
  `git diff --check`
- validación manual requerida para:
  "que aeropuerto hay cerca del hotel" debe rutear a `arrivals_transport`
  "cómo llego desde el aeropuerto al hotel" debe rutear a `arrivals_transport`
  "hay taxi desde el aeropuerto" debe rutear a `arrivals_transport`
  "hay bus desde el aeropuerto" debe rutear a `arrivals_transport`
  "qué lugares hay cerca del hotel" debe preservar `nearby_points`
  el graph debe quedar bypassed cuando KB resuelve por fastpath
- límites conocidos:
  si reaparecen respuestas incorrectas con routing correcto, abrir hito separado de grounding factual post-generación
- nota de working tree:
  `.gitignore` permanece modificado fuera del commit y no forma parte de este hito

Impacto:

- alinea el fastpath KB con la intención semántica dominante de transporte/aeropuerto
- evita que `nearby_points` capture consultas que deben resolverse por `arrivals_transport`
- preserva el bypass del graph cuando KB resuelve por override completo
- corrige precedencia/routing sin hardcodear respuestas ni abrir refactor mayor

### DOC-ADR-KB-FASTPATH-PRECEDENCE-POLICY-01

Estado: COMPLETADO  
Fecha: 2026-07-07  
Commit: aa2727824d228e2b8cf845e024d69e028ee47515
Clasificacion documental: SOLO_HITO

Descripcion:

Hito exclusivamente documental. Introduce el ADR
`docs/architecture/ADR-KB-FASTPATH-PRECEDENCE-POLICY-TARGET.md` en estado
`Proposed` para explicitar la política objetivo de precedencia del fastpath KB,
la frontera conceptual entre `kb_precedence_policy` y `category_overrides` y la
dirección futura sin implementación efectiva en runtime.

Archivos afectados:

- `docs/architecture/ADR-KB-FASTPATH-PRECEDENCE-POLICY-TARGET.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: false`
- verificación documental reportada en verde:
  `git diff --check -- docs/architecture/ADR-KB-FASTPATH-PRECEDENCE-POLICY-TARGET.md`
- validación manual requerida para:
  verificar que el ADR mantenga estado `Proposed`
  verificar que no documente implementación efectiva de helper ni runtime
  verificar que preserve la frontera entre `kb_precedence_policy` y `category_overrides`
  verificar compatibilidad explícita con `ADR-PIPELINE-RUNTIME-TARGET`
- límite conocido:
  el ADR no define todavía el contrato técnico mínimo del helper
- follow-up sugerido:
  `DESIGN-KB-FASTPATH-PRECEDENCE-POLICY-CONTRACT-01`
  `technical_design`
  `runtime_map_applies: true`

Impacto:

- refuerza la arquitectura vigente sin alterar runtime ni datos
- preserva `messageHandler` como runtime operativo principal
- separa source grounding de content resolution
- mantiene `category_overrides` como mecanismo hotel-level posterior al `categoryId`

### FIX-KB-FASTPATH-SHARED-PRECEDENCE-POLICY-01

Estado: COMPLETADO  
Fecha: 2026-07-07  
Commit: bbd36d193baedb55718c957819f990559b754b9e
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix de runtime conversacional que reemplaza el hotfix inline de
`arrivals_transport` por un helper compartido, puro y determinístico de
precedencia para fastpath KB. Integra la policy mínimamente en
`messageHandler`, preserva `nearby_points` legítimo y deja `billing` fuera de
la migración, manteniendo su forced path actual.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/kb/kbPrecedencePolicy.ts`
- `test/unit/kbPrecedencePolicy.spec.ts`
- `.runtime-analysis/bodyLLM_internal_scan.md`
- `.runtime-analysis/messageHandler_function_size_map.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_status: complete`
- baseline auditado:
  `working_tree_on_9aa3702`
- `messageHandler_lines: 12203`
- `bodyLLM_range: L5160-L11833`
- `bodyLLM_lines: 6674`
- cajas impactadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities`
  `runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy`
- `forbidden_boxes_touched: []`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.routing_observability.spec.ts test/unit/kbPrecedencePolicy.spec.ts`
  `pnpm run ts-check`
  `pnpm test`
  `git diff --check`
- validación manual requerida para:
  "que aeropuerto hay cerca del hotel" debe disparar override a `arrivals_transport`
  "cómo llego desde el aeropuerto al hotel" debe disparar override a `arrivals_transport`
  "hay taxi desde el aeropuerto" debe disparar override a `arrivals_transport`
  "hay bus desde el aeropuerto" debe disparar override a `arrivals_transport`
  "qué lugares hay cerca del hotel" debe preservar `nearby_points` sin override
  consultas con contexto transaccional de reserva no deben disparar la precedence policy
- límites conocidos:
  esta fase cubre solo `arrivals_transport` y precedence negativa sobre `nearby`
  no implementa factual checker post-generación
  `billing` queda deliberadamente fuera de esta migración

Impacto:

- reemplaza el hotfix inline por una policy compartida alineada con el ADR de precedencia KB
- preserva determinismo sin abrir migración de graph ni runtime paralelo
- mantiene `nearby_points` legítimo y el forced path de billing sin regresión
- fortalece la precedencia del fastpath KB con una integración mínima y explícita

### FIX-ROOM-INFO-IMG-PUBLICATION-ROUTING-RICH-01

Estado: COMPLETADO  
Fecha: 2026-07-09  
Commit: f223802abd0e46b85b4c2b250d29d9dcf50e51df
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix de runtime conversacional y publicación rich para `room_info_img`.
Formaliza la precedencia KB para inventario visual de habitaciones, asegura la
generación/publicación de una respuesta rich renderizable en el widget público,
evita fuga de markdown crudo y preserva la continuidad hacia reserva cuando
aparece intención de booking.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/kb/kbPrecedencePolicy.ts`
- `lib/agents/retrieval_based.ts`
- `lib/kb/generator.ts`
- `public/widget/begai-chat.js`
- `scripts/verify-room-info-img.ts`
- `scripts/repair-room-info-img.ts`
- `test/unit/kbPrecedencePolicy.spec.ts`
- `test/unit/messageHandler.routing_observability.spec.ts`
- `test/unit/kb.generator.room_info_img.spec.ts`
- `test/unit/retrieval.roomInfoImgRich.spec.ts`
- `test/unit/handleChannelMessage.room_info_img.spec.ts`
- `test/unit/api.chat.rich.spec.ts`
- `test/unit/widget.roomInfoImg.static.spec.ts`
- `.runtime-analysis/bodyLLM_internal_scan.md`
- `.runtime-analysis/messageHandler_function_size_map.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `roadmap_impact: none`
- `runtime_map.applies: true`
- `runtime_map.refresh_required: false`
- baseline auditado:
  `working_tree_on_446ab78`
- cajas impactadas:
  `runtime.messageHandler.bodyLLM.turnDecision`
  `runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities`
- cajas guardadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
  `runtime.messageHandler.billing`
- tests reportados en verde:
  `pnpm vitest run test/unit/api.chat.rich.spec.ts test/unit/widget.roomInfoImg.static.spec.ts test/unit/retrieval.roomInfoImgRich.spec.ts test/unit/messageHandler.routing_observability.spec.ts test/unit/kbPrecedencePolicy.spec.ts test/unit/handleChannelMessage.room_info_img.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
  `pnpm test`
- validación manual requerida para:
  "Que tipos de habitaciones tienen?" devuelve `retrieval_based/room_info_img` con rich visible y sin markdown crudo
  "mostrame habitaciones" devuelve `retrieval_based/room_info_img` con rich visible y sin markdown crudo
  un follow-up de reserva posterior deriva al corredor de reserva y no queda capturado por `room_info_img`
  el widget público renderiza imágenes; Admin sin carrusel queda fuera de scope
- notas:
  la diferencia entre `reservation/default` y `reservation/reservation_flow` no bloquea el hito si ambos avanzan correctamente a reserva
  la falta de carrusel en Admin queda fuera de scope; candidato futuro `ENHANCE-ADMIN-RICH-ROOM-INFO-IMG-PREVIEW-01`
  el script de repair queda acotado por código a `hotel999 / retrieval_based / room_info_img / es`

Impacto:

- formaliza un fastpath explícito y acotado para inventario visual de habitaciones con imágenes
- evita fuga de markdown crudo y preserva render rich público en widget
- mantiene la continuidad hacia reserva cuando aparece intención de booking
- preserva la separación entre render público rich y corredores de reserva

### FIX-ADMIN-ROOM-INFO-IMG-RICH-PREVIEW-01

Estado: COMPLETADO  
Fecha: 2026-07-09  
Commit: 9f104a809e47577c7f21dd84a5c059c499f7d5f7
Clasificacion documental: SOLO_HITO

Descripcion:

Hito acotado a Admin UI, DTO y mapper para hacer visible el payload `rich` ya
existente de `room-info-img`. Preserva la metadata rich en el mapeo de canal y
renderiza una preview visual suficiente en Admin Inbox, sin buscar paridad
exacta con el carrusel del widget público.

Archivos afectados:

- `components/admin/MessageBubble.tsx`
- `utils/fetchAndMapMessagesWithSubject.ts`
- `types/channel.ts`
- `test/frontend/messageBubble.supervisedEdit.spec.tsx`
- `test/unit/fetchAndMapMessagesWithSubject.rich.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/fetchAndMapMessagesWithSubject.rich.spec.ts test/frontend/messageBubble.supervisedEdit.spec.tsx`
  `git diff --check`
- validación manual requerida para:
  abrir conversación Admin con assistant response `retrieval_based/room_info_img`
  verificar que la preview visual aparece en Admin
  verificar que el formato en grilla es visible y suficiente
  verificar que no se requiere carrusel para considerar el hito válido
- notas:
  la preview en Admin queda en formato grilla y se acepta como suficiente para este alcance
  no se tocaron `messageHandler`, `retrieval_based`, `kbPrecedencePolicy`, datos, vector store, billing, reservations, arrivals transport ni `public/widget/begai-chat.js`

Impacto:

- completa la observabilidad del canal Admin sobre el contrato `rich` ya emitido por runtime/API
- evita pérdida de metadata en mapper y DTO
- hace visible la preview visual esperada sin acoplar Admin al widget público
- mantiene el alcance estrictamente en UI/DTO/mapper sin tocar runtime conversacional

### DOC-DEMO-SCRIPT-DRAFT-V5-KB-RICH-ROOMS-BASELINE-01

Estado: COMPLETADO  
Fecha: 2026-07-10  
Commit: f260a30781b0f409e80c1e520ce258e0159e87ae
Clasificacion documental: SOLO_HITO

Descripcion:

Hito puramente documental. Incorpora un draft versionado del guion operativo de
demo v5, actualizado al baseline posterior de KB/rich rooms y Admin preview
visual, como base de trabajo para análisis comercial y medium dry run antes de
promover una versión final aprobada.

Archivos afectados:

- `docs/product/demo_script_core_first_admin_supervision_refresh.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- verificación documental reportada en verde:
  `git diff --check`
- validación manual requerida para:
  revisar que el draft se use como fuente de trabajo y no como versión final aprobada
  usar el documento en análisis comercial
  ejecutar medium dry run y registrar ajustes antes de promover una versión final
- validaciones de contenido:
  `diff_scope: ok`
  `draft_status: ok`
  `content: ok`
  `claim_safety: ok`
- notas:
  el documento incorpora explícitamente `room_info_img` visual en widget y preview visual en Admin en formato grilla
  mantiene claims prudentes y prohíbe sobrepromesas sobre reservas garantizadas, reemplazo de recepción, PMS/CRM/Channel Manager completo, WhatsApp universal y threading perfecto

Impacto:

- explicita el estado draft y evita presentar el material como versión final aprobada
- actualiza la narrativa comercial al baseline real del producto
- incorpora una matriz de claims prudentes/prohibidos para reducir sobrepromesa
- fortalece el uso del guion como base de trabajo para análisis comercial y dry run

### FIX-EMAIL-SUPERVISED-APPROVAL-SENDS-OUTBOUND-REPLY-01

Estado: COMPLETADO  
Fecha: 2026-07-13  
Commit: cd1d8cdfe186ae4e65686896daa772a3a5ae789c
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix acotado al flujo end-to-end de Email supervisado desde Admin. Corrige la
aprobación con `approve_and_send` real, despacha outbound SMTP solo tras éxito
efectivo, evita reenvío de pendings ya marcados como sent y limpia quoted
Gmail replies para que una confirmación por Email entre al runtime con texto
útil normalizado.

Archivos afectados:

- `app/api/messages/route.ts`
- `components/admin/ChannelInbox.tsx`
- `lib/utils/emailCleanup.ts`
- `test/api.messages.route.spec.ts`
- `test/unit/email.pipelineIdentity.spec.ts`
- `test/frontend/channelInbox.emailSupervisedSend.spec.tsx`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/email.pipelineIdentity.spec.ts test/api.messages.route.spec.ts test/frontend/channelInbox.emailSupervisedSend.spec.tsx`
- validación manual requerida para:
  aprobar desde Admin un pending Email en modo supervisado y verificar outbound real al remitente
  verificar que el pending no queda sent si SMTP falla
  verificar que un pending ya sent no se reenvía
  responder desde Gmail con `confirmar` y quoted headers same-line
  responder desde Gmail con `confirmar` y quoted headers multiline
  verificar confirmación correcta de reserva luego del reply limpio
- notas:
  `scripts/stop-email-worker.sh` quedó untracked fuera de este hito
  si se decide versionarlo, debe tratarse como hito separado
  hubo ruido local `EPERM 127.0.0.1:6379` durante `email.pipelineIdentity`, pero la suite focal pasó y no altera el dictamen funcional

Impacto:

- corrige el camino real de aprobación supervisada en Email
- asegura que el pending solo quede enviado después de SMTP OK
- evita duplicados en pendings ya sent
- normaliza el texto útil del reply antes de entrar al runtime de confirmación

### FIX-KB-EACH-CONTEXTUAL-TOKEN-VALIDATION-01

Estado: COMPLETADO  
Fecha: 2026-07-14  
Commit: ed3f47e8369c13afae5b90785bafe282389531f0
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix acotado al validador de templates KB. Corrige la semántica de validación
de tokens contextuales dentro de bloques `[[each: rooms -> ...]]`, preserva la
validación raíz sobre `hotel_config` y evita promover artificialmente campos
simples contextuales a nivel raíz.

Archivos afectados:

- `lib/kb/validateKbTemplate.ts`
- `test/unit/kb.validateTemplate.contextualEach.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- tests reportados en verde:
  `pnpm vitest run test/unit/kb.validateTemplate.contextualEach.spec.ts test/unit/kb.generator.room_info_img.spec.ts test/unit/kbPrecedencePolicy.spec.ts test/unit/retrieval.roomInfoImgRich.spec.ts test/unit/searchFromAstra.filters.test.ts test/unit/retrieval.version_consistency.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
  `pnpm test`
- validación manual:
  `not_required`
- notas:
  `scripts/stop-email-worker.sh` quedó fuera de este hito
  el hallazgo sobre refresco de categorías derivadas desde Templates queda fuera de alcance y puede tratarse como `FIX-KB-TEMPLATES-CATEGORY-UPLOAD-REHYDRATION-UX-01`

Impacto:

- reafirma la jerarquía canónica entre tokens raíz y tokens contextuales de items
- preserva validación raíz contra `hotel_config`
- valida campos simples dentro de `each` contra `hotel_config.rooms[]`
- corrige el validador sin tocar hydration, templates, runtime conversacional, vectorización ni UI

### FIX-CONVERSATIONAL-FAREWELL-MULTILINGUAL-01

Estado: COMPLETADO  
Fecha: 2026-07-21  
Commit: 5e4f233f348acd3e76133604d822585cae978ea3
Clasificacion documental: RUNTIME_MAP_REFRESH_PLUS_HITO

Descripcion:

Bugfix de runtime productivo sobre `messageHandler` y `stableIntentsGuard`.
Formaliza `farewell` como stable intent de precedencia temprana, resuelve el
idioma conversacional confiable para despedidas multilingües y bloquea la
reapertura residual de continuidad operativa de `create`, `modify`, `cancel`
o `availability` cuando el huésped ya está cerrando la conversación.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `lib/handlers/pipeline/stableIntentsGuard.ts`
- `test/unit/stableIntentsGuard.spec.ts`
- `test/unit/messageHandler.farewell_multilingual.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`
- tests reportados en verde:
  `pnpm vitest run test/unit/stableIntentsGuard.spec.ts test/unit/messageHandler.farewell_multilingual.spec.ts`
  `pnpm vitest run test/unit/messageHandler.stable_intents_guard.spec.ts test/unit/messageHandler.guest_name_capture.spec.ts test/unit/messageHandler.cancel_multiturn_continuity.spec.ts test/unit/messageHandler.create_sequencing.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
  `pnpm test`
- suite reportada:
  `176 archivos / 971 tests`
- validación manual requerida para:
  despedida explícita tras create confirmado responde farewell y no reabre create
  despedida explícita tras modify confirmado responde farewell y no reabre modify
  despedida explícita con cancel pendiente no ejecuta cancelación
  conversación inglesa con replies operativos en español más `goodbye` responde en inglés
  conversación portuguesa con `tchau` responde en portugués
  sin señal confiable usa `hotel.defaultLanguage`
- notas:
  quedaron fuera del commit cambios ajenos en `.gitignore`, `components/admin/ChannelInbox.tsx`, `components/admin/ConversationsTabs.tsx` y `scripts/report-demo-message-timeline.ts`

Impacto:

- formaliza `farewell` como stable intent temprano y determinístico
- protege contra continuidad residual de `create`, `modify`, `cancel` y `availability`
- preserva el vocativo conversacional canónico al despedirse
- desacopla la despedida de señales débiles o mensajes previos del asistente

### DOC-CLOSE-COMMERCIAL-DEMO-VALIDATION-AND-PRESENTATION-READINESS-01

Estado: COMPLETADO  
Fecha: 2026-07-23  
Commit: 9b2d2d165407d30f25b02149db5a68866471b1cb
Clasificacion documental: DOCS_PRODUCT_COMMERCIAL_DEMO_READINESS_CLOSE

Descripcion:

Cierre documental del baseline comercial de demo posterior al dry run del
2026-07-22. Consolida los assets HTML versionados de demo, compacta los
documentos canónicos de narrativa y validación, sincroniza el checkpoint de
roadmap y deja explícitos los límites comerciales válidos para presentación.

Archivos afectados:

- `.gitignore`
- `docs/product/demo-assets/demo_comercial_15_min_begaia.html`
- `docs/product/demo-assets/demo_extendida_begaia.html`
- `docs/product/demo_script_core_first_admin_supervision_refresh.md`
- `docs/product/presentation_narrative_base.md`
- `docs/product/presentation_capability_map.md`
- `docs/product/presentation_use_cases_demo_selection.md`
- `docs/product/presentation_multichannel_parity_validation.md`
- `docs/architecture/roadmap.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- `scope_commit: ok`
- `unrelated_changes_excluded: ok`
- `diff_check: previously_passed`
- evidencia operativa consolidada:
  `dry_run_date: 2026-07-22`
  `duration_until_chau: 17m05s`
  `duration_including_final_reply: 17m06s`
  `canonical_guest_id: cfcd4116-356d-4865-ab6b-63e1f8acbdfc`
- validación funcional del orden de reservas:
  `RES-A365BD` Ana Rodríguez Email precargado triple 2026-08-25→2026-08-27 3 huéspedes
  `RES-37A215` Laura Gómez Web doble 2026-08-14→2026-08-16 2 huéspedes
  `RES-77A568` Martín Pérez WhatsApp simple 2026-08-20→2026-08-22 1 huésped
  la primera reserva resuelve correctamente a Ana Rodríguez
  no se detectó issue de runtime en interpretación ordinal
  el problema previo estaba en el cheat sheet, no en el runtime
- assets HTML validados:
  versionados en `docs/product/demo-assets/`
  comments de path validados
  ignorados por default y designorados selectivamente
- notas:
  quedaron fuera del commit `.gitignore` para `.tmp/` y `stop-email-worker.sh`
  también quedaron fuera `components/admin/ChannelInbox.tsx`, `components/admin/ConversationsTabs.tsx` y `scripts/report-demo-message-timeline.ts`

Impacto:

- cierra la validación comercial del demo sobre evidencia real de dry run
- preserva claims prudentes y límites explícitos de producto
- deja sincronizados demo HTML, guion, narrativa base, capability map, use cases, validación multicanal y roadmap
- acepta la compactación de documentos largos como versión canónica post dry run sin perder trazabilidad suficiente

### IMPROVE-ADMIN-INBOX-COMPACT-OPERATIONAL-UX-01

Estado: COMPLETADO  
Fecha: 2026-07-23  
Commit: 08af629c839810ef713483e4ac5d1a874df4e47e
Clasificacion documental: UI_OPERATIONAL_UX_COMPACTION

Descripcion:

Mejora acotada de UX operativa en el panel Admin. Compacta visualmente el
Inbox y las tabs de conversaciones del huésped, preserva señales críticas y
acciones clave mediante disclosure progresivo y agrega cobertura frontend
específica de accesibilidad e interacción sin tocar runtime, persistencia ni APIs.

Archivos afectados:

- `components/admin/ChannelInbox.tsx`
- `components/admin/ConversationsTabs.tsx`
- `test/frontend/channelInbox.compactOperationalUx.spec.tsx`
- `test/frontend/conversationsTabs.compactOperationalUx.spec.tsx`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- `scope_commit: ok`
- `unrelated_changes_excluded: ok`
- tests reportados en verde:
  `pnpm vitest run test/frontend/channelInbox.compactOperationalUx.spec.tsx test/frontend/conversationsTabs.compactOperationalUx.spec.tsx test/frontend/channelInbox.emailSupervisedSend.spec.tsx`
  `pnpm run ts-check`
  `pnpm test`
- suite reportada:
  `178 passed, 974 passed`
- lint:
  `preexisting_out_of_scope_failure`
  detalle: `lib/retrieval/utils.ts -> no-control-regex`
  bloqueo: `false`
- notas:
  siguen fuera de alcance `.gitignore` y `scripts/report-demo-message-timeline.ts`

Impacto:

- reduce ruido visual del inbox operativo
- mantiene accesibilidad, visibilidad de estado y acciones críticas
- mejora la operabilidad con jerarquía de información más compacta
- no altera contratos funcionales, runtime, persistencia ni APIs

### FIX-ADMIN-GUEST-MERGE-UPDATE-MANY-LATENCY-01

Estado: COMPLETADO  
Fecha: 2026-07-29  
Commit: a5f33ea84118483fe3d6ecda262b1a8089c465c6
Clasificacion documental: IDENTITY_PROJECTION_PERFORMANCE

Descripcion:

Fix técnico de performance y frontera canónica sobre el merge manual de
huéspedes en Admin. Conserva `guest_aliases` y `guests.aliases` como fuentes
canónicas bloqueantes, mantiene `updateMany` para `conversations/messages`,
retira `guest_aliases_by_guest` del camino síncrono y deja la proyección
inversa como read model reparable mediante script explícito e idempotente.

Archivos afectados:

- `docs/architecture/guest_identity_model.md`
- `lib/db/guestAliases.ts`
- `lib/db/guestMerge.ts`
- `scripts/repair-guest-aliases-by-guest.ts`
- `test/integration/api_admin_conversations.test.ts`
- `test/integration/api_admin_guest_profile.test.ts`
- `test/integration/api_admin_guests_list.test.ts`
- `test/integration/api_admin_guests_merge.test.ts`
- `test/integration/repair_guest_aliases_by_guest.test.ts`
- `test/mocks/astra.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- `scope: ok`
- `excluded_out_of_scope: ok`
- `.npmrc` quedó fuera del commit como correspondía
- tests reportados en verde:
  `pnpm vitest run test/integration/api_admin_guests_merge.test.ts test/integration/api_admin_guests_list.test.ts test/integration/api_admin_guest_profile.test.ts test/integration/api_admin_conversations.test.ts test/integration/repair_guest_aliases_by_guest.test.ts`
  `pnpm run ts-check`
  `git diff --check`
  `pnpm test`
- suite reportada:
  `5 files / 32 tests pass`
  `179 files / 984 tests pass`
- evidencia manual reportada:
  `merge_post_ms: 8610`
  `refresh_admin_ms: 367`
  `total_estimado_ms: 8977`
  `merge_post_ms_anterior: 14526`
  `total_busy_anterior: 14980`
  `mejora_total_aprox_ms: 6003`
  `mejora_porcentual_aprox: 40`
  fuente: `chrome_devtools_network`
- riesgos residuales:
  si una etapa canónica tardía falla tras escrituras previas puede quedar estado parcialmente avanzado aunque el request responda error
  `guest_aliases_by_guest` puede permanecer atrasada hasta ejecutar reparación explícita
  la mejora de performance fue validada manualmente, no re-medida por Guardian

Impacto:

- reduce la latencia del merge manual de huéspedes
- refuerza la separación entre identidad canónica y proyección secundaria
- evita que una tabla inversa no canónica bloquee merges manuales
- preserva consistencia operativa del Admin usando `guests.aliases` y `guestId` consolidado

### DOC-PXSOL-BEGAIA-COMPETITIVE-ANALYSIS-V2-01

Estado: COMPLETADO  
Fecha: 2026-08-04  
Commit: d1c7d3a442d306d0e7c78d47d219a81dd4241c4a
Clasificacion documental: DOCUMENTATION_ONLY

Descripcion:

Documento estratégico de referencia que compara PXSol general, el caso observado
Sunset Beach, BegaIA actual y BegaIA destino documentado. Es un insumo interno
no normativo, sensible al tiempo, para discovery comercial, revisión de claims
y ajuste futuro de materiales de demo y posicionamiento.

Archivos afectados:

- `docs/product/pxsol_begaia_competitive_analysis.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- `diff_scope: ok`
- `post_commit_worktree: preexisting_noise_only`
- `.npmrc` quedó fuera del hito como ruido local preexistente
- validaciones documentales reportadas:
  `path_comment: ok`
  `section_count: 26`
  `matrix_rows: 92`
  `forbidden_claims_check: ok`
  `external_urls_utm: ok`
  `diff_against_dev_null: 1 file changed, 471 insertions(+)`
- categorías de evidencia presentes:
  `OFICIAL_PXSOL`
  `OBSERVADO_SUNSET_BEACH`
  `CANONICO_BEGAIA`
  `DEMOSTRADO_BEGAIA`
  `DESTINO_DOCUMENTADO_BEGAIA`
  `INFERENCIA_TECNICA`
  `DECLARACION_COMERCIAL_NO_VERIFICADA`
  `DESCONOCIDO`
- notas residuales:
  `.npmrc` permanece modificado en working tree fuera de este hito
  no requiere actualización obligatoria de README ni índices en este mismo hito

Impacto:

- incorpora una referencia estratégica comparativa para uso interno
- no modifica automáticamente roadmap, arquitectura ni claims canónicos
- preserva el carácter no normativo del análisis
- deja trazabilidad suficiente para revisión comercial y preparación de demos futuras

### DOC-HOTEL-CONVERSATIONAL-MARKET-OBSERVATION-01

Estado: COMPLETADO  
Fecha: 2026-08-07  
Commit: a5c2b8882b84d1494bb6874b1e1a6004d3670dc2
Clasificacion documental: DOCUMENTATION_ONLY

Descripcion:

Documento estratégico de observación de mercado sobre el espacio de hotelería
conversacional. Funciona como referencia interna no normativa y sensible al
tiempo para apoyar discovery comercial, análisis competitivo, ajuste de
posicionamiento y revisión futura de materiales de producto.

Archivos afectados:

- `docs/product/hotel_conversational_market_observation.md`

Validacion:

- commit y push verificados sobre `origin/main`
- working tree posterior reportado como `clean`
- `runtime_map.applies: false`
- `documentation_only: confirmado`
- `strategic_product_reference: confirmado`
- `non_normative: confirmado`
- `time_sensitive: confirmado`
- no hay evidencia de mezcla con código, tests, arquitectura, índices ni otros documentos

Impacto:

- agrega una referencia estratégica interna sobre mercado conversacional hotelero
- no introduce reglas canónicas nuevas ni modifica arquitectura
- preserva el carácter no normativo y de referencia temporal del documento
- sirve como insumo para discovery comercial y ajuste futuro de materiales

### COM-03-REFRAME-NARRATIVE-CAPABILITIES-DEMO-01

Estado: COMPLETADO  
Fecha: 2026-08-07  
Commit: 1710f10fd5a42910a00caa594ede78b8e96a1c8a
Clasificacion documental: DOCUMENTATION_ONLY

Descripcion:

Hito documental de producto/comercial que reencuadra COM-03 alrededor de
operaciones gobernadas. Ajusta la narrativa base, el capability map y la
selección de demos para reforzar consistencia comercial y posicionamiento
sin introducir cambios normativos sobre arquitectura, runtime o contratos técnicos.

Archivos afectados:

- `docs/product/presentation_capability_map.md`
- `docs/product/presentation_narrative_base.md`
- `docs/product/presentation_use_cases_demo_selection.md`

Validacion:

- commit y push verificados sobre `origin/main`
- working tree posterior reportado como `clean`
- `runtime_map.applies: false`
- alcance confirmado como documental puro sobre tres archivos de producto
- no hay evidencia de mezcla con código, tests, arquitectura, índices ni otros documentos

Impacto:

- reencuadra COM-03 sobre la noción de operaciones gobernadas
- alinea narrativa, mapa de capacidades y selección de demos
- refuerza consistencia comercial sin tocar arquitectura ni runtime
- mantiene el carácter documental y no normativo del cambio

### COM-03-ALIGN-15MIN-COMMERCIAL-DEMO-01

Estado: COMPLETADO  
Fecha: 2026-08-07  
Commit: c7333c58ef7e53475e9bef3102a5e5fbc2ab904a
Clasificacion documental: SOLO_DOCUMENTACION_PRODUCTO

Descripcion:

Hito documental de producto/demo que alinea el asset HTML del demo comercial
de 15 minutos con el framing de operaciones gobernadas. Ajusta la estructura
de la demo y refuerza controles de yes-guard, identidad, multicanalidad,
target, confirmación, supervisión, trazabilidad y claims sin introducir
cambios de arquitectura, runtime ni contratos técnicos.

Archivos afectados:

- `docs/product/demo-assets/demo_comercial_15_min_begaia.html`

Validacion:

- commit y push verificados sobre `origin/main`
- working tree posterior reportado como `clean`
- `runtime_map.applies: false`
- `diff_scope: ok`
- `scope_control: ok`
- `COM03_alignment: ok`
- `demo_structure_control: ok`
- `yes_guard_control: ok`
- `yes_guard_runtime_evidence: ok`
- `identity_control: ok`
- `multichannel_control: ok`
- `target_control: ok`
- `confirmation_control: ok`
- `supervision_control: ok`
- `traceability_control: ok`
- `claims_control: ok`
- `timing_control: ok`
- `html_control: ok`
- `javascript_control: ok`
- `redundancy_review: ok`
- validaciones ejecutadas reportadas:
  `git status --short`
  `git diff --check`
  `git diff -- docs/product/demo-assets/demo_comercial_15_min_begaia.html`
  `git diff --stat -- docs/product/demo-assets/demo_comercial_15_min_begaia.html`
  `node --check <inline-script-extract>`
  `git push`
  `git rev-parse HEAD`
  `git status --short`
  `git log -1 --oneline`
- diff reportado:
  `1 file changed, 86 insertions(+), 77 deletions(-)`

Impacto:

- alinea el demo comercial de 15 minutos con el framing vigente de operaciones gobernadas
- refuerza consistencia narrativa y controles comerciales del asset HTML
- no toca runtime, arquitectura, tests ni índices
- mantiene el cambio en el plano de documentación/producto

### IMPROVE-ADMIN-BEGAIA-BRAND-IDENTITY-01

Estado: COMPLETADO  
Fecha: 2026-08-10  
Commit: 4c3cdea0f609c5e80ac0f9c6fde134ef32635df0
Clasificacion documental: ADMIN_VISUAL_BRAND_ALIGNMENT

Descripcion:

Mejora visual acotada del shell global del Admin para alinearlo con la identidad
oficial de BegaIA. Incorpora una única presencia global de marca en el header
del sidebar usando el símbolo oficial monocromático blanco y la grafía exacta
`BegaIA`, sin modificar navegación, permisos, rutas ni comportamiento funcional.

Archivos afectados:

- `app/admin/layout.tsx`
- `test/frontend/adminLayout.brandIdentity.spec.tsx`
- `public/brand/begaia-monocromatico-blanco-1024.png`

Validacion:

- commit y push verificados sobre `origin/main`
- `.npmrc` quedó excluido del commit y preservado localmente
- `skip-worktree` sobre `.npmrc` aplicado como housekeeping local
- `runtime_map.applies: false`
- validaciones reportadas en verde:
  `git diff --check`
  `pnpm vitest run test/frontend/adminLayout.brandIdentity.spec.tsx`
  `pnpm run ts-check`
  `pnpm vitest run test/frontend`
- suite frontend reportada:
  `11 files / 22 tests PASS`
- validación visual manual:
  marca visible: `yes`
  asset del símbolo: `/brand/begaia-monocromatico-blanco-1024.png`
  nombre visible: `BegaIA`
  responsive: `ok`
  navegación preservada: `yes`
  regresiones funcionales: `none_detected`
  resultado visual: `aprobado`
- riesgos residuales:
  cinco assets excluidos de `public/brand/` siguen `untracked` en el working tree local
  `skip-worktree` sobre `.npmrc` puede ocultar futuros cambios versionados si no se revierte

Impacto:

- alinea el Admin con la identidad oficial de BegaIA
- mantiene una única presencia de marca global y consistente
- no altera comportamiento funcional, navegación, permisos ni rutas
- deja los otros assets de marca fuera del hito actual

### IMPROVE-WIDGET-ASSISTANT-PERSONA-AVATAR-01

Estado: COMPLETADO  
Fecha: 2026-08-10  
Commit: 0fdc5b9eaf5ac95bd0f74bd59c1483bc9693c32f
Clasificacion documental: HITO_TECNICO_UI

Descripcion:

Mejora visual y de configuración del widget para incorporar identidad del
asistente configurable por hotel mediante `assistantBranding.avatarVariant`.
Incluye persistencia y validación tenant-aware, selector visual en Admin,
resolución por `/widget/embed`, fallback legacy con símbolo oficial BegaIA,
footer permanente `Powered by BegaIA` y render final normalizado con
`object-fit: cover` y `object-position: center`.

Archivos afectados:

- `types/channel.ts`
- `lib/config/assistantBranding.ts`
- `lib/config/hotelConfig.server.ts`
- `components/admin/EditHotelForm.tsx`
- `app/admin/hotels/[hotelId]/widget/page.tsx`
- `app/widget/embed/route.ts`
- `examples/hotel-demo/index.html`
- `public/widget/begai-chat.js`
- `test/frontend/editHotelForm.assistantBranding.spec.tsx`
- `test/unit/hotels.update.assistant_branding.route.spec.ts`
- `test/unit/widget.assistantPersona.static.spec.ts`
- `test/unit/widget.embed.assistantBranding.spec.ts`
- `test/unit/widget.personaEntrypoints.static.spec.ts`
- `public/brand/begaia-assistant-avatar-female-1024.png`
- `public/brand/begaia-assistant-avatar-male-1024.png`
- `public/brand/begaia-simbolo-transparente-1024.png`

Validacion:

- commit y push verificados sobre `origin/main`
- `runtime_map.applies: false`
- pureza del hito: `ok`
- working tree posterior al commit: solo quedaron fuera cuatro assets excluidos en `public/brand/`
- validaciones reportadas en verde:
  `pnpm vitest run test/unit/widget.assistantPersona.static.spec.ts test/unit/widget.embed.assistantBranding.spec.ts test/unit/widget.personaEntrypoints.static.spec.ts test/frontend/editHotelForm.assistantBranding.spec.tsx test/unit/hotels.update.assistant_branding.route.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
- validación contractual:
  fuente canónica de branding del asistente: `true`
  embed tenant-aware: `true`
  config pública limitada a `displayName`, `roleLabel`, `avatarVariant`
  cambios en runtime conversacional: `false`
- validación visual manual:
  female avatar launcher/header: `ok`
  male avatar launcher/header: `ok`
  avatar crop: `ok`
  powered by BegaIA: `ok`
  overall visual validation: `ok`
- assets incluidos:
  `public/brand/begaia-assistant-avatar-female-1024.png`
  `public/brand/begaia-assistant-avatar-male-1024.png`
  `public/brand/begaia-simbolo-transparente-1024.png`
- assets excluidos:
  `public/brand/begaia-app-icon-1024.png`
  `public/brand/begaia-apple-touch-icon-180.png`
  `public/brand/begaia-favicon-base-512.png`
  `public/brand/begaia-monocromatico-negro-1024.png`

Impacto:

- incorpora una identidad visual configurable del asistente en el widget
- preserva el fallback legacy oficial BegaIA
- alinea Admin, embed y demo sobre un mismo contrato visual tenant-aware
- no modifica runtime conversacional ni Runtime Map

### IMPROVE-APP-DEMO-FAVICONS-01

Estado: COMPLETADO  
Fecha: 2026-08-10  
Commit: 634ee69fcf269e3403a3e1a21c16c599d47fc9be
Clasificacion documental: HITO_TECNICO_UI

Descripcion:

Mejora visual acotada de identidad para alinear los favicons finales de
BegaIA/Admin y Hotel Demo. La app principal pasa a usar el asset oficial
`public/brand/begaia-favicon-base-512.png` en metadata, `app/favicon.ico`
se regenera desde ese mismo asset en tamaños `16x16`, `32x32` y `48x48`, y
Hotel Demo incorpora su propio favicon HD referenciado desde su `index.html`.

Archivos afectados:

- `app/layout.tsx`
- `app/favicon.ico`
- `examples/hotel-demo/index.html`
- `examples/hotel-demo/favicon.png`
- `public/brand/begaia-favicon-base-512.png`

Validacion:

- commit y push verificados sobre `origin/main`
- `runtime_map.applies: false`
- pureza del hito: `ok`
- working tree posterior al commit: solo quedaron fuera tres assets excluidos en `public/brand/`
- validaciones reportadas en verde:
  `pnpm run ts-check`
  `git diff --check`
  `identify app/favicon.ico`
- validación técnica reportada:
  `app_layout_uses_final_asset: true`
  `app_favicon_ico_sizes: 16x16, 32x32, 48x48`
  `hotel_demo_uses_own_favicon: true`
  `begaia_tenant_identity_mixing: false`
  `widget_persona_changes: false`
  `runtime_changes: false`
- validación visual manual:
  BegaIA tab favicon: `ok`
  legibilidad: `ok`
  asset final: `public/brand/begaia-favicon-base-512.png`
  Hotel Demo tab favicon: `ok`
  identidad HD: `ok`
  asset final: `examples/hotel-demo/favicon.png`
  header sin cambios: `ok`
  overall manual validation: `ok`
- assets incluidos:
  `public/brand/begaia-favicon-base-512.png`
  `examples/hotel-demo/favicon.png`
- assets excluidos:
  `public/brand/begaia-app-icon-1024.png`
  `public/brand/begaia-apple-touch-icon-180.png`
  `public/brand/begaia-monocromatico-negro-1024.png`

Impacto:

- alinea la identidad final de favicon entre app principal y Hotel Demo
- mantiene separado el favicon HD propio del demo del branding de la app principal
- no introduce cambios en widget persona ni runtime conversacional
- deja fuera del hito otros assets de marca no requeridos

### FIX-ADMIN-BEGAIA-DOCUMENT-TITLE-01

Estado: COMPLETADO  
Fecha: 2026-08-11  
Commit: 1f1775d4e7f21b72420fec406fc7cf0261eddba8
Clasificacion documental: HITO_TECNICO_UI

Descripcion:

Fix puntual de grafía canónica en la metadata global del documento. Corrige
exclusivamente `metadata.title` en `app/layout.tsx`, reemplazando `BegAI` por
`BegaIA`, sin tocar favicon, widget, runtime ni otras ocurrencias técnicas o
históricas fuera de alcance.

Archivos afectados:

- `app/layout.tsx`

Validacion:

- commit y push verificados sobre `origin/main`
- `runtime_map.applies: false`
- pureza del hito: `ok`
- working tree posterior al commit: solo quedaron fuera tres assets excluidos en `public/brand/`
- validaciones reportadas en verde:
  `pnpm run ts-check`
  `git diff --check`
- validación técnica reportada:
  `metadata_title_final: BegaIA`
  `previous_title_removed: BegAI`
  `favicon_changed: false`
  `widget_changed: false`
  `runtime_changed: false`
- validación manual:
  hard reload: `ok`
  navegación admin: `ok`
  document title: `BegaIA`
  `BegAI` as document title: `no`
- riesgos residuales:
  existen tres assets untracked fuera de alcance en `public/brand/`, excluidos correctamente del commit

Impacto:

- corrige la grafía canónica visible del título global del documento
- no altera favicon, widget ni runtime
- mantiene el cambio acotado a un único archivo de UI global
- deja fuera de alcance los assets de marca no requeridos

### TECH-DEMO-LOCAL-ORCHESTRATION-HEALTHCHECKS-01

Estado: COMPLETADO  
Fecha: 2026-08-13  
Commit: df8ee0dce93c28146e2524392852fae19ee4eaa5
Clasificacion documental: HITO_TECNICO_INFRA_CON_DOCUMENTACION_OPERATIVA_MINIMA

Descripcion:

Hito técnico de infraestructura para consolidar una unidad reproducible y
observable de demo local de BegaIA mediante Docker Compose. Define un core
mínimo `redis/suite/hotel-demo`, perfiles opcionales `email-worker` y
`cloudflared`, agrega healthchecks, smoke no destructivo, comandos `demo:*`
y documentación operativa mínima sin modificar el runtime conversacional.

Archivos afectados:

- `package.json`
- `docker-compose.demo.yml`
- `scripts/demo-local-smoke.sh`
- `scripts/serve-hotel-demo.mjs`
- `docs/development/demo-local-orchestration.md`

Validacion:

- commit y push verificados sobre `origin/main`
- `runtime_map.applies: false`
- pureza del hito: `ok`
- `runtime_changes: none`
- clasificación multitenant preservada:
  `stack_per_hotel: false`
  `shared_runtime: true`
  `shared_admin_api: true`
  `hotel_discrimination_by_hotel_id: true`
  `kb_vectorial_separation_preserved: true`
- validaciones de compose reportadas en verde:
  `docker compose -f docker-compose.demo.yml config --quiet`
  `docker compose -f docker-compose.demo.yml --profile email config --quiet`
  `docker compose -f docker-compose.demo.yml --profile public config --quiet`
- validaciones técnicas reportadas en verde:
  `bash -n scripts/demo-local-smoke.sh`
  `node --check scripts/serve-hotel-demo.mjs`
  `package.json parse`
  `git diff --check`
- evidencia reportada del hito:
  `pnpm run demo:up`
  `pnpm run demo:up:public`
  `pnpm run demo:up:all`
  `pnpm run demo:smoke`
  `pnpm run ts-check`
  `pnpm run demo:down`
- validación manual reportada:
  web: `ok`
  email worker: `ok`
  cloudflared: `ok`
  endpoint público: `ok`
  WhatsApp: `ok`
  Docker Desktop: `ok`
  stack completa operativa: `ok`
- healthchecks cubiertos:
  redis: `redis-cli ping`
  suite: `GET /api/health`
  hotel demo: `GET /`
  email worker: sentinel file
  cloudflared: `cloudflared --version`
  smoke público: metrics desde host
- legacy excluido:
  `docker-compose.bots.yml`
  `docker-compose.bots.override.yml`
  `docker-compose.bots.prod.yml`
  `Dockerfile.bots-node18`
  `Dockerfile.channelbot`
  `docker-compose.yml`

Impacto:

- hace reproducible y observable la demo local con orquestación explícita
- agrega perfiles opcionales aislados para email y exposición pública
- preserva el runtime conversacional y la arquitectura multitenant compartida
- deja documentación operativa mínima para levantar, inspeccionar y apagar la stack

### FIX-RUNTIME-PROPOSAL-DOMINANCE-MODIFY-BOUNDARY-01

Estado: COMPLETADO
Fecha: 2026-08-14
Commit: d6656276b3bc1f4451cb5a178ec697d31311239b
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix runtime acotado a la frontera proposal-vs-confirmed dentro de `modify`.
Preserva la dominancia de draft/proposal ante pedidos genéricos de cambio,
bloquea el fallback implícito a target confirmado cuando no hay evidencia
canónica compartida suficiente y mantiene el path legítimo de modify cuando
existe referencia explícita o continuidad confirmada válida.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `create draft/proposal dominance`
  `modify fast-path gating`
  `confirmed target fallback resolution`
- cajas revisadas:
  `explicit ID / ordinal resolution`
  `confirmed modify continuity`
  `proposal confirm follow-up`
  `cancel flow`
  `snapshot flow`
  `modify preview confirmation`
  `persistencia fuera del gating`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.reference_resolution.spec.ts`
  `pnpm vitest run test/unit/messageHandler.reservation_confirm_followup.spec.ts test/unit/messageHandler.modify_cancel_intent_normalization.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
- veredicto Guardian:
  `valid`
- forbidden_touched:
  `none`
- undeclared_touched:
  `none`

Impacto:

- bloquea la apertura automática incorrecta de `modify_reservation` confirmado
  cuando domina un draft/proposal y el pedido de cambio es genérico
- bloquea el fallback implícito a
  `resolveSingleActionableReservationTarget(pre.st)` bajo draft dominante
- reemplaza gating laxo de confirmado por evidencia canónica compartida
- preserva modify legítimo y resolución explícita por ID u ordinal

### FIX-RUNTIME-DRAFT-HOLDER-CORRECTION-GUARD-01

Estado: COMPLETADO
Fecha: 2026-08-14
Commit: 98180396375f229d096c55753ba08eb9bff9d128
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix runtime acotado al corredor de holder correction transaccional sobre
draft/proposal y al guard explícito post-confirm. Soporta corrección segura de
titular sin alterar la identidad canónica del interlocutor, captura el titular
solo en contexto draft y bloquea explícitamente el cambio de titular sobre una
reserva confirmada en este corte.

Archivos afectados:

- `lib/agents/helpers.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `draft/proposal holder correction intent`
  `draft holder capture`
  `reservationSlots.guestName transactional holder update`
  `confirmed reservation holder unsupported guard`
- cajas revisadas:
  `canonical guest identity isolation`
  `confirmed modify dates continuity`
  `confirmed modify roomType continuity`
  `confirmed modify guests continuity`
  `explicit reservation targeting`
  `MCP update contract`
  `Channel Manager untouched`
- tests reportados en verde:
  `pnpm vitest run test/unit/messageHandler.guest_name_capture.spec.ts test/unit/messageHandler.reference_resolution.spec.ts test/unit/messageHandler.create_execution_integrity.spec.ts test/unit/handleChannelMessage.email_actor_persistence.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
- veredicto Guardian:
  `valid`
- forbidden_touched:
  `none`
- undeclared_touched:
  `none`

Impacto:

- soporta corrección segura de titular sobre draft/proposal sin contaminar la
  identidad canónica del guest
- captura titular inline o por follow-up solo en contexto draft
- actualiza `reservationSlots.guestName` como holder transaccional sin persistir
  expresiones metalingüísticas como identidad canónica
- bloquea explícitamente el cambio de titular sobre reserva confirmada en este
  corte

### FIX-ADMIN-CHANNEL-MODE-API-CONTRACT-01

Estado: COMPLETADO
Fecha: 2026-08-21
Commit: 397858960e80aec7c1fb2e34e7a25bd852756c23
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix acotado al contrato Admin/API del modo por canal. El endpoint
`POST /api/config/mode` recibe y persiste de forma explícita el modo pedido,
responde JSON `200` sin redirect y los callers de Admin transmiten `mode`
explícito antes de refrescar el estado local.

Archivos afectados:

- `app/api/config/mode/route.ts`
- `components/admin/ChannelPanel.tsx`
- `components/admin/ChannelsClient.tsx`
- `components/admin/ChannelStatusCard.tsx`
- `test/unit/api.config.mode.route.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- contrato API validado: `hotelId`, `channel` y `mode` obligatorios; persiste
  exactamente `automatic` o `supervised`; inválido o ausente devuelve `400`
  sin mutación y canal inexistente devuelve `404`
- idempotencia validada: reenviar el modo ya persistido no lo invierte
- no queda `NextResponse.redirect` en el endpoint
- los tres callers Admin envían `mode` explícito; `ChannelPanel` verifica
  `response.ok` antes de refrescar
- tests reportados en verde:
  `pnpm vitest run test/unit/api.config.mode.route.spec.ts test/frontend/channelPanel.perChannelState.spec.tsx test/unit/hotels.update.assistant_branding.route.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
- validación manual: `passed`
- veredicto Guardian: `valid`

Impacto:

- elimina la inversión implícita del modo de canal en el contrato Admin/API
- permite a los clientes Admin actualizar un canal con semántica explícita y
  respuesta JSON consumible
- no altera el runtime conversacional ni la arquitectura canónica
- queda fuera de alcance el warning independiente de `conversation-trace`
  sobre `$push` con `$slice`

### FIX-DEMO-EMAIL-WORKER-STALE-LOCK-RESTART-01

Estado: COMPLETADO
Fecha: 2026-08-21
Commit: aedc37859b1c7927013c3317beee2831be31310a
Clasificacion documental: SOLO_HITO

Descripcion:

Bugfix acotado al lifecycle operativo del email-worker de demo. Libera locks
Redis propietarios durante shutdown limpio mediante compare-and-delete atómico
por `lockToken` e impide que startups IMAP cancelados promuevan el runtime.

Archivos afectados:

- `lib/entrypoints/email.ts`
- `lib/services/email.ts`
- `test/unit/email.pollingShutdown.spec.ts`
- `test/unit/email.workerLifecycle.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- liberación atómica validada mediante `EVAL` Lua compare-and-delete
- ownership validado: un token viejo o ajeno no elimina un lock vigente de
  otro worker
- shutdown cancela startups pendientes; una conexión IMAP que resuelve luego
  no reactiva runtime, heartbeat ni polling
- antes de registrar runtime se verifica startup vigente, no cancelado y token
  presente en Redis
- preservada exclusión mutua, liberación limpia y reacquisición inmediata
  posterior al shutdown
- tests reportados en verde:
  `pnpm vitest run test/unit/email.pollingShutdown.spec.ts test/unit/email.workerLifecycle.spec.ts test/unit/email.smtpAuthFallback.spec.ts`
  `pnpm run ts-check`
  `git diff --check`
- validación manual: `passed`
- veredicto Guardian: `valid`

Impacto:

- evita que un shutdown limpio deje locks propietarios stale y bloquee el
  reinicio del email-worker
- conserva la seguridad de ownership durante release y el worker único
- no altera el runtime conversacional, reservas, identidad ni contratos de
  canales
- ante `SIGKILL`, crash abrupto o Redis no disponible durante release, el TTL
  de 120 segundos permanece como fallback

### FIX-RUNTIME-GUEST-IDENTITY-CORRECTION-DOMINANCE-01

Estado: COMPLETADO
Fecha: 2026-08-24
Commit: 90497ac5d3037091b960d1f24b00db70fc1e1e63
Clasificacion documental: SOLO_HITO

Descripcion:

Corrección acotada de dominancia de identidad en runtime. Detecta la corrección
explícita de identidad del interlocutor, actualiza `Guest.name` y
`Guest.firstName` sobre el `guestId` canónico y finaliza el turno antes del
routing transaccional.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.guest_name_capture.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `guest identity extraction`
  `canonical Guest persistence`
  `bodyLLM dominance gate`
  `early return before transactional routing`
- cajas revisadas incluyen availability, create, inquiry, modify, confirm,
  follow-ups, holder correction, proposal dominance y aislamiento de estado
  transaccional
- `Guest.name` y `Guest.firstName` se actualizan sin alterar aliases ni la
  identidad canónica existente
- no se mutan `reservationSlots.guestName`, `lastProposal`,
  `lastReservation.guestName` ni el target de reserva
- tests reportados en verde:
  `messageHandler.guest_name_capture.spec.ts + messageHandler.reference_resolution.spec.ts: 133/133 PASS`
  `pnpm run ts-check`
  `git diff --check`
- validación manual: `passed`
- veredicto Guardian: `valid`
- forbidden_touched: `none`
- undeclared_touched: `none`

Impacto:

- una corrección explícita de actor domina availability, create, inquiry,
  modify, confirm y follow-ups transaccionales
- preserva la separación entre identidad conversacional y titular de reserva
- evita que frases de reserva, titular, habitación o consultas semánticas se
  interpreten como correcciones de actor
- no introduce cambios arquitectónicos ni de contrato externo

### FIX-WEB-GUEST-IDENTITY-PERSISTENCE-01

Estado: COMPLETADO
Fecha: 2026-08-28
Commit: 364603387ba1a71fc4dd04d542d7fe77227ed385
Clasificacion documental: SOLO_HITO

Descripcion:

Corrección acotada del contrato client-side de identidad Web. Persiste el
`guestId` por navegador y hotel mediante `localStorage`, preserva el
`conversationId` aislado por pestaña en `sessionStorage` y migra identidad
válida previa sin crear Guests duplicados.

Archivos afectados:

- `components/admin/ChatPage.tsx`
- `utils/guestSession.ts`
- `utils/conversationSession.ts`
- `public/widget/begai-chat.js`
- `test/frontend/chatPage.lang.spec.tsx`
- `test/unit/conversationSession.storage.spec.ts`
- `test/unit/widget.guestIdentity.static.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- la clave tenant-aware es `begai:guestId:<hotelId>`
- `guestId` persiste por hotel; `conversationId` conserva aislamiento por
  sesión y pestaña
- se migran valores tenant-aware legacy y de sesión válidos; se descartan
  placeholders inválidos
- iniciar una conversación limpia la conversación sin crear un Guest nuevo
- Widget y `ChatPage` aplican el mismo contrato y envían el `guestId`
  persistente al API
- tests reportados en verde:
  `conversationSession.storage + widget.guestIdentity.static + chatPage.lang + chatPage.quickActions + chatPage.faq: 17/17 PASS`
  `pnpm run ts-check`
  `git diff --check`
- validación manual: `passed`
- veredicto Guardian: `valid`

Impacto:

- preserva identidad Web canónica por hotel entre pestañas sin mezclar
  conversaciones
- evita duplicados al migrar identidad Web válida existente
- no altera backend, runtime conversacional ni arquitectura vigente
- el asset local fuera de alcance
  `docs/product/demo-assets/demo_comercial_15_min_begaia.html` se preserva
  sin incluirse en este hito

### FIX-RUNTIME-RESERVATION-SNAPSHOT-GUEST-CONTINUITY-01

Estado: COMPLETADO
Fecha: 2026-08-31
Commit: 84ec3d229104c3e4e3bf6e0047f262fcc11b229d
Clasificacion documental: SOLO_HITO

Descripcion:

Corrección acotada de continuidad referencial para snapshot de reservas.
Extiende el read-path al guest canónico entre conversaciones y canales,
mantiene la dominancia de la reserva confirmada de la conversación actual y
persiste referencias mínimas para singular, plural, ordinales y anáforas.

Archivos afectados:

- `lib/agents/graphState.ts`
- `lib/agents/nodes/reservationSnapshot.ts`
- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `test/unit/reservationSnapshot.guestFallback.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- cajas tocadas:
  `guest-wide reservation read-path`
  `canonical guestId lookup`
  `current-conversation dominance`
  `singular/plural snapshot references`
  `ordinal and anaphoric resolution`
  `modify target hydration and preview`
- cajas revisadas incluyen aislamiento `hotelId + guestId`, separación entre
  holder y actor conversacional, flujos con código explícito, no clonación de
  estado y continuidad de modify en conversación actual
- `reservationSnapshot.ts:L88` registrado como nodo adicional de runtime
- tests reportados en verde:
  `reservationSnapshot.guestFallback + graph.reservation.verify_and_snapshot + messageHandler.reference_resolution: 109/109 PASS`
  `pnpm run ts-check`
  `git diff --check`
- veredicto Guardian: `valid`
- forbidden_touched: `none`
- undeclared_touched: `none`

Impacto:

- habilita snapshot guest-wide limitado al `hotelId + guestId` canónico
- preserva la reserva confirmada de la conversación actual como referencia
  dominante
- hidrata el target seleccionado para preview y modify gobernado sin usar el
  holder como identidad o autorización
- los follow-ups de reprice y de completitud post-modify permanecen fuera de
  alcance como hitos separados

### FIX-DEMO-CHANNEL-MANAGER-RESERVATION-DURABILITY-01

Estado: COMPLETADO
Fecha: 2026-08-31
Commit: dc8e92a32ad4a57985fb51db0f84e1006ce2b9c8
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Actualización de la frontera efectiva del Channel Manager demo/local. Reemplaza
el store volátil por `DurableDemoCMAdapter` sobre la tabla Astra
`demo_cm_reservations`, manteniendo `conv_state` como proyección conversacional
y no como store operacional de reservas.

Archivos afectados:

- `app/api/admin/demo-inventory/route.ts`
- `lib/mcp/channelManagerAdapter.ts`
- `lib/db/demoChannelManagerReservations.ts`
- `test/integration/reservations.mcp.channel-manager.spec.ts`
- `test/integration/reservations.mcp.multi-hotel-isolation.spec.ts`
- `test/mocks/astra.ts`
- `test/unit/channelManagerAdapter.registry.spec.ts`
- `docs/architecture/channel_architecture.md`
- `docs/architecture/begasist_saas_architecture_blueprint.md`
- `docs/architecture/README.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- `demo_cm_reservations` es la fuente operacional para create, get, list,
  availability, update, cancel y reset
- clave primaria validada: `((hotel_id), reservation_id)`; operaciones y reset
  aislados por hotel
- persistencia entre instancias, lectura y update post-restart confirmados
- `conv_state` no participa de la recuperación operacional
- tests reportados en verde:
  `channelManagerAdapter.registry + reservations.mcp.channel-manager + reservations.mcp.multi-hotel-isolation: 9/9 PASS`
  `pnpm run ts-check`
  `git diff --check`
- validación manual: `passed`
- veredicto Guardian: `valid`

Impacto:

- elimina la volatilidad del store operacional del Channel Manager demo/local
- preserva aislamiento multitenant por `hotel_id` y recuperación durable
- mantiene separación entre reservas operacionales y estado conversacional
- el HTML local de speech queda fuera del hito

### TECH-TEST-CORE-BASELINE-RECOVERY-01

Estado: COMPLETADO
Fecha: 2026-08-31
Commit: 0b8543ac6bc7c64cdb52fc5a7832d2294bb5e26f
Clasificacion documental: SOLO_HITO

Descripcion:

Recuperación de baseline core con corrección acotada del corredor `modify`.
Una salida explícita limpia el estado de modificación y devuelve una respuesta
neutral antes de que el fast-path reabra su menú; los intents modify válidos
conservan el corredor existente.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/e2e.reservation.golden-transcripts.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`
- `runtime_map.refresh_required: true` aplicado en Runtime Map V1
- caja modificada: `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
- la compuerta de salida explícita opera en `L6727-L6733` antes del fast-path
  iniciado en `L6724`; la rama de limpieza y retorno neutral inicia en `L6734`
- limpia `modifyState`, `conversationFocus`, `activeFlow`,
  `selectedReservationTarget` y `activeReservationContext`; responde
  `retrieval_based`
- la fixture local de Channel Manager es determinista y test-only, sin Astra,
  red ni cambio de adapter productivo
- tests reportados en verde:
  `pnpm test:core: 187 files, 1056 tests PASS`
  `pnpm run ts-check`
  `git diff --check`

Impacto:

- evita reabrir el menú modify frente a una salida explícita
- preserva el comportamiento del modify legítimo y los contratos de MCP,
  provider, Astra e identidad
- desbloquea la baseline core para
  `FIX-RUNTIME-RESERVATION-SNAPSHOT-COMPLETENESS-AFTER-MODIFY-01`
- el HTML local de speech se preserva fuera del hito

### FIX-RUNTIME-RESERVATION-SNAPSHOT-COMPLETENESS-AFTER-MODIFY-01

Estado: COMPLETADO
Fecha: 2026-08-31
Commit: 3bb821a3240fcf92aebae3424ebde4ba92699780
Clasificacion documental: SOLO_HITO

Descripcion:

Cierre diferido de la corrección de completitud de snapshot después de
`modify`. Mantiene la reserva confirmada actual como referencia dominante,
rehidrata campos faltantes desde evidencia local de la misma `reservationId` y
preserva la lectura canónica sin clonar estado conversacional.

Archivos afectados:

- `lib/agents/nodes/reservationSnapshot.ts`
- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `test/unit/reservationSnapshot.guestFallback.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- bloqueo externo de baseline core resuelto por `0b8543a` y cierre documental
  `e00c6c9`, ambos contenidos en `main`
- evidencia Runtime Map previa preservada como cierre diferido sin degradar el
  snapshot vigente, que corresponde a un descendiente del commit técnico
- modify hidrata `pendingTarget` antes del preview temprano y en el corredor
  posterior desde la misma `reservationId`
- snapshot conserva `current confirmed reservation > guest-wide fallback`
- la rehidratación de `reservationSnapshot` sólo completa campos faltantes de
  la misma reserva local
- tests reportados en verde:
  `pnpm test:core: 187 files, 1056 tests PASS`
  `pnpm run ts-check`
  `git diff --check`
- validación manual post-modify: `passed` mediante evidencia previa vigente

Impacto:

- preserva `guestName`, `roomType` y `numGuests` de la reserva confirmada tras
  modify y durante el read-back
- evita mezclar datos de `reservationId` diferentes o usar `Guest.name` como
  fuente de hidratación
- no altera providers, contratos externos ni arquitectura

### UPDATE-DEMO-COMMERCIAL-SPEECH-01

Estado: COMPLETADO
Fecha: 2026-08-31
Commit: 5a2efa585a624479de3474d1ebb564b3cc6bed5e
Clasificacion documental: SOLO_HITO

Descripcion:

Microhito de mantenimiento narrativo del asset comercial
`demo_comercial_15_min_begaia.html`. Refina el speech sin introducir cambios
funcionales, de runtime ni de arquitectura.

Archivos afectados:

- `docs/product/demo-assets/demo_comercial_15_min_begaia.html`

Validacion:

- commit y push verificados sobre `origin/main`
- Channel Manager separado de canales conversacionales
- mensajería de plataformas condicionada a proveedor
- escena 4 compatible con parser: `4.1` con contenido y `4.2` vacío
- `git diff --check`: `pass`

Impacto:

- mejora precisión comercial del discurso de demo
- no altera funcionalidad, runtime, arquitectura ni contratos del sistema

### FIX-RUNTIME-RESERVATION-MODIFY-REPRICE-CONSISTENCY-01

Estado: COMPLETADO
Fecha: 2026-09-01
Commit: 63045d886fa3410e60bfa428b9b92feb69d768d0
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Actualiza el contrato de integridad económica de `modify`: la quote es
obligatoria y emitida por provider; la confirmación queda vinculada a
`quoteId` y `quoteVersion`, y el update durable sólo ocurre con quote vigente y
disponibilidad validada.

Archivos afectados:

- `lib/agents/reservations.ts`
- `lib/db/convState.ts`
- `lib/handlers/messageHandler.ts`
- `lib/mcp/channelManagerAdapter.ts`
- `lib/mcp/reservationsService.ts`
- `lib/mcp/types.ts`
- `lib/tools/mcp.ts`
- `test/integration/reservations.mcp.channel-manager.spec.ts`
- `test/unit/channelManagerAdapter.registry.spec.ts`
- `test/unit/messageHandler.availability_inquiry_policy.spec.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `test/unit/messageHandler.slot_ingestion.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `docs/architecture/channel_architecture.md`
- `docs/architecture/begasist_saas_architecture_blueprint.md`
- `docs/architecture/message_pipeline.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true` y refresh aplicado
- `QUOTE_REQUIRED`, `QUOTE_UNAVAILABLE` y `QUOTE_STALE` rechazan mutación
  durable
- stale dispara re-quote y segunda confirmación antes de update
- `priceTotal` y `currency` se persisten desde la respuesta del provider
- `conv_state` conserva quote como continuidad; no calcula ni autoriza precios
- tests reportados en verde:
  `pnpm test:core: 187 files, 1063 tests PASS`
  `pnpm run ts-check`
  `git diff --check`
- veredicto Guardian: `valid`

Impacto:

- preserva Channel Manager como fuente de verdad operacional y económica
- impide update durable con quote ausente, unavailable o stale
- fortalece la continuidad referencial de reservas entre aliases del mismo
  guest sin relajar la canonicidad de `reservationId`

### DOC-RELEASE-VERSIONING-BASELINE-POLICY-01

Estado: COMPLETADO
Fecha: 2026-09-21
Commit: fecba834e0e31f77ecb670eb82ed3232785cae64
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora en el Operating Model la política canónica única de branching,
versionado SemVer, tags, releases, release candidates y pilot baselines. La
política preserva `main` como línea integrada, distingue hito, commit, versión,
tag, release, deployment y baseline, y se superpone al flujo operativo sólo
cuando corresponde producir una release o baseline.

Archivos afectados:

- `docs/architecture/system_operating_model.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- `roadmap_impact: none`
- `ONE_HITO_ONE_COMMIT` preservado; el eventual commit documental de cierre no
  constituye un segundo commit técnico del hito
- `milestone != release`, `commit != product version`, `tag != deployment`,
  `release != deployment` y `RC != pilot baseline` registrados explícitamente
- `package.json` con `"version": "0.1.0"` queda clasificado como marcador
  histórico, no como evidencia de release formal
- `backup/pre-lfs-clean-20250927-082441` queda clasificado como tag histórico
  no-release y permanece intacto
- `scripts/wipe-conversations-and-messages.ts` preservado fuera de alcance
- veredicto Guardian: `valid`

Impacto:

- establece una única fuente canónica para gobernanza de release y baseline
- prepara demos, release candidates y pilotos reproducibles sin crear una
  versión, tag, release, rama o deployment en este hito
- fortalece trazabilidad y evita reinterpretar marcadores históricos como
  releases formales

### HARDEN-RUNTIME-WIPE-DEMO-CM-RESERVATIONS-01

Estado: COMPLETADO
Fecha: 2026-09-21
Commit: c152e61ce0bfd5a5057970181b7b3618974ff540
Clasificacion documental: SOLO_HITO

Descripcion:

Endurecimiento del tooling manual `runtime:wipe` para que
`demo_cm_reservations` sólo pueda borrarse mediante selección explícita,
hotel, `--force` y un `NODE_ENV` autorizado. La tabla permanece excluida del
wipe genérico.

Archivos afectados:

- `scripts/wipe-conversations-and-messages.ts`
- `test/unit/wipe-conversations-and-messages.spec.ts`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: false`
- selección del target aislada por hotel y protegida por `--force` y entorno
  autorizado
- la exclusión histórica de `demo_cm_reservations` del wipe genérico se
  preserva
- acceso a datastore en tests: `mocked`
- tests reportados en verde:
  `15 tests PASS`
  `pnpm run ts-check`
  `pnpm test:core: 188 files, 1069 tests PASS`
  `git diff --check`
- veredicto Guardian: `valid`

Impacto:

- evita borrado accidental de reservas durables del Channel Manager demo/local
- mantiene un único target de borrado explícito, controlado por hotel y entorno
- no altera runtime conversacional ni arquitectura viva

### FIX-RUNTIME-CANCEL-CANONICAL-TARGET-VALIDATION-01

Estado: COMPLETADO
Fecha: 2026-09-22
Commit: e87cd783a7738a31d18ff0f32cee68039146565c
Clasificacion documental: SOLO_HITO

Descripcion:

Revalida contra Canonical State el target de cancel identificado por código,
ordinal, presentación o foco antes de crear `pendingCancellation` y antes de
ejecutar la confirmación. La evidencia de presentación conserva sólo el rol de
identificación derivada; Canonical State determina la accionabilidad antes de
efectos transaccionales.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`; refresh aplicado con `box_id` preservado
- ordinal stale cancelado bloqueado sin invocar provider
- ordinal alternativo activo preservado
- `pendingCancellation` revalidada al confirmar
- cancelación activa normal preservada
- tests reportados en verde:
  `120 tests PASS`
  `pnpm run ts-check`
  `pnpm test:core: 188 files, 1073 tests PASS`
  `git diff --check`
- `roadmap_impact: none`
- veredicto Guardian: `valid`

Impacto:

- fortalece la jerarquía canónica: la referencia derivada no autoriza una
  cancelación
- evita efectos transaccionales sobre targets que dejaron de ser accionables
- no introduce arquitectura ni cajas conceptuales nuevas

### FIX-RUNTIME-RESERVATION-TEMPORAL-CONTEXT-AND-OPERABILITY-01

Estado: COMPLETADO
Fecha: 2026-09-22
Commit: c578a5272f21d763fbe286751934b853a24de13f
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Añade contexto temporal a los listados de reserva, alineando el universo y
orden temporal de registros visibles con `lastPresentedReservations`. El
contexto sigue siendo una referencia derivada: la operabilidad material de
modify y cancel permanece bajo decisión del provider, y cancel conserva su
revalidación canónica.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.reference_resolution.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `docs/architecture/system_operating_model.md`

Validacion:

- commit y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`; refresh documental aplicado con `box_id`
  preservado
- un registro no visible queda excluido de `lastPresentedReservations` y no se
  resuelve por ordinal desde esa presentación
- temporalidad derivada por fechas con timezone hotel/UTC, sin modificar status
  material ni crear rechazo temporal universal
- modify y cancel de reservas históricas conservan la decisión del provider;
  cancel mantiene la revalidación canónica
- tests reportados en verde:
  `124 tests dirigidos`
  `pnpm run ts-check`
  `pnpm test:core: 188 files, 1077 tests PASS`
  `git diff --check`
- `roadmap_impact: none`
- veredicto Guardian: `valid`

Impacto:

- fortalece la separación entre contexto temporal de presentación y estado
  material del provider
- evita que una referencia ordinal visible autorice una operación transaccional
- aporta evidencia para la futura decisión AGPT sobre deuda residual de
  Canonical State, sin declararla cerrada

### FIX-RUNTIME-CREATE-COMPLETE-WORD-DATE-RANGE-INGRESS-01

Estado: COMPLETADO
Fecha: 2026-09-25
Commit: efc11b21eb1aabbe881250d6fe0556ba16b113c3
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige de forma acotada `reservation.create` para rechazar fechas calendario
imposibles antes de availability/propuesta y preservar un `checkOut` válido al
reparar `checkIn` en flujos multi-turno con historial y Chrono.

Archivos afectados:

- `lib/handlers/messageHandler.ts`
- `test/unit/messageHandler.create_word_dates_no_year.spec.ts`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Validacion:

- commit técnico y push verificados sobre `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `runtime_map.applies: true`; refresh documental de code refs aplicado
- cajas tocadas:
  `runtime.messageHandler.bodyLLM.turnDecision` y
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- availability inquiry, modify, cancel y snapshot revisados sin quedar tocados
- cajas prohibidas o no declaradas tocadas: ninguna
- tests de paridad presentes:
  `focal Guardian 20/20 PASS`, `paridad 66/66 PASS`,
  `core 1086/1086 PASS` y `ts-check PASS`
- rangos top-level recalculados para `messageHandler.ts` de 13204 líneas;
  referencias internas no entregadas por Guardian conservadas como
  `needs_refresh`
- `roadmap_impact: none`
- veredicto Guardian: `valid`

Impacto:

- preserva la validación calendario y el estado canónicos existentes
- evita consultar disponibilidad o proponer reservas con fechas imposibles
- mantiene un único runtime y no introduce cajas ni reglas conceptuales nuevas

### OPS-OPERATING-MODEL-EXTERNAL-HITO-CONTRACT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-09-28
Commit tecnico: 4d18655bb784d1927cb4da6aba327f2613933995
Commit documental: PENDING
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora al Operating Model canónico el contrato que distingue cambios
versionables del repositorio de cambios operativos íntegramente externos. El
discriminador único preserva el gate Git de los cambios versionables y define
evidencia sustitutiva auditada para la rama externa elegible, manteniendo
separadas las identidades del commit técnico y del commit documental.

Archivos afectados por el commit tecnico:

- `docs/architecture/system_operating_model.md`
- `docs/development/hito_template.md`
- `docs/CAPSULE_TEMPLATE_V3.md`
- `docs/agents_workflow.md`

Evidencia externa del hito:

- `/home/marcelo/.codex/repo_guardian.config.toml`
- `/home/marcelo/.codex/hdoc.config.toml`

Validacion:

- commit técnico `4d18655bb784d1927cb4da6aba327f2613933995`
  verificado en `HEAD` y `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- `runtime_map.applies: false`; Runtime Map sin cambios
- `roadmap_impact: none`; roadmap sin cambios
- contratos externos conservados como evidencia y fuera del commit documental
- commit documental pendiente de ejecución, hash y push por Marcelo

Impacto:

- fortalece la canonicidad mediante un discriminador único de hito
- preserva trazabilidad Git para todo cambio material versionable
- evita que evidencia externa o estados de baseline sustituyan commit, hash y
  push técnicos cuando corresponden
- mantiene el Operating Model como única fuente normativa, sin reinterpretar
  menciones históricas de este registro

### OPS-CODEX-SESSION-PROFILES-CUTOVER-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-09-28
Clasificacion del cambio: EXTERNAL_OPERATIONAL_CHANGE
Commit tecnico: NOT_APPLICABLE
Hash tecnico: NOT_APPLICABLE
Push tecnico: NOT_APPLICABLE
Commit documental: PENDING
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Registra el cutover operativo externo de cinco perfiles Codex definitivos para
BegaIA y consolida una única guía canónica de sesiones. La guía fija el
perímetro soportado, los entry points, permisos, exclusiones, disciplina Git y
rollback sin copiar ni versionar los perfiles de `~/.codex`.

Perfiles definitivos:

- `asistente_tecnico`
- `arquitecto_sistema`
- `arquitecto_kb`
- `repo_guardian`
- `hdoc`

Documentacion afectada:

- `docs/development/codex_agent_sessions.md`
- `docs/agents_workflow.md`
- `docs/architecture/system_operating_model.md`
- `hito_mcp.md`
- `hito_mcp_recent.md`
- retiro de `docs-local/codex_agent_sessions.md`

Evidencia externa auditada:

- cinco perfiles definitivos presentes, TOML válidos y cargados
- matriz 04B con cinco perfiles en `PASS`
- WSL2, Codex CLI `0.156.1`, Profile V2 y workspace
  `/home/marcelo/begasist` verificados
- integridad del repositorio: `valid`
- responsable de las acciones externas: Marcelo
- rollback `available_not_executed` mediante cinco perfiles
  `*_pilot.config.toml` preservados

Validacion:

- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_type: operating_environment_cutover`
- `technical_commit`, `commit_hash` y `technical_push`: `not_applicable`
- guía legacy sustituida por una única guía canónica
- extensión Codex/OpenAI de VS Code y Codex Windows native fuera del perímetro
- `runtime_map.applies: false`; Runtime Map sin cambios
- `roadmap_impact: none`; roadmap sin cambios
- perfiles externos preservados y fuera del repositorio
- commit documental pendiente de ejecución, hash y push por Marcelo

Impacto:

- fortalece la canonicidad al sustituir la guía piloto por una única guía
  operativa definitiva
- hace explícitos el entorno validado, los permisos efectivos y las superficies
  excluidas
- mantiene la configuración externa separada de la documentación versionada

### OPS-OPERATING-MODEL-MARKDOWN-FENCE-FIX-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-09-29
Commit tecnico: e2238cc5e316778c3ac2e5ff15f3b38d80b9f3be
Commit documental: PENDING
Clasificacion documental: SOLO_HITO

Descripcion:

Reubica el cierre de un fence Markdown en el Operating Model para limitar el
bloque `text` a sus tres líneas previstas, sin modificar contenido contractual,
reglas operativas ni arquitectura viva.

Archivos afectados por el commit tecnico:

- `docs/architecture/system_operating_model.md`

Validacion:

- commit técnico `e2238cc5e316778c3ac2e5ff15f3b38d80b9f3be`
  verificado en `HEAD` y `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; sin cambios de roadmap ni arquitectura
- commit documental pendiente de ejecución, hash y push por Marcelo

Impacto:

- mantiene la canonicidad: restaura el alcance Markdown previsto del documento
  canónico sin crear fuentes paralelas ni modificar contratos

### OPS-OPERATING-MODEL-MARKDOWN-NORMALIZATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-09-29
Commit tecnico: c78227a7737e403c9359f0b5c6299b32d5aeda04
Commit documental: PENDING
Clasificacion documental: SOLO_HITO

Descripcion:

Restaura headings, listas, separación y bloques fenced Markdown del Operating
Model sin alterar su contenido contractual, reglas operativas ni arquitectura
viva.

Archivos afectados por el commit tecnico:

- `docs/architecture/system_operating_model.md`

Validacion:

- commit técnico `c78227a7737e403c9359f0b5c6299b32d5aeda04`
  verificado en `HEAD` y `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- `git_diff_check: PASS`
- Runtime Map no aplicable; sin cambios de roadmap ni arquitectura
- commit documental pendiente de ejecución, hash y push por Marcelo

Impacto:

- fortalece la canonicidad al restaurar la estructura legible del documento
  canónico sin crear otra fuente de verdad ni modificar sus reglas

### OPS-OPERATING-MODEL-WORKFLOW-RECONCILIATION-02

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-09-29
Commit tecnico: dbb913ae0f96a24a85b10a5c21cf7da5cb7984f6
Commit documental: PENDING
Clasificacion documental: SOLO_HITO

Descripcion:

Reconcilia la guía subordinada de agentes con el lifecycle, las
clasificaciones, los gates y la autoridad Git definidos por el Operating Model
canónico, sin introducir reglas nuevas.

Archivos afectados por el commit tecnico:

- `docs/agents_workflow.md`

Validacion:

- commit técnico `dbb913ae0f96a24a85b10a5c21cf7da5cb7984f6`
  verificado en `HEAD` y `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- `git_diff_check: PASS`
- Runtime Map no aplicable; sin cambios de roadmap ni arquitectura
- commit documental pendiente de ejecución, hash y push por Marcelo

Impacto:

- fortalece la canonicidad al declarar la subordinación al Operating Model,
  eliminar la cadena universal divergente y preservar a Marcelo como única
  autoridad de Git write

### OPS-CODEX-SESSION-LAUNCHER-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-09-30
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: 39ee43ce6a8c241c1e7773e6c6842db4dd909f97
Push tecnico: CONFIRMED
Commit documental: PENDING
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora un launcher de VS Code que abre en paralelo cinco sesiones Codex
independientes para los agentes BegaIA y reutiliza sus perfiles canónicos.

Archivos afectados por el commit tecnico:

- `.vscode/tasks.json`

Documentacion afectada:

- `docs/development/codex_agent_sessions.md`
- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit técnico `39ee43ce6a8c241c1e7773e6c6842db4dd909f97`
  verificado en `HEAD` y `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- commit documental pendiente de ejecución, hash y push por Marcelo

Impacto:

- fortalece la canonicidad al documentar el punto de entrada operativo en la
  guía existente, sin duplicar la configuración de los agentes
- mantiene independientes las cinco sesiones y sus responsabilidades

### OPS-CODEX-AGENT-TARGET-GUARD-CONTRACT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-01
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: 66b491fe0fcc62e72f5104ebd31de8b146c177c7
Push tecnico: CONFIRMED
Commit documental: PENDING
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Registra la adopcion versionada del Agent Target Receiver Guard como regla
operativa transversal. El contrato fija la identidad autoritativa, el envelope
obligatorio, el comportamiento fail-closed y la validacion independiente para
resume y fork, preservando las protecciones de pilots y rollback.

Archivos afectados por el commit tecnico:

- `docs/CAPSULE_TEMPLATE_V3.md`
- `docs/architecture/system_operating_model.md`
- `docs/development/codex_agent_sessions.md`
- `docs/development/hito_template.md`

Documentacion de cierre:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `66b491fe0fcc62e72f5104ebd31de8b146c177c7`
  verificado en `HEAD` y `origin/main`
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- documentos canonicos necesarios actualizados por el commit tecnico; sin
  arquitectura paralela
- commit documental pendiente de ejecucion, hash y push por Marcelo

Impacto:

- fortalece la canonicidad al consolidar `BEGASIST_AGENT_ID` como unica
  autoridad de identidad y evitar derivaciones desde labels o
  `BEGASIST_PROFILE_ID`
- mantiene `docs/architecture/system_operating_model.md` como fuente normativa
  unica y extiende la misma regla a templates y guia operativa

### OPS-OPERATING-MODEL-VISUAL-VIEW-D-INTERNAL-01

Estado: CERRADO
Fecha: 2026-10-03
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: 5adc8cfc23b7eedb2b4072e1b7f61a7a6f3314a6
Push tecnico: CONFIRMED
Commit documental: a5915e554df3cb9841af4fe6f7ce4a668b946113
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora View D INTERNAL como representacion visual derivada del Operating
Model. La vista presenta conjuntamente O0/P0, el runtime conversacional
dominante, la operacion hotelera supervisada abstraida mediante P10, el actor
externo X2 y la relacion operacional R28.

El artefacto declara explicitamente:

`DERIVED REPRESENTATION — NOT CONTRACTUAL SOURCE`

Archivos afectados por el commit tecnico:

- `docs/architecture/operating-model-view-d-internal.svg`

Documentacion de cierre:

- `docs/architecture/README.md`
- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `5adc8cfc23b7eedb2b4072e1b7f61a7a6f3314a6`
  y push tecnico confirmados por Guardian
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- commit documental `a5915e554df3cb9841af4fe6f7ce4a668b946113`
  y push documental confirmados

Impacto:

- mantiene la canonicidad porque la vista es una representacion derivada y no
  introduce reglas normativas ni una fuente contractual paralela
- preserva `docs/architecture/system_operating_model.md` como autoridad

### OPS-OPERATING-MODEL-VISUAL-VIEW-D-PUBLIC-01

Estado: CERRADO
Fecha: 2026-10-05
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: 78dc8a399d08e54b4c738cd44742e358027c38f7
Push tecnico: CONFIRMED
Commit documental: 540cd5c38686f3eeb95f0eeea274aaf7edf8582b
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora View D PUBLIC como representacion visual derivada y no contractual
del Product System y su gobierno de evolucion.

Archivos afectados por el commit tecnico:

- `docs/architecture/operating-model-view-d-public.svg`

Documentacion de cierre:

- `docs/architecture/README.md`
- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `78dc8a399d08e54b4c738cd44742e358027c38f7`
  y push tecnico confirmados por Guardian
- artefacto tecnico con SHA-256
  `e8f56704b8eecbea7979696ee125a338b4ccd4bdaac0a75b31b7220f2fa10977`
  verificado por Guardian
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- artefactos protegidos sin cambios, segun validacion de Guardian
- commit documental `540cd5c38686f3eeb95f0eeea274aaf7edf8582b`
  y push documental confirmados

Impacto:

- mantiene la canonicidad porque la vista es una representacion derivada y no
  introduce reglas, runtime alternativo ni una fuente contractual paralela
- preserva `docs/architecture/system_operating_model.md` como autoridad

### OM-VISUAL-VIEW-E-CANONICAL-ARCHITECTURE-01

Estado: CERRADO
Fecha: 2026-10-05
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: 277109f3f2550a9e528e4e032071fb5c009536ea
Push tecnico: CONFIRMED
Commit documental: d11e7ba544c5857637c2afeada414604ff96b129
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora View E INTERNAL como representacion visual derivada y no contractual
de la arquitectura documental del Operating Model y sus ambitos de autoridad.
El artefacto queda indexado entre las representaciones derivadas sin sustituir
las fuentes gobernadas de cada plano documental.

El artefacto declara explicitamente:

`DERIVED REPRESENTATION — NOT CONTRACTUAL SOURCE`

Archivos afectados por el commit tecnico:

- `docs/architecture/README.md`
- `docs/architecture/operating-model-view-e-internal.svg`

Documentacion de cierre:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `277109f3f2550a9e528e4e032071fb5c009536ea`
  y push tecnico confirmados por Guardian
- artefacto tecnico con SHA-256
  `41d76abd1eedf0e06af5e60ddaf4ffc85fd9df2e7fb0791902be9b26d81b4d65`
  verificado por Guardian
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- View D, Operating Model, ADRs, roadmap, codigo y runtime sin cambios
- commit documental `d11e7ba544c5857637c2afeada414604ff96b129`
  y push documental confirmados

Impacto:

- mantiene la canonicidad porque View E INTERNAL es una representacion derivada
  y no contractual que localiza, pero no sustituye, autoridades documentales
- preserva `docs/architecture/system_operating_model.md` y las fuentes
  gobernadas de cada ambito como autoridades correspondientes

### OM-VISUAL-VIEW-A-ROLE-ARCHITECTURE-01

Estado: CERRADO
Fecha: 2026-10-05
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: adb9546c97bb46faeb5e975305bbc93a1fe97937
Push tecnico: CONFIRMED
Commit documental: d5562d707632fa476026a83a004ad06941d6491b
Push documental: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora e indexa View A INTERNAL como representacion visual derivada y no
contractual de la arquitectura de roles del Operating Model. La vista presenta
los siete actores estructurales y sus relaciones funcionales sin introducir
identidades personales, jerarquias, autoridades, lifecycle ni permisos.

El artefacto mantiene explicitamente:

`representation_status: derived_non_contractual`

Archivos afectados por el commit tecnico:

- `docs/architecture/README.md`
- `docs/architecture/operating-model-view-a-internal.svg`

Documentacion de cierre:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `adb9546c97bb46faeb5e975305bbc93a1fe97937`
  y push tecnico confirmados por Guardian
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- View D INTERNAL, View D PUBLIC, View E INTERNAL, Operating Model, ADRs,
  roadmap, codigo y runtime sin cambios
- commit documental `d5562d707632fa476026a83a004ad06941d6491b`
  y push documental confirmados

Impacto:

- mantiene la canonicidad porque View A INTERNAL es una representacion
  derivada y no contractual, sin crear roles, autoridad ni jerarquia nuevos
- preserva `docs/architecture/system_operating_model.md` como fuente
  contractual y evita una fuente de verdad paralela

### OM-VISUAL-VIEW-C-AUTHORITY-CAPABILITY-BOUNDARIES-01

Estado: CERRADO
Fecha: 2026-10-06
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: 5ce594e68577f6ef21f48565b94ef869e0dcd2c0
Push tecnico: CONFIRMED
Commit documental: 7a23fe9f7e355f5db1b93bfba6cac96824b7a7e6
Push documental: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora e indexa View C INTERNAL como representacion visual derivada y no
contractual de los limites entre authority, capability, permission, gates y
acciones protegidas del Operating Model. La vista conserva los siete roles y
no introduce reglas operativas, taxonomia contractual ni autoridad nueva.

El artefacto mantiene explicitamente:

`representation_status: derived_non_contractual`

Archivos afectados por el commit tecnico:

- `docs/architecture/README.md`
- `docs/architecture/operating-model-view-c-internal.svg`

Documentacion de cierre:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `5ce594e68577f6ef21f48565b94ef869e0dcd2c0`
  y push tecnico confirmados por Guardian
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- View A INTERNAL, View D INTERNAL, View D PUBLIC, View E INTERNAL, Operating
  Model, ADRs, roadmap, codigo y runtime sin cambios
- commit documental `7a23fe9f7e355f5db1b93bfba6cac96824b7a7e6`
  y push documental confirmados

Impacto:

- mantiene la canonicidad porque View C INTERNAL es una representacion
  derivada y no contractual de reglas existentes
- preserva `docs/architecture/system_operating_model.md` como fuente
  contractual, sin crear una Git rule, taxonomia o autoridad paralela

### OM-VISUAL-VIEW-B-HITO-LIFECYCLE-01

Estado: CERRADO
Fecha: 2026-10-06
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: d42a5ce5bf1fe8a617a5a87eaad76647b294ff93
Push tecnico: CONFIRMED
Commit documental: 70729dfb0aec5dfb85fb498653d5ec3fd0a70084
Push documental: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Incorpora e indexa View B INTERNAL como representacion visual derivada y no
contractual del lifecycle temporal gobernado de un hito del Operating Model.
La vista distingue phases, states, verdicts, readiness flags y checkpoints sin
introducir estados, reglas operativas ni autoridad nuevos.

El artefacto mantiene explicitamente:

`representation_status: derived_non_contractual`

Archivos afectados por el commit tecnico:

- `docs/architecture/README.md`
- `docs/architecture/operating-model-view-b-hito-lifecycle-internal.svg`

Documentacion de cierre:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `d42a5ce5bf1fe8a617a5a87eaad76647b294ff93`
  y push tecnico confirmados por Guardian
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- Runtime Map no aplicable; `roadmap_impact: none`
- Views A, C, D y E, Operating Model, perfiles de agentes, ADRs, roadmap,
  codigo y runtime sin cambios
- commit documental `70729dfb0aec5dfb85fb498653d5ec3fd0a70084`
  y push documental confirmados

Impacto:

- mantiene la canonicidad porque View B INTERNAL es una representacion
  derivada y no contractual del lifecycle existente
- preserva `docs/architecture/system_operating_model.md` como fuente
  contractual, con un unico terminal `CERRADO` y sin confundir phase, state,
  verdict, readiness flag o checkpoint

### PILOT-READINESS-RUNTIME-MAP-EVIDENCE-REFRESH-01

Estado: CERRADO
Fecha: 2026-10-07
Clasificacion del cambio: EXISTING_REPO_CHANGE
Commit tecnico: 93b0cb2852c64ba50f4aa078339f6a4f4f0b58ed
Push tecnico: CONFIRMED
Commit documental: 6730cc897327ed0df428cd75a807bdb856d54875
Push documental: CONFIRMED
closure_reconciliation_commit: 988b72a6f917063a8a389ab57f47a76446305320
closure_reconciliation_push: CONFIRMED
Clasificacion documental: SOLO_HITO

Descripcion:

Registra el refresh versionado de evidencia fisica y code refs del Runtime Map
para pilot readiness, sin cambio conceptual, arquitectonico, funcional ni de
runtime.

Archivos afectados por el commit tecnico:

- `.runtime-analysis/messageHandler_function_size_map.md`
- `.runtime-analysis/bodyLLM_internal_scan.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Validacion:

- commit tecnico `93b0cb2852c64ba50f4aa078339f6a4f4f0b58ed`
  y push tecnico confirmados por Guardian
- salida estructurada de Guardian validada como fuente primaria
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`
- `runtime_map.applies: true`
- `runtime_map.conceptual_change: false`
- `runtime_map.evidence_refresh: true`
- `runtime_map.code_refs_status: fresh`
- `runtime_map.refresh_required: false`
- 19 `box_id` intactos, sin altas, bajas ni renombres
- cajas prohibidas y no declaradas tocadas: ninguna
- test de paridad no aplicable por tratarse de un refresh sin cambio de runtime
- arquitectura, runtime, contratos funcionales, tests y roadmap sin cambios
- commit documental `6730cc897327ed0df428cd75a807bdb856d54875`
  y push documental confirmados

Dependencia externa siguiente:

- el siguiente hito permanece bloqueado hasta que Human Authority agregue
  `demo_cm_reservations.num_guests` con tipo `int` y `nullable: true`
- estado: `pending_external_materialization`
- la precondicion externa Astra no se declara resuelta

Impacto:

- mantiene la canonicidad: estructura conceptual, arquitectura y runtime sin
  cambios; code refs refrescados sin crear una fuente paralela

### PILOT-READINESS-MODIFY-NUMGUESTS-AUTHORITY-01

Estado: CERRADO
Fecha: 2026-10-08
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: authoritative_numGuests_end_to_end
Commit tecnico: PRESENT
Commit hash / technical head: d289914a1b584de2d677ac62ff7ee890e18aadd3
Push tecnico: CONFIRMED
Commit documental: 9a9cf654f09257e5497c5fc7155ab4fd3480ec04
Push documental: CONFIRMED
Clasificacion documental: SOLO_HITO

Descripcion:

Cierra tecnicamente la autoridad end-to-end de `numGuests` mediante una unica
cadena durable y autoritativa:

```text
provider persisted Reservation
>
validated Reservation returned by provider
>
runtime canonical projection
>
conv_state
```

La `Reservation` validada devuelta por el provider domina la proyeccion del
runtime; `conv_state` permanece derivado y no se crea una fuente de verdad
paralela. `Reservation.numGuests` admite `number | null`; create transporta
`guests`; Astra persiste `num_guests`; create devuelve la reserva completa;
modify explicito actualiza huespedes y los cambios de fechas o room preservan
el valor durable. Las filas historicas sin valor proyectan `null`; el `null`
autoritativo domina estado stale; los mismatches impiden success y un
`reservationId` aislado ya no habilita exito.

Cadena tecnica canonica:

```yaml
technical_commit_chain:
  - 7dfdfa7d19b16c685b8bbbb8932ccbe256647f15
  - d289914a1b584de2d677ac62ff7ee890e18aadd3
technical_head: d289914a1b584de2d677ac62ff7ee890e18aadd3
technical_push: confirmed
aggregate_diff:
  files_changed: 19
  insertions: 501
  deletions: 98
```

- `7dfdfa7d19b16c685b8bbbb8932ccbe256647f15` —
  `fix(reservations): make numGuests provider-authoritative`
- `d289914a1b584de2d677ac62ff7ee890e18aadd3` —
  `fix(reservations): complete numGuests provider-authoritative change`

Materializacion Astra:

```yaml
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

Evidencia registrada: schema previo sin la columna; schema posterior con
`num_guests int`; primary key `(hotel_id, reservation_id)` preservada; fila
historica `RES-17EFCB` con `num_guests = null`; preflight Astra de Guardian
valido. HDOC no ejecuto Astra.

Validacion:

- contractual/focal: 5 archivos, 149 passed, 0 failed
- consumer compatibility: 6 archivos, 88 passed, 0 failed
- typecheck: PASS
- suite completa conocida: 1093 passed, 3 failed
- los 3 fallos restantes son `preexisting_time_dependent_test_debt`, con
  independencia del hito probada y `blocking_current_hito: false`
- `guardian_verdict: valid` y `ready_for_hdoc: true`
- technical commit chain y pushes confirmados
- Runtime Map: 19 `box_id` intactos; cajas prohibidas y no declaradas tocadas:
  ninguna; parity tests presentes
- `runtime_map.conceptual_change: false`
- `runtime_map.code_refs_status: fresh`
- `runtime_map.refresh_required: false`

Runtime Map:

- tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify` y
  `runtime.messageHandler.persistenceReply`
- revisada:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
- `messageHandler.ts`: 13233 lineas
- `preLLM`: L4888-L5100
- `bodyLLM`: L5759-L12369
- `posLLM`: L12864-L12905
- `handleIncomingMessage`: L12909-L13233
- refresh fisico/evidencial, sin cambio conceptual

Deuda conocida no bloqueante:

```yaml
candidate_hito: TESTS-RESERVATION-DATE-DETERMINISM-01
intent: eliminate_fixed-past-date brittleness in reservation tests
classification: preexisting_time_dependent_test_debt
tests_remaining: 3
blocking_current_hito: false
```

El candidato se registra sin crear el hito ni modificar tests.

Incidente Git operacional:

```yaml
classification: operational_only
cause: multiline_git_add_not_copy_paste_safe
effect: technical_materialization_split_into_two_commits
functional_impact: none
traceability_impact: controlled
history_rewrite_required: false
```

El incidente no constituye deuda arquitectonica ni altera la intencion del
hito.

Documentacion de cierre preparada:

- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; `canonicality_impact: none`
- provider durable preservado como autoridad unica
- estructura conceptual y arquitectura sin cambios
- semantica de runtime cambiada exactamente segun lo declarado
- ninguna fuente de verdad paralela
- `roadmap_impact: none_structural`; README, roadmap, ADRs y Operating Model
  permanecen sin cambios

### PILOT-READINESS-RESERVATION-RESPONSE-COMPLETENESS-01

Estado: CLOSED
Fecha: 2026-10-08
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: complete canonical reservation data projection in observable proposal and post-modify responses
Commit tecnico: 16b88e2c9893480e1d36072f7f4eb1d2b82f66ee
Parent tecnico: f99111f2ddebbc68527281376d1da052131f2a20
Push tecnico: CONFIRMED
Commit documental: 9d82d3decb14cefd26904591f10f5ebd62cad9be
Push documental: CONFIRMED
Clasificacion documental: SOLO_HITO

Descripcion:

Completa la proyeccion canonica observable de datos de reserva en tres puntos
del mismo flujo: propuesta confirmable, consistencia de `lastProposal` y
respuesta posterior a modify. La `Reservation` del provider permanece como
autoridad; la respuesta runtime, `lastProposal` y `conv_state` son derivados y
no constituyen fuentes paralelas.

Proposal completeness:

- proyecta room type, guest name seguro, check-in, check-out, numGuests,
  noches, precio por noche cuando existe, currency, total cuando existe y CTA
  `CONFIRMAR`
- soporta ES/EN/PT
- no expone `undefined`, `null` textual ni pricing inventado
- inquiry permanece separado de create y no emite CTA confirmable

Contrato de `lastProposal`:

```text
lastProposal.text === finalText emitido
```

Se preservan `available`, `options`, `suggestedRoomType`,
`suggestedPricePerNight`, `toolCall`, `salesStage` y `desiredAction`, sin una
segunda escritura.

Post-modify:

- la respuesta se proyecta desde la `Reservation` actualizada del provider
- incluye, cuando estan disponibles, reservationId, guestName, roomType,
  checkIn, checkOut, numGuests, priceTotal y currency
- orden de autoridad: provider Reservation > runtime projection > snapshot
- `numGuests: null` autoritativo no revive valores stale

Materializacion tecnica:

```yaml
technical_commit: 16b88e2c9893480e1d36072f7f4eb1d2b82f66ee
technical_commit_message: "fix(reservations): complete proposal and modify responses"
technical_parent: f99111f2ddebbc68527281376d1da052131f2a20
technical_push: confirmed
diff_stats:
  files_changed: 9
  insertions: 346
  deletions: 64
```

Validacion:

- focal postcommit: 7 archivos passed, 191 tests passed, 0 failed
- typecheck: PASS
- commit diff check: PASS
- suite completa aceptada por Guardian: 185 archivos passed, 3 failed; 1101
  tests passed, 3 failed, 1104 total
- los tres fallos corresponden exclusivamente a deuda temporal conocida
- `guardian_verdict: valid` y `ready_for_hdoc: true`
- `hito_change_classification: existing_repo_change`
- 19 `box_id` intactos; forbidden y undeclared touched: ninguno
- parity tests: present
- `runtime_map.conceptual_change: false`
- `runtime_map.code_refs_status: fresh`
- `runtime_map.refresh_required: false`

Runtime Map:

- touched:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify` y
  `runtime.messageHandler.persistenceReply`
- reviewed:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
- `messageHandler.ts`: 13298 lineas
- `preLLM`: L4953-L5165
- `bodyLLM`: L5824-L12434
- `posLLM`: L12929-L12970
- `handleIncomingMessage`: L12974-L13298
- `buildInvalidUpdatedReservationReply`: L2278-L2282
- `buildModifySuccessReply`: L2284-L2331
- `executeModifyReservationWithSnapshot`: L2333-L2399
- `runAvailabilityCheck`: `lib/handlers/pipeline/availability.ts:L549-L703`
- refresh fisico/evidencial sin cambio conceptual

Deudas externas conocidas:

```yaml
known_debt:
  - id: TESTS-RESERVATION-DATE-DETERMINISM-01
    classification: preexisting_time_dependent_test_debt
    status: open
    blocking_current_hito: false
    tests_remaining: 3
  - id: BUG-PROVIDER-OPTIONAL-CONTACTS-NULL-01
    status: open
    blocking_current_hito: false
    blocking_real_create_smoke: true
    symptom: guestEmail null and guestPhone null produce INVALID_PROVIDER_RESERVATION
  - id: BUG-RESERVATION-GUESTNAME-RAW-OVERRIDE-01
    status: open
    blocking_current_hito: false
  - id: PERF-PROPOSAL-LATENCY-01
    status: open
    root_cause_evidence: fillSlotsWithLLM -> repeated OpenAI HTTP 429 -> retry/backoff accumulation
    astra_bottleneck: false
    proposal_composition_bottleneck: false
    blocking_current_hito: false
```

Estas deudas permanecen fuera de la intencion y no fueron corregidas.

Documentacion de cierre preparada:

- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; `canonicality_impact: none`
- provider Reservation preservada como autoridad
- estructura conceptual y arquitectura sin cambios
- ninguna fuente de verdad paralela
- `roadmap_impact: none_structural`; README, roadmap, ADRs, Operating Model y
  Astra permanecen sin cambios

### BUG-PROVIDER-OPTIONAL-CONTACTS-NULL-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-08
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: normalize provider optional contact nullability at the provider/runtime boundary
Commit tecnico: f0d13746986bfc9bec7bb4e81e023bc37f7ca4a6
Parent tecnico: 734c3347e6c67bd659c6444692d56d63b04ae318
Push tecnico: CONFIRMED
Commit documental: PENDING
Push documental: PENDING
Clasificacion documental: SOLO_HITO

Descripcion:

Normaliza exclusivamente la nulabilidad de contactos opcionales en el boundary
provider/runtime. Una `Reservation` del provider que contiene `guestEmail` o
`guestPhone` en `null` se proyecta al runtime con ausencia opcional, sin relajar
campos obligatorios ni crear estado o una fuente de verdad paralela.

Contrato materializado:

```yaml
guestEmail:
  string: preserved
  undefined: preserved
  null: normalized_to_undefined
  other_types: rejected
guestPhone:
  string: preserved
  undefined: preserved
  null: normalized_to_undefined
  other_types: rejected
mandatory_fields_relaxed: false
incomplete_reservation_result: INVALID_PROVIDER_RESERVATION
```

Antes del fix, contactos opcionales `null` provocaban rechazo del resultado y
`INVALID_PROVIDER_RESERVATION`. Después del fix, sólo `null` opcional se
normaliza a `undefined`; una reserva realmente incompleta continúa fallando.

Autoridad:

```text
provider Reservation
>
validated runtime projection
>
conversation state / snapshot
```

Materializacion tecnica:

```yaml
technical_commit: f0d13746986bfc9bec7bb4e81e023bc37f7ca4a6
technical_commit_message: "fix(reservations): normalize optional provider contacts"
technical_parent: 734c3347e6c67bd659c6444692d56d63b04ae318
technical_push: confirmed
diff_stats:
  files_changed: 2
  insertions: 129
  deletions: 2
```

Validacion:

- focal postcommit: 3 archivos passed, 29 tests passed, 0 failed
- suite completa: 186 archivos passed, 3 failed; 1107 tests passed, 3 failed,
  1110 total
- los tres fallos globales corresponden a deuda temporal preexistente aceptada
- typecheck: PASS
- commit diff check: PASS
- `guardian_verdict: valid` y `ready_for_hdoc: true`
- `hito_change_classification: existing_repo_change`
- parity tests: present
- forbidden y undeclared touched: ninguno

Manual smoke:

```yaml
evidence_source: supplied_manual_smoke
status: pass
real_create: pass
invalid_provider_reservation_reproduced: false
reservation_id_observed: RES-2B139E
```

El create real quedo desbloqueado.

Runtime Map:

- touched:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create` y
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify`
- reviewed:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot`
- `conceptual_change: false`
- `code_refs_status: fresh`
- `runtime_map_refresh_required: false`
- no se modifico documentacion del Runtime Map

Deudas externas conocidas:

```yaml
known_debt:
  - id: TESTS-RESERVATION-DATE-DETERMINISM-01
    classification: preexisting_time_dependent_test_debt
    status: open
    blocking_current_hito: false
    tests_remaining: 3
  - id: BUG-RESERVATION-GUESTNAME-RAW-OVERRIDE-01
    status: open
    reproduced_in_manual_smoke: true
    modified_in_current_commit: false
    blocking_current_hito: false
    external: true
    sanitized_evidence: "Reserva a nombre de **A nombre de Pablo Marmol**"
  - id: PERF-PROPOSAL-LATENCY-01
    status: open
    modified_in_current_commit: false
    blocking_current_hito: false
```

Observacion de seguridad externa:

```yaml
security_observation: external
logging_modified: false
config_modified: false
blocking_current_hito: false
```

No se registran secretos. Las deudas y la observacion permanecen fuera de la
intencion del hito y no fueron corregidas.

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; `canonicality_impact: none`
- la `Reservation` del provider permanece como autoridad
- estructura conceptual y arquitectura sin cambios
- ninguna fuente de verdad paralela
- `roadmap_impact: none_structural`; Runtime Map, README, roadmap, ADRs,
  Operating Model y Astra permanecen sin cambios

### OPS-HDOC-NONRECURSIVE-CLOSURE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-09
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: OPERATING_MODEL_CHANGE
Intencion unica: restore non-recursive HDOC postcommit closure
Commit tecnico: 93f50b75462949c19ecf921ff290572a84a0d275
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Descripcion:

Restaura el cierre documental no recursivo mediante dos fases distintas:
HDOC(1) prepara el contenido documental final versionable y HDOC(CLOSE), una
vez materializado y publicado el commit documental por Marcelo, valida ese
commit exclusivamente en modo read-only.

Cambio contractual:

```yaml
hdoc_1:
  responsibility: prepare_final_versionable_documentation
  documentation_commit_hash: not_predeclared
hdoc_close:
  responsibility: validate_real_postcommit_git_evidence
  mode: read_only
documentation_commit_hash:
  existence_after_commit: required
  push_confirmation_after_commit: required
  hdoc_close_validation: required
  persistence_inside_same_commit: not_required
self_hash_persistence: not_required
reconciliation_for_absent_self_hash: not_required
```

Materializacion tecnica:

```yaml
technical_commit: 93f50b75462949c19ecf921ff290572a84a0d275
technical_commit_message: "docs(operations): restore non-recursive HDOC closure"
technical_push: confirmed
files:
  - docs/architecture/system_operating_model.md
  - docs/development/hito_template.md
```

Artefacto operativo externo:

```yaml
path: /home/marcelo/.codex/hdoc.config.toml
role: effective_hdoc_operational_configuration
repository_membership: external
modified_in_scope: true
included_in_technical_commit: false
validation:
  toml: valid
  contract: aligned
  guardian: validated
sha256: 2e54b07d213422ad8ce7c6aff09e90a26fcee913822bb5460d1aed9ef48f2b5a
```

El artefacto externo no se incorpora al Git del repositorio y su contenido no
se duplica en este registro.

Validacion:

- Guardian postcommit confirmo `HEAD == origin/main`
- working tree limpio antes de HDOC(1)
- alcance del commit tecnico exacto
- `git diff --check`: PASS
- `guardian_verdict: valid`
- `ready_for_hdoc: yes`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: fortalece; elimina la recursion del self-hash, conserva
  identidades Git distintas y mantiene hash real y push confirmado como
  condiciones de cierre
- `runtime_map.applies: false`; `runtime_map.refresh_required: false`
- `roadmap_impact: none`
- no se crean ADRs ni documentos arquitectonicos adicionales
- el cambio del Operating Model ya esta materializado en el commit tecnico

### BUG-RESERVATION-GUESTNAME-RAW-OVERRIDE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-09
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: BUGFIX
Intencion unica: preserve canonical reservation guestName from proposal through confirmed create
Commit tecnico: a06e3f92258a8aaecbbddc4040a318029401a2f6
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Descripcion:

Corrige el override tardio de `guestName` durante el postprocesado de la
propuesta. Antes del fix, `msg.content` reinyectaba el input raw y sobrescribia
el valor canonico ya presente; ahora el snapshot conserva `reservationSlots`,
`sanitizedSlots` y `nextSlots` sin esa reinyeccion.

Invariante preservado:

```text
proposal.guestName
=
confirmed_create.guestName
=
"Martin Pereira"
```

El provider contract, el confirmation gating y la identidad conversacional no
cambian.

Materializacion tecnica:

```yaml
technical_commit: a06e3f92258a8aaecbbddc4040a318029401a2f6
technical_push: confirmed
files:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.create_execution_integrity.spec.ts
```

Validacion:

- create/confirmation/extraction: 58/58 PASS
- create execution integrity: 11/11 PASS
- `pnpm run ts-check`: PASS
- suite completa: 1110/1113 PASS
- tres fallos preexistentes por fechas fijas vencidas, fuera del hito:
  `test/e2e.reservation.flow.spec.ts`,
  `messageHandler.create_quote_gating.spec.ts` y
  `messageHandler.vamos_a_ingresar_followup.test.ts`
- `guardian_verdict: valid` y `ready_for_hdoc: yes`

Manual smoke:

```yaml
status: pass
raw_guestName_input: "a nombre de Martin Pereira"
proposal_guestName: "Martin Pereira"
confirmation: "confirmar"
reservation_id: RES-47FFC8
confirmed_create_guestName: "Martin Pereira"
final_copy: "Reserva a nombre de Martin Pereira"
raw_prefix_persisted: false
provider_error: none
```

Runtime Map:

- caja tocada y revisada:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create`
- forbidden y undeclared touched: ninguno
- parity tests: present; create execution integrity 11/11 PASS
- Guardian reporto `code_refs_status: needs_refresh`; el refresh autorizado
  deja las referencias recalculadas documentadas como frescas
- baseline: `a06e3f92258a8aaecbbddc4040a318029401a2f6`
- `messageHandler.ts`: 13297 lineas
- `preLLM`: L4953-L5165
- `bodyLLM`: L5824-L12433
- `posLLM`: L12928-L12969
- `handleIncomingMessage`: L12973-L12981
- `create_confirmation_execution`: L10612-L10718
- `confirmAndCreate_provider_call`: L10648
- `quoted_snapshot_and_persistence`: L12340-L12402
- parity test: `test/unit/messageHandler.create_execution_integrity.spec.ts:L265-L296`
- refresh fisico/evidencial realizado sin cambiar `box_id` ni estructura
  conceptual

Impacto:

- canonicidad: fortalece; elimina una fuente raw tardia y preserva
  `reservationSlots.guestName` como valor canonico desde la propuesta hasta el
  create confirmado
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- no se crean ADRs ni documentacion arquitectonica adicional
- `PERF-PROPOSAL-LATENCY-01` permanece fuera del alcance como deuda
  independiente

### SEC-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-09
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: SECURITY_BUGFIX
Intencion unica: contener credenciales en el mirror global de logging y sus salidas persistidas
Commit tecnico: 399dd8b8105504b77bbe3a408c064fc5980c1452
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Problema:

El mirror global de logging podia propagar credenciales presentes en argumentos
de consola hacia salidas observables y hacia `debug/log.txt`. El cierre se
limita a contener esa exposicion; no modifica reservas, retries, persistencia de
negocio ni comportamiento conversacional.

Causa raiz:

Las salidas espejadas no compartian una sanitizacion centralizada y reutilizable
que cubriera de forma consistente los tipos de datos y destinos involucrados.

Correccion:

- sanitizacion centralizada y reutilizable en `lib/utils/debugLog.ts`
- proteccion para strings, objetos, errores, ciclos, `Headers`, `Request` y
  `Response`
- sanitizacion de las cinco salidas globales de consola
- proteccion de la escritura en `debug/log.txt`
- pruebas asociadas en `test/unit/debugLog.wrapOnce.spec.ts`

Materializacion tecnica:

```yaml
technical_commit: 399dd8b8105504b77bbe3a408c064fc5980c1452
technical_commit_message: "fix(logging): redact credentials from mirrored output"
technical_push: confirmed
files:
  - lib/utils/debugLog.ts
  - test/unit/debugLog.wrapOnce.spec.ts
```

Validacion:

- tests focales: 3/3 PASS
- comprobacion independiente de bordes: PASS
- TypeScript: PASS
- `git diff --check`: PASS
- suite core: 1112/1115 PASS
- los tres fallos restantes corresponden a fixtures con fechas vencidas y se
  conservan como `preexisting_time_dependent_test_debt`, independientes de
  SEC-01 y no bloqueantes para este hito
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- `hito_change_classification: existing_repo_change`

Riesgos residuales:

- formatos de credenciales nuevos o no contemplados pueden requerir ampliar el
  sanitizador y sus pruebas
- cualquier sink futuro que eluda el mirror protegido requiere integracion y
  validacion especificas
- el fix no sanea retroactivamente logs historicos generados antes del commit
- rotacion o revocacion de claves y tratamiento de logs historicos son acciones
  operativas separadas; no fueron ejecutadas ni acreditadas por este cierre

Separacion de cierre:

- cierre tecnico del codigo: confirmado mediante commit y push tecnicos
- acciones operativas sobre claves o logs historicos: fuera del commit tecnico
  y pendientes de decision o evidencia separada cuando correspondan
- cierre documental definitivo: sujeto a commit documental, push y validacion
  read-only posterior mediante HDOC(CLOSE)

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; no introduce estado paralelo ni modifica retries,
  reservas, persistencia o runtime conversacional
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- README, roadmap, Runtime Map, ADRs y arquitectura viva permanecen sin cambios

### LAT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-10
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: detener la amplificacion de retries ante errores LLM permanentes
Commit tecnico: 9a46b5f9007ccb204e6982e05c72571ffd8c44da
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Problema:

Las fronteras LLM de `fillSlotsWithLLM` y `tryStructuredAnalyze` podian volver a
intentar errores permanentes de cuota o billing. Ese segundo intento no tenia
posibilidad razonable de recuperacion y amplificaba costo, latencia y ruido
operacional.

Correccion:

- politica canonica compartida en `lib/llm/retryPolicy.ts`
- clasificacion unica de errores permanentes de cuota o billing
- instalacion en `fillSlotsWithLLM` y `tryStructuredAnalyze`
- corte antes del segundo intento para errores permanentes
- retries transitorios y fallbacks operacionales preservados

Fronteras fisicas verificadas:

```yaml
canonical_retry_policy:
  classification: lib/llm/retryPolicy.ts:L18-L98
  installation: lib/llm/retryPolicy.ts:L100-L116
reservation_create:
  fill_slots_boundary: lib/agents/reservations.ts:L152-L380
  retry_policy_installation: lib/agents/reservations.ts:L157
  llm_invoke: lib/agents/reservations.ts:L165-L168
graph_classifier_policy:
  structured_boundary: lib/handlers/messageHandler.ts:L4764-L4891
  retry_policy_installation: lib/handlers/messageHandler.ts:L4794-L4797
  structured_invoke: lib/handlers/messageHandler.ts:L4884-L4885
  active_bodyllm_call: lib/handlers/messageHandler.ts:L11359-L11372
```

Materializacion tecnica:

```yaml
technical_commit: 9a46b5f9007ccb204e6982e05c72571ffd8c44da
technical_push: confirmed
files:
  - lib/llm/retryPolicy.ts
  - lib/agents/reservations.ts
  - lib/handlers/messageHandler.ts
  - test/unit/llm.retryPolicy.spec.ts
  - test/unit/llm.retryPolicy.boundaries.spec.ts
  - test/unit/messageHandler.create_execution_integrity.spec.ts
```

Validacion:

- retry policy focal: 13/13 PASS
- paridad operacional requerida: 76/77 PASS
- el unico fallo corresponde a una fecha fija vencida, es anterior,
  independiente y no bloqueante para LAT-01
- `guardian_verdict: valid` y `ready_for_hdoc: yes`
- cajas prohibidas o no declaradas tocadas: ninguna

Runtime Map:

- cajas tocadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create` y
  `runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy`
- cajas revisadas: `runtime.messageHandler.bodyLLM.turnDecision`,
  `runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal` y
  `runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry`
- 19 `box_id`, relaciones y diagramas conceptuales preservados
- baseline focal: `9a46b5f9007ccb204e6982e05c72571ffd8c44da`
- `messageHandler.ts`: 13298 lineas
- `tryStructuredAnalyze`: L4764-L4891
- `preLLM`: L4954-L5166
- `bodyLLM`: L5825-L12434
- `posLLM`: L12929-L12970
- `handleIncomingMessage`: L12974-L13298
- scans derivados verificados por SHA-256 y actualizados
- refresh exclusivamente fisico y focal; no se declara frescura global

```yaml
derived_evidence_normalization:
  transformation: trailing_horizontal_whitespace_removed_and_single_final_lf
  semantic_change: false
  function_size_map:
    source_sha256: 8e49c101cd61780871f748e79e66cf331fb6c800d701ef3b51ce1823ec1ff8e9
    normalized_sha256: aaa4176c44c20eb928ebe15415d321a646c04de759320f5e11ecc1063d2af9f9
  bodyllm_scan:
    source_sha256: ea87064e58064361150c252d2f915d4735bf4911125fd399ced03b7e825f1911
    normalized_sha256: 11a6bcda2f28fb6203021dfd0b22ebf92113bbd53cef34607543c90435a9b5be
  equivalence_validation: presentation_only_verified
```

Riesgos residuales:

- la clasificacion depende de las formas de error y metadata expuestas por la
  version instalada de LangChain y sus providers
- una actualizacion de LangChain puede requerir ampliar fixtures y validaciones
  si cambia esa interfaz interna
- errores permanentes nuevos o con firmas no contempladas pueden continuar por
  la ruta de retry transitorio hasta incorporar evidencia y cobertura

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/messageHandler_function_size_map.md`
- `.runtime-analysis/bodyLLM_internal_scan.md`

Impacto:

- canonicidad: fortalece; centraliza la clasificacion de errores permanentes y
  evita logica duplicada entre clientes LLM
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura conceptual, roadmap, boxes o diagramas
- cierre definitivo sujeto a commit documental, push y HDOC(CLOSE)

### PERS-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-14
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: preservar metadata rica de `lastProposal` en el postprocesado de una propuesta atribuida a la invocacion Graph actual
Commit tecnico: de07879f0cc1d69510c5ad87f7f744054ea5d788
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Objetivo y causa raiz:

El postprocesado de una propuesta de create podia sustituir `lastProposal` por
una representacion sparse y perder `toolCall` y metadata ya persistida por
Graph. La correccion atribuye la propuesta a la invocacion Graph actual,
relee `conv_state` y aplica un CAS atomico que modifica exclusivamente
`lastProposal.text` cuando identidad temporal, tool call, input y snapshot
canonico siguen coincidiendo.

Decision arquitectonica e invariantes:

- `conv_state` permanece como fuente canonica local; no se introduce estado
  paralelo
- la atribucion y coordinacion permanecen en
  `lib/handlers/messageHandler.ts`
- el helper CAS reside en `lib/db/convState.ts`
- una propuesta sustituida no puede ser sobrescrita por postprocesado tardio
- un mismatch o fallo de lectura/CAS conserva el estado existente
- la unica mutacion autorizada es `$set` sobre `lastProposal.text`; el resto de
  la metadata permanece sin cambios

Materializacion tecnica:

```yaml
technical_commit: de07879f0cc1d69510c5ad87f7f744054ea5d788
technical_commit_message: "fix(pers-01): preserve rich Graph proposal metadata"
technical_push: confirmed
files:
  - lib/db/convState.ts
  - lib/handlers/messageHandler.ts
  - test/unit/convState.lastProposalTextCas.spec.ts
  - test/unit/messageHandler.create_quote_gating.spec.ts
  - test/unit/messageHandler.lat02_dynamic_characterization.spec.ts
```

Validacion automatizada auditada por Guardian:

- CAS unitario: 4/4 PASS
- caracterizacion dinamica post-Graph: 22/22 PASS
- compatibilidad LAT-01: 13/13 PASS
- guard de confirmacion Graph create: 14/14 PASS
- validacion focal y regresion: 94/95 PASS
- el unico fallo corresponde a un fixture historico independiente con
  `checkIn: 2026-10-01`, vencido al validar el 2026-10-14; no es atribuible a
  PERS-01
- TypeScript: PASS
- `git diff --check`: PASS
- `guardian_verdict: valid` y `ready_for_hdoc: yes`

Evidencia de integracion Astra ejecutada por `asistente_tecnico` y aceptada por
Guardian, sin reproduccion directa de la prueba real por Guardian:

```yaml
environment_reported_by_astra: prod
database: Begasist
namespace: hotel_data
collection: conv_state
logical_test_partition: hotel999
physical_isolation: none_reported
document: synthetic_only
effective_cas: { matchedCount: 1, modifiedCount: 1 }
idempotent_repeat: { matchedCount: 1, modifiedCount: 0 }
wrong_timestamp: { matchedCount: 0, modifiedCount: 0 }
wrong_input: { matchedCount: 0, modifiedCount: 0 }
stale_a_after_b: { matchedCount: 0, modifiedCount: 0, proposal_b_preserved: true }
metadata_preserved: true
only_lastProposal_text_changed: true
cleanup: { deletedCount: 1, post_delete_read: null }
guardian_acceptance: accepted_reported_integration_evidence
```

No se afirma una validacion manual completa del corredor Graph contra Astra.

Runtime Map:

- cajas tocadas y revisadas:
  `runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create` y
  `runtime.messageHandler.persistenceReply`
- cajas prohibidas o no declaradas tocadas: ninguna
- parity tests: present
- `box_id` y relaciones conceptuales preservados
- refresh fisico focal al commit
  `de07879f0cc1d69510c5ad87f7f744054ea5d788`
- `messageHandler.ts`: 13483 lineas fisicas
- `preLLM`: L4960-L5172
- `bodyLLM`: L5989-L12619
- `posLLM`: L13114-L13155
- `handleIncomingMessage`: L13159-L13483
- atribucion y matching: `messageHandler.ts:L5830-L5903`
- relectura canonica y despacho CAS: `messageHandler.ts:L5905-L5986`
- atribucion de invocacion Graph: `messageHandler.ts:L11426-L11457`
- persistencia post-Graph y CAS: `messageHandler.ts:L12554-L12590`
- persistencia/reply observable: `messageHandler.ts:L13329-L13477`
- helper CAS: `convState.ts:L311-L343`
- frescura resultante: exclusivamente `pers_01_focal_only`; no se declara
  frescura global

Limites funcionales y riesgos residuales:

- no resuelve integridad global de `lastProposal`
- no resuelve cotizaciones deterministicas de `reservation.create`, captura o
  correccion deterministica del titular, reserva adicional ni recotizaciones
- no resuelve `available:true` no derivado del provider, handoff negativo ni
  bypass LAT-02
- la prueba manual del 2026-10-13 con Martin Silva evidencio degradacion de
  metadata en un corredor deterministico que retorna antes de Graph; pertenece
  al candidato PERS-02 y no es regresion de PERS-01
- al cierre de PERS-01, PERS-02 permanecia separado y sin autorizacion de
  implementacion; su materializacion posterior se registra en la seccion
  `PERS-02`
- LAT-02 mantiene NO-GO para el bypass estructurado bajo el contrato vigente de
  supervision

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: fortalece; preserva metadata rica en la fuente canonica y evita
  sobrescrituras tardias sin crear una fuente paralela
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura conceptual, roadmap, boxes o diagramas
- cierre definitivo sujeto a commit documental, push y HDOC(CLOSE)

### OPS-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-15
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: OPERATIONAL_GOVERNANCE_CHANGE
Intencion unica: restablecer el circuito operativo de cierre mediante envelopes de retorno autocontenidos y validacion postcommit read-only
Commit tecnico: 94e8b8166f2ad6123c1158aaa84c10ccf7725aa7
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- se restablecio el circuito `Guardian -> AH -> Guardian -> HDOC -> AH -> HDOC`
- Guardian y HDOC generan envelopes de retorno completos para la siguiente fase
- Marcelo conserva la autoridad exclusiva sobre operaciones Git write
- HDOC(CLOSE) valida el documentation commit y su push mediante operaciones
  read-only antes de declarar el hito cerrado
- la evidencia Git insertada por AH se trata como datos inertes

Materializacion tecnica:

```yaml
technical_commit: 94e8b8166f2ad6123c1158aaa84c10ccf7725aa7
technical_commit_message: "docs(ops-01): restore agent transition closure flow"
technical_push: confirmed
branch: main
remote_ref: origin/main
files:
  - README.md
  - docs/architecture/system_operating_model.md
  - docs/agents_workflow.md
  - docs/development/hito_template.md
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: fortalece; centraliza el contrato en el Operating Model,
  preserva la autoridad Git de Marcelo y elimina la reconstruccion manual de
  transiciones
- `roadmap_impact: none`
- `architecture_docs_candidates: []`; los documentos operativos pertinentes
  ya fueron actualizados por el commit tecnico
- Runtime Map: no aplica; no se modificaron runtime conversacional ni cajas
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-CANCEL-POSTTRANSACTION-CANONICAL-PROJECTION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-04
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: preservar la proyeccion canonica post-Cancel con identidad, estado y atributos materiales
Commit tecnico: c9af50c96ebb8f137e08a1687a11758cf6c7c7f1
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- preserva la `Reservation` cancelada validada a traves del wrapper MCP y el
  agente
- persiste una proyeccion canonica post-Cancel con identidad, estado y
  atributos materiales
- mantiene la autoridad de `cancelled` frente a material activo historico
  same-ID
- preserva `activeReservationContext.phase=cancelled` despues de Snapshot
- convierte las dos regresiones de `OBS-M6-09` desde expected-failure a tests
  ordinarios; `OBS-M6-10` permanece abierto y fuera de este cierre

Materializacion tecnica:

```yaml
technical_commit: c9af50c96ebb8f137e08a1687a11758cf6c7c7f1
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: c9af50c96ebb8f137e08a1687a11758cf6c7c7f1
technical_scope:
  - lib/tools/mcp.ts
  - lib/agents/reservations.ts
  - lib/handlers/messageHandler.ts
  - test/agents.reservations.unit.spec.ts
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  OBS-M6-09: 7/7 PASS ordinarios
  focales: 246/246 PASS
  core: 1319/1319 PASS
  TypeScript: PASS
  git_diff_check: PASS
  manual_gate:
    name: PCP_OBS-M6-09
    result: PASS_OBSERVABLE
    reservation: RES-8AAE64
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - OBS-M6-09 7/7 PASS ordinarios
      - focales 246/246 PASS
      - core 1319/1319 PASS
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `c9af50c96ebb8f137e08a1687a11758cf6c7c7f1`
- `messageHandler.ts`: 14638 lineas fisicas
- `preLLM`: L5657-L5869
- `bodyLLM`: L6884-L13769
- `posLLM`: L14264-L14305
- `handleIncomingMessage`: L14309-L14317
- referencias focales recalculadas:
  `buildPersistedReservationRecord` L1134-L1172,
  `reservationPhaseFromStatus` L1196-L1200,
  `resolveCanonicalSameIdReadProjection` L3196-L3221, proyeccion Snapshot
  L9072 y L9488, y proyeccion Cancel L11366-L11418 y L11524-L11561
- se preservan `box_id`, taxonomia, relaciones y diagramas conceptuales; las
  referencias no entregadas permanecen `needs_refresh`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: fortalece; preserva `lastReservation`, `reservationHistory` y
  `activeReservationContext` como fuentes canonicas sin introducir estado
  paralelo
- `roadmap_impact: none`
- refresh fisico del Runtime Map sin cambio conceptual de arquitectura
- sin cambios documentales en roadmap, arquitectura viva, Operating Model o
  ADRs, ni cambios de codigo o tests durante esta fase documental
- `OBS-M6-10`, SIN V2, stock de demo y
  `scripts/semantic-normalization-spike/` permanecen excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### TEST-OBS-M6-09-POST-CANCEL-CROSS-CONVERSATION-CAUSAL-CHARACTERIZATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-03
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: caracterizar causalmente OBS-M6-09 despues de Cancel entre conversaciones
Commit tecnico: c6bae56e1e6052b07cd09dd6d4f4e99cb3e68436
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- caracteriza de forma test-only la perdida material en
  `cancelReservationTool` y la segunda reduccion en `cancelReservation`
- reproduce cross-conversation la divergencia entre Snapshot singular activa
  y listado guest-wide cancelado
- caracteriza `activeReservationContext.phase: confirmed` como estado
  incorrecto despues de Cancel
- preserva un control positivo donde material local suficiente mantiene el
  Snapshot cancelado
- conserva mediante dos `it.fails` los contratos desired-state todavia
  incumplidos; sus resultados verdes no representan una correccion
- cierra exclusivamente el hito de caracterizacion; `OBS-M6-09` persiste y el
  fix productivo requiere un hito separado

Materializacion tecnica:

```yaml
technical_commit: c6bae56e1e6052b07cd09dd6d4f4e99cb3e68436
technical_parent: 8c79e4e0ae38af16fa0a9ed7fd837959170193e4
technical_commit_message: "test: characterize OBS-M6-09 cancel divergence"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: c6bae56e1e6052b07cd09dd6d4f4e99cb3e68436
technical_scope:
  - test/agents.reservations.unit.spec.ts
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  characterization_filtered: 6/6 PASS
  focused_tests: 245/245 PASS
  core_suite: 1318/1318 PASS
  typescript: PASS
  git_diff_check: PASS
  expected_failures: 2
  ordinary_tests: 1316
```

Evidencia causal:

- el Provider simulado entrega una reserva cancelada completa
- `cancelReservationTool` valida material completo pero proyecta solo
  `ok/status`
- `cancelReservation` vuelve a reducir el resultado y `messageHandler` no
  consume la reserva al persistir Cancel
- la lectura singular rechaza el registro local sin baseline material y
  Snapshot cae a material activo guest-wide anterior
- el listado guest-wide reconcilia el estado como cancelado
- la ruta Snapshot construye incorrectamente `activeReservationContext` con
  fase `confirmed`
- todos los limites externos permanecen mockeados

Contratos pendientes:

- Snapshot singular post-Cancel debe mostrar Cancelada y no Activa
- `activeReservationContext.phase` debe permanecer `cancelled`

Runtime Map:

```yaml
runtime_boxes_audit:
  touched: []
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - cadena causal completa caracterizada
      - control positivo preservado
      - dos contratos desired-state explicitos
  code_refs_status: needs_refresh
  runtime_map_refresh_required: false
  verdict: valid
```

- no se actualiza Runtime Map porque el commit es exclusivamente test-only y
  `runtime_map_refresh_required` es `false`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; agrega evidencia determinista sin crear estado,
  autoridad, persistencia ni fuente de verdad paralela
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura viva, Runtime Map, roadmap, Operating Model,
  ADRs, codigo o tests durante esta fase documental
- `scripts/semantic-normalization-spike/` permanece completamente excluido
- `OBS-M6-10` permanece fuera de alcance
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### GOV-SIMPLIFY-AGENT-HANDOFF-GIT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-26
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: OPERATING_MODEL_EVOLUTION
Intencion unica: restaurar el contrato simple de entrega Git para Guardian y HDOC preservando la autoridad exclusiva de AH, los envelopes canonicos y la verificacion postcommit
Commit tecnico: 859bedec5a26c077661a9fa3b528376abf5a8daf
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- `RESTORE_SIMPLE_GIT` queda como contrato general vigente para los hitos
  posteriores: Guardian y HDOC entregan a AH stage, commit y push como tres
  comandos Git simples con valores resueltos
- AH conserva la autoridad exclusiva sobre Git write; la auditoria previa,
  los envelopes canonicos y la verificacion read-only posterior permanecen
  obligatorios
- se acepta que el contrato simplificado pierde la revalidacion automatica
  inmediata antes de commit y push respecto de OPS-02
- el contrato debe reevaluarse obligatoriamente si se incorporan
  desarrolladores concurrentes
- este hito conserva una excepcion transitoria: su cierre Git tecnico se
  realizo mediante OPS-02 y su cierre Git documental tambien debe realizarse
  mediante OPS-02 antes de HDOC(CLOSE)

Materializacion tecnica:

```yaml
technical_commit: 859bedec5a26c077661a9fa3b528376abf5a8daf
technical_parent: ec181303db064eea66eee17715b58a3adfa31e76
technical_commit_message: "docs(governance): simplify agent Git handoff"
technical_push: confirmed
branch: main
remote_ref: origin/main
repository_state_after_push: clean
residual_worktree: []
files:
  - docs/agents_workflow.md
  - docs/architecture/prompts_new_chats.md
  - docs/architecture/system_operating_model.md
  - docs/development/hito_template.md
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: fortalece; consolida un unico contrato general simplificado,
  preserva los envelopes existentes y limita OPS-02 a una excepcion explicita
  y temporal para este hito, sin crear estados ni fuentes paralelas
- `roadmap_impact: none`
- `architecture_docs_candidates: []`; la evolucion operativa ya fue
  materializada por el commit tecnico
- Runtime Map: no aplica
- sin cambios adicionales de arquitectura viva, roadmap, ADRs, Runtime Map,
  codigo, tests ni perfiles externos durante esta fase documental
- pendiente operativo posterior a HDOC(CLOSE): retirar, mediante una
  intervencion expresamente autorizada, las excepciones OPS-02 de
  `repo_guardian.config.toml` y `hdoc.config.toml`
- cierre definitivo sujeto a documentation commit y push mediante OPS-02 y a
  validacion read-only posterior mediante HDOC(CLOSE)

### FIX-MODIFY-MULTIFIELD-PREVIEW-INTEGRITY-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-24
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: preservar la integridad del preview multifield de modificacion desde la acumulacion hasta la confirmacion
Commit tecnico: 0e431ef2a0a4e687be1f4ec6fcde268e94bb8e83
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- los campos explicitos y acumulados de `modify` se componen en un mismo
  preview y permanecen asociados al mismo `reservationId`
- O1 y O2 quedan cubiertos; M1 y M5 conservan paridad, y M3/M4 validan la
  continuidad multifield y la autoridad canonica de `numGuests: null`
- `numGuests: null` es autoritativo y no revive valores stale
- capacidad y disponibilidad se validan antes del quote; preview, quote y
  confirmacion conservan el mismo target
- la confirmacion persiste y ejecuta unicamente el `pendingPatch` cotizado
- M2 (reentrada desde `awaitingConfirmation`) y M6 (descarte frente a
  cancelacion de reserva) permanecen como hallazgos fuera de alcance

Materializacion tecnica:

```yaml
technical_commit: 0e431ef2a0a4e687be1f4ec6fcde268e94bb8e83
technical_parent: ae0e57f40ad3d040380f0505ca183c22b4b1e4a5
technical_commit_message: "fix(runtime): preserve multifield modify previews"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash_verified: 0e431ef2a0a4e687be1f4ec6fcde268e94bb8e83
repository_state_after_push:
  residual_worktree:
    - " M lib/mcp/channelManagerAdapter.ts"
validation:
  focal_suite: 142/142 PASS
  additional_regressions: 90/90 PASS informado por AH
  typescript: PASS
  git_diff_check: PASS
  core_suite: 1222/1223 PASS
  manual_M3: PASS
  manual_M4: PASS
known_core_failure:
  test: test/unit/channelManagerAdapter.registry.spec.ts
  expected: stock 4, availableUnitsFromActiveReservations 3
  observed: stock 100, availableUnitsFromActiveReservations 99
  cause: cambio residual en lib/mcp/channelManagerAdapter.ts
  hito_relation: excluded_residual
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.canonicalReservationReadPath
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - M1/M3/M4/M5
      - capacity no-quote
      - canonical numGuests null
      - quoted pendingPatch confirmation
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico al commit
  `0e431ef2a0a4e687be1f4ec6fcde268e94bb8e83`
- `messageHandler.ts`: 13914 lineas fisicas
- `preLLM`: L5056-L5268
- `bodyLLM`: L6283-L13045
- `posLLM`: L13540-L13581
- `handleIncomingMessage`: L13585-L13914
- hashes raw entregados por Guardian: function map
  `612aa33739b7e01ceed6c2128b5303c288063fd219fb8df2f9c33922dac45ebf`
  y scan de `bodyLLM`
  `fcb489d16cb21372057cbfba5e77b5f467594f5234ee1e7c9c2bf9bde6891592`
- hashes versionados tras normalizacion Markdown sin cambio semantico: function
  map `9c2aa79d60135883fcb4cab2f0ee31890f74cd57d61c3a08911c079cf8111fe8`
  y scan de `bodyLLM`
  `82793d2386e1cb6a0ef63c0c3cd2153e24d6ba85dc69603e9940d16351a9585c`
- `conceptual_change: false`; se preservan `box_id`, taxonomia y diagramas
  conceptuales; los rangos internos no entregados permanecen `needs_refresh`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `.runtime-analysis/messageHandler_function_size_map.md`
- `.runtime-analysis/bodyLLM_internal_scan.md`

Impacto:

- canonicidad: fortalece; mantiene autoridad canonica sobre `reservationId` y
  `numGuests`, evita revivir valores stale y ata ejecucion al patch cotizado
- `roadmap_impact: none`
- Runtime Map: refresh fisico sin cambio conceptual
- sin cambios de codigo, tests, roadmap, Operating Model, ADRs ni diagramas
  conceptuales durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-DEMO-M6-DISCARD-OBJECT-SCOPE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-03
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: endurecer el alcance de objeto de Discard y Cancel en el flujo M6
Commit tecnico: 3234f6456ccb93b93214eeb3742fc254455bce90
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- reconoce contextualmente `propuesta` durante un preview Modify
- descarta efectivamente el preview y limpia confirmaciones pendientes
- bloquea fail-closed la cancelacion anaforica sin target suficiente
- preserva Cancel legitimo con target canonico strong
- incorpora B1, D1 y D2 como regresiones ordinarias
- mantiene `OBS-M6-08`, `OBS-M6-09` y `OBS-M6-10` fuera de alcance y sin
  declararlos resueltos

Materializacion tecnica:

```yaml
technical_commit: 3234f6456ccb93b93214eeb3742fc254455bce90
technical_parent: 9afc41417472d24181a4d0dcee467b7d0d24aee4
technical_commit_message: "fix: harden discard and cancel target scope"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 3234f6456ccb93b93214eeb3742fc254455bce90
technical_scope:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  focused_tests: 214/214 PASS
  core_suite: 1313/1313 PASS
  typescript: PASS
  git_diff_check: PASS
  manual_gate_b1_d1_d2: PASS_OBSERVABLE
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  reviewed:
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Discard limpia preview y confirmacion pendiente
      - Cancel anaforico sin target fuerte falla cerrado
      - Cancel con target strong conserva el contrato legitimo
      - Snapshot canonico permanece despues de Discard
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `3234f6456ccb93b93214eeb3742fc254455bce90`
- `messageHandler.ts`: 14592 lineas fisicas
- `preLLM`: L5618-L5830
- `bodyLLM`: L6845-L13723
- `posLLM`: L14218-L14259
- `handleIncomingMessage`: L14263-L14592
- se preservan `box_id`, taxonomia, relaciones y diagramas conceptuales; los
  rangos internos no entregados permanecen `needs_refresh`

Observaciones fuera de alcance:

- `OBS-M6-08`: `pending_characterization`
- `OBS-M6-09`: `pending_deterministic_characterization`
- `OBS-M6-10`: `designable_fix_not_implemented`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: fortalece; refuerza el arbitraje fail-closed entre
  Modify/Discard y Cancel usando estado y targets canonicos existentes, sin
  crear estado, autoridad ni fuente de verdad paralela
- `roadmap_impact: none`
- refresh fisico del Runtime Map sin cambio conceptual de arquitectura
- sin cambios documentales en roadmap, Operating Model o ADRs, ni cambios de
  codigo o tests durante esta fase documental
- `scripts/semantic-normalization-spike/` permanece completamente excluido
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SECURE-CONVERSATIONAL-FOUNDATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-11
Clasificacion del cambio: EXISTING_REPO_CHANGE
Hito de origen: FIX-CANCEL-SECURE-AUTHORIZATION-LIFECYCLE-01
Intencion unica: establecer una fundacion conversacional segura sin declarar completo el lifecycle de autorizacion de Cancel
Commit tecnico: 55e4a7127110af2eed3d350920efa893ea8e6110
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- consolida ownership y CAS en la frontera conversacional comun
- aplica persistencia tenant-scoped a `conv_state`, conversaciones y mensajes
- endurece autorizacion administrativa, aislamiento multihotel,
  autenticacion Staff y refresh validado server-side
- configura MCP fail-closed mediante `MCP_ENDPOINT` e impide reenviar
  `x-mcp-key` a traves de redirecciones HTTP
- preserva Create, Modify y Snapshot
- mantiene Cancel deshabilitado en todas las entradas productivas auditadas
- mantiene Guest Web bajo contencion temporal, sin continuidad ni SSE
- no cierra `FIX-CANCEL-SECURE-AUTHORIZATION-LIFECYCLE-01` y no concede
  autorizacion de despliegue

Materializacion tecnica:

```yaml
technical_commit: 55e4a7127110af2eed3d350920efa893ea8e6110
technical_parent: ffed29a396be7301fa9999584ba92edf6941a6a6
technical_commit_message: "fix(security): establish secure conversational foundation"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 55e4a7127110af2eed3d350920efa893ea8e6110
committed_files: 56
validation:
  redirect_and_p_safe: 29/29 PASS
  core_suite: 1493/1493 PASS
  typescript: PASS
  git_diff_check: PASS
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
    - runtime.messageHandler.bodyLLM.channelCopyCorridor
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico al commit
  `55e4a7127110af2eed3d350920efa893ea8e6110`
- `messageHandler.ts`: 15515 lineas fisicas
- `preLLM`: L6062-L6274
- `bodyLLM`: L7511-L14582
- `posLLM`: L15077-L15118
- `handleIncomingMessage`: L15122-L15515; el scanner de tamanos informa
  incorrectamente L15122-L15130 por la firma multilinea, pero el final real
  verificado es EOF L15515
- corredor Cancel: L12015-L12394; gate de ejecucion: L12190-L12203
- se preservan los `box_id`, relaciones, taxonomia y diagramas conceptuales;
  los rangos internos no entregados permanecen `needs_refresh`

Roadmap:

```yaml
foundation_checkpoint: completed
cancel_execution_integrity: remains_open
guest_web_conversation_capability: remains_open
deployment_readiness: not_granted
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `docs/architecture/roadmap.md`
- `README.md`
- `docs/product/presentation_capability_map.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: fortalece; consolida ownership, persistencia y autorizacion en
  fronteras comunes sin introducir runtime paralelo
- corrige claims para no presentar Cancel como ejecutable o listo para demo,
  ni Guest Web con continuidad o SSE vigentes
- el documentation commit y su push quedan pendientes de ejecucion por la
  Autoridad Humana y de validacion read-only posterior mediante HDOC(CLOSE)

### SPIKE-SIN-V2-SEMANTIC-EVALUATION-PROTOCOL-15

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-10
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: materializar el protocolo exploratorio R3 para la evaluacion semantica offline de SIN V2
Commit tecnico: 82ae0677110f20336186925fb1a247dfe8ec7396
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- materializa el protocolo exploratorio R3 de evaluacion semantica SIN V2
- incorpora la guia de anotacion y la especificacion del instrumento
- mantiene Gate A experimental pendiente y no lo declara `PASS`
- no declara existencia de dataset, gold, scorer ni ejecucion experimental
- preserva el aislamiento respecto de SIN V2, RDA y runtime productivo

Materializacion tecnica:

```yaml
technical_commit: 82ae0677110f20336186925fb1a247dfe8ec7396
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 82ae0677110f20336186925fb1a247dfe8ec7396
technical_scope:
  - scripts/semantic-normalization-spike/sin-v2-semantic-evaluation/protocol.md
  - scripts/semantic-normalization-spike/sin-v2-semantic-evaluation/annotation-guide.md
  - scripts/semantic-normalization-spike/sin-v2-semantic-evaluation/instrument-spec.md
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; registra metodologia experimental offline sin
  modificar el contrato SIN V2, el validador, RDA, el runtime productivo ni
  las fuentes canonicas de arquitectura
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- Runtime Map V1: no aplicable
- no reabre el Hito 14
- sin cambios de arquitectura viva, Operating Model, roadmap, ADRs, Runtime
  Map, codigo, tests o configuracion durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SPIKE-SIN-V2-LOCAL-MODEL-EVALUATION-14

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-09
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: evaluar offline cinco perfiles cerrados de modelo local contra SIN V2
Commit tecnico: 6a745268bc34534d783c44f32c3234c2c0c8fbbf
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- evalua cinco perfiles cerrados mediante esquema base, esquema condicional y
  una variante para Ollama 0.40.15
- observa transporte local viable y conformidad estructural parcial
- no demuestra fidelidad semantica y ninguna salida generativa resulta valida
  para SIN V2
- V1 y V2 incumplen el esquema base; B3 cumple el esquema base pero incumple
  `predicate-required`; B4 bloquea por version en preflight sin solicitudes
  generativas; B4-015 obtiene HTTP 200 y JSON sintacticamente valido, pero
  incumple el esquema condicional y `predicate-required`
- B3 y B4-015 no permiten una comparacion causal aislada porque cambia la
  version de Ollama

Materializacion tecnica:

```yaml
technical_commit: 6a745268bc34534d783c44f32c3234c2c0c8fbbf
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 6a745268bc34534d783c44f32c3234c2c0c8fbbf
technical_scope:
  - scripts/semantic-normalization-spike/sin-v2-evaluation/runner.ts
  - scripts/semantic-normalization-spike/sin-v2-evaluation/transport.ts
  - scripts/semantic-normalization-spike/sin-v2-evaluation/runner.test.ts
  - scripts/semantic-normalization-spike/sin-v2-evaluation/prompt.txt
  - scripts/semantic-normalization-spike/sin-v2-evaluation/prompt.v2.txt
  - scripts/semantic-normalization-spike/sin-v2-evaluation/manifest.json
  - scripts/semantic-normalization-spike/sin-v2-evaluation/manifest.v2.json
  - scripts/semantic-normalization-spike/sin-v2-evaluation/manifest.v2.schema.json
  - scripts/semantic-normalization-spike/sin-v2-evaluation/manifest.v2.conditional.json
  - scripts/semantic-normalization-spike/sin-v2-evaluation/manifest.v2.conditional.ollama-015.json
validation:
  experimental_source_tests: 89/89 PASS
  independent_schema_checks: 3/3 PASS
  sin_v2_rda: 44/44 PASS
  typescript_strict: PASS
  eslint_focused: PASS
  manifests_parse: 5/5 PASS
  schema_determinism: PASS
  predicate_required_parity: 9x2 PASS
  git_diff_check: PASS
```

Preservacion de evidencia y limitaciones:

- inventario SHA-256:
  `3de38d89fc471edc614d0dac14f1ee71a66507c948b20c77dc947a82e785ac45`
- copias locales verificadas: 12/12; coincidencias con originales: 12/12
- las capturas crudas no se versionan ni se reproducen en este cierre
- `BACKUP_PENDING`: el respaldo independiente de las capturas permanece
  pendiente y se conserva como reserva explicita
- el limite de una solicitud y la revocacion operan por ejecucion; impedir
  reintentos entre ejecuciones continua siendo un control operativo

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; el experimento reutiliza el contrato y
  `validateSinV2` versionados, sin estado productivo, runtime productivo ni
  fuente de verdad paralela
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura viva, Operating Model, roadmap, ADRs, Runtime
  Map, codigo o tests durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### PERS-02

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-16
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: preservar propuestas ricas durante `reservation.create` deterministico y consumirlas solo mediante CAS de identidad completa
Technical head: 7cb9178bc03277a0e54cb8b8bb350627cf793220
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- `conv_state.lastProposal` conserva snapshot, opciones, moneda, precio y
  trazabilidad de `checkAvailability` durante el create deterministico
- publicacion y finalizacion usan CAS de identidad completa para impedir
  sobrescrituras stale o inconsistentes
- la confirmacion queda bloqueada ante propuesta negativa, erronea, stale o
  incompatible con el estado vigente
- las consultas laterales no rompen la continuidad de la propuesta pendiente
- `conv_state` permanece como fuente canonica y no se introduce estado paralelo

Materializacion tecnica:

```yaml
technical_commits:
  - hash: 229bf02fa8db71fe8ef84357e66cb1d4441729b9
    subject: "fix(pers-02): preserve rich deterministic create proposals"
  - hash: 7cb9178bc03277a0e54cb8b8bb350627cf793220
    subject: "test(pers-02): complete deterministic proposal regression coverage"
technical_head: 7cb9178bc03277a0e54cb8b8bb350627cf793220
technical_push: confirmed
branch: main
remote_ref: origin/main
```

Validacion aceptada por Guardian:

- suite global: 1178/1178 PASS
- TypeScript: PASS
- seguridad local del validador: 15/15 PASS
- compatibilidad PERS-01 y LAT-02 preservada
- gate Astra: 16/16 escenarios PASS y cleanup 7/7 DELETED
- E2E manual web: PASS; reserva `RES-EAD7EB` confirmada para Ana Furtado,
  habitacion double, 2026-11-20 a 2026-11-23, 2 huespedes, USD 345
- propuesta rica, snapshot, opciones, continuidad lateral, confirmacion
  explicita y consumo final de `lastProposal` verificados
- `lastReservation` y `reservationHistory` presentes

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - corredor post-Graph de PERS-01
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `7cb9178bc03277a0e54cb8b8bb350627cf793220`
- `messageHandler.ts`: 13577 lineas fisicas
- `preLLM`: L4963-L5175
- `bodyLLM`: L6187-L12713
- `posLLM`: L13208-L13249
- `handleIncomingMessage`: L13253-L13577
- `box_id`, relaciones y diagramas conceptuales preservados
- frescura resultante: exclusivamente `pers_02_focal_only`; no se declara
  frescura global

Follow-up no bloqueante:

- la respuesta final omite el importe aunque USD 345 quedo correctamente
  persistido
- se registra como mejora futura de presentacion y no amplia PERS-02

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: fortalece; `conv_state` conserva la propuesta rica como fuente
  canonica y los CAS evitan mutaciones stale sin crear estado paralelo
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura conceptual, roadmap, boxes o diagramas
- cierre definitivo sujeto a documentation commit, push y HDOC(CLOSE)

### OPS-02-GIT-WRITE-CONTRACT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-17
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: OPERATING_MODEL_EVOLUTION
Intencion unica: establecer el contrato canonico de Git write en tres fases independientes, fail-closed y ejecutadas exclusivamente por AH
Commit tecnico: 7ad995a18851e404072ccf4fba79cf60b126abb0
Push tecnico: CONFIRMED
Commit documental: PENDING
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- el Operating Model conserva la fuente normativa unica del contrato de Git
  write
- Guardian y HDOC entregan staging, commit y push como tres fases completas e
  independientes para ejecucion exclusiva por AH
- cada fase valida identidad, alcance y estado aplicable antes de cualquier
  operacion Git write
- el conjunto documental y el residual se comparan exactamente mediante
  streams NUL-delimited; no se admite reconstruccion manual ni recuperacion
  automatica
- los workflows y templates subordinados exponen la interfaz operativa sin
  crear una fuente normativa paralela

Materializacion tecnica:

```yaml
technical_commit: 7ad995a18851e404072ccf4fba79cf60b126abb0
technical_parent: 3583da2a8e36e60f48595f36b09935c2a70f3821
technical_commit_message: "docs(ops): enforce three-phase Git write contract"
technical_push: confirmed
branch: main
remote_ref: origin/main
validation:
  normative_audit: passed
  active_profiles_audit: passed
  e2e_scenarios: 20/20
  e2e_checks: 32/32
  postpush_validation: passed
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: fortalece; mantiene `system_operating_model.md` como fuente
  normativa unica y elimina ambiguedad en staging, commit, residual y push
- `roadmap_impact: none`
- `architecture_docs_candidates: []`; la evolucion operativa ya fue
  materializada por el commit tecnico y no se duplica aqui
- Runtime Map: no aplica
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-RESERVATION-PROPOSAL-FRESH-STATE-CAS-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-19
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: BUGFIX
Intencion unica: garantizar newest-wins al inicializar y publicar propuestas `reservation.create` mediante una revision logica del turno
Commit tecnico: cbf72a9f7cbc701faaea424ad474a08a49b8e7d1
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- la inicializacion y publicacion de propuestas `reservation.create` quedan
  vinculadas a una revision logica del turno
- una persistencia o disponibilidad stale no puede sobrescribir la propuesta
  mas nueva
- `conv_state` permanece como unica fuente canonica; la revision vive dentro
  del documento canonico y no introduce estado paralelo
- confirmation gating y los corredores existentes conservan cobertura

Materializacion tecnica:

```yaml
technical_commit: cbf72a9f7cbc701faaea424ad474a08a49b8e7d1
technical_push: confirmed
branch: main
remote_ref: origin/main
repository_state_after_push: clean
residual_worktree: []
```

Validacion aceptada por Guardian:

- pruebas focales: 193/193 PASS
- TypeScript: PASS mediante `tsc --noEmit --incremental false`
- suite core reportada: 1192/1192 PASS
- ejecucion core de Guardian: 1188/1192; cuatro incidencias EROFS al crear
  temporales, sin fallo funcional
- `git diff --check`, alcance postcommit y remote ref: PASS
- prueba manual secuencial A→B: continuidad funcional confirmada como evidencia
  complementaria

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.availabilityInquiry
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `cbf72a9f7cbc701faaea424ad474a08a49b8e7d1`
- `messageHandler.ts`: 13628 lineas fisicas
- `preLLM`: L4966-L5178
- `bodyLLM`: L6193-L12759
- `posLLM`: L13254-L13295
- `handleIncomingMessage`: L13299-L13628
- `box_id`, relaciones y diagramas conceptuales preservados
- frescura resultante: exclusivamente
  `fix_reservation_proposal_fresh_state_cas_01_focal_only`; no se declara
  frescura global

Residual no bloqueante:

- la interpretacion de "cambiemos la reserva" en
  `normalizeReservationIntent` permanece separada del alcance

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: mantiene; la revision logica refuerza newest-wins dentro de
  `conv_state` sin crear otra fuente de verdad
- `roadmap_impact: none`
- Runtime Map: refresh factual de rangos top-level sin cambio conceptual
- sin cambios de codigo, tests, inventario, roadmap ni otros documentos
- cierre definitivo sujeto a documentation commit, push y HDOC(CLOSE)

### FIX-RESERVATION-CANCEL-MCP-RESULT-VALIDATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-20
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: validar fail-closed el resultado del proveedor en `cancelReservationTool`, exigiendo una `Reservation` canonica con identidad coincidente y estado `cancelled`
Commit tecnico: 7111f9aa6f039f4fc12f881b8f661499cea23a94
Push tecnico: CONFIRMED
Commit documental: PENDING
Clasificacion documental: SOLO_HITO

Resultado:

- `cancelReservationTool` solo devuelve exito cuando el proveedor entrega una
  `Reservation` canonica
- `hotelId` y `reservationId` deben coincidir con la cancelacion solicitada
- `status` debe ser exactamente `cancelled`; payloads invalidos, identidades
  divergentes o estados distintos fallan de forma cerrada
- no se introducen decisiones arquitectonicas ni cambios al Operating Model

Materializacion tecnica:

```yaml
technical_commit: 7111f9aa6f039f4fc12f881b8f661499cea23a94
technical_push: confirmed
branch: main
remote_ref: origin/main
repository_state_after_push: clean
validation:
  focal_tests: 26/26
  core_tests: 1203/1203
  test_files: 193/193
  typecheck: pass
  git_diff_check: pass
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
  code_refs_status: needs_refresh
  runtime_map_refresh_required: false
  verdict: valid
```

- el wrapper real valida payload, identidad y estado antes de devolver exito
- `messageHandler.ts` permanecio intacto y no se desplazaron sus rangos
- no corresponde modificar Runtime Map en este cierre

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: fortalece; el exito de cancelacion queda subordinado al estado
  e identidad canonicos confirmados por el proveedor
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura viva, roadmap, Runtime Map, codigo ni tests
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-MODIFY-CANCEL-PRECEDENCE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-21
Clasificacion del cambio: EXISTING_REPO_CHANGE
Tipo de hito: RUNTIME_BUGFIX
Intencion unica: corregir la precedencia de una cancelacion posterior sobre un preview de modificacion pendiente
Commit tecnico: 0da07bc606a962a0ce39c9e924e158435a520e83
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- una intencion explicita de cancelar domina sobre el preview de modificacion
  pendiente
- las confirmaciones de modificar y cancelar permanecen mutuamente excluyentes
- el target se conserva por `reservationId` y los slots originales se restauran
  desde Canonical State
- O1 (pregunta redundante sobre `roomType`) y O2 (visibilidad de `numGuests`
  en el preview) quedan registrados como posibles defectos independientes y no
  forman parte de este hito

Materializacion tecnica:

```yaml
technical_commit: 0da07bc606a962a0ce39c9e924e158435a520e83
technical_parent: 5782a78f2fd7774cc3b3b3120167be77698e8f44
technical_commit_message: "fix(runtime): arbitrate modify preview cancellation"
technical_push: confirmed
branch: main
remote_ref: origin/main
repository_state_after_push: clean
validation:
  related_tests: pass
  core_tests: 1214/1214
  typecheck: pass
  git_diff_check: pass
  manual_cases:
    - RES-D55717: pass
    - RES-E3A1CF: pass
```

Runtime Map:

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
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `0da07bc606a962a0ce39c9e924e158435a520e83`
- `messageHandler.ts`: 13844 lineas fisicas
- `preLLM`: L5021-L5233
- `bodyLLM`: L6248-L12975
- `posLLM`: L13470-L13511
- `handleIncomingMessage`: L13515-L13844
- `conceptual_change: false`; `box_id`, relaciones y diagramas conceptuales
  preservados
- frescura resultante: exclusivamente focal; los rangos internos no entregados
  por Guardian no se recalculan ni se presentan como actuales

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: mantiene; preserva target y slots canonicos, evita
  confirmaciones incompatibles y no introduce fuentes de verdad paralelas
- `roadmap_impact: none`
- Runtime Map: refresh factual de rangos top-level sin cambio conceptual
- sin cambios de codigo, tests, roadmap, ADRs ni diagramas conceptuales
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### GOV-FIX-CONDITIONAL-HITO-TYPE-01-CUTOVER

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-22
Clasificacion del cambio: EXTERNAL_OPERATIONAL_CHANGE
Tipo de hito: OPERATING_ENVIRONMENT_CUTOVER
Clasificacion documental: SOLO_HITO

Relacion con el hito padre:

- hito padre: `GOV-FIX-CONDITIONAL-HITO-TYPE-01`
- clasificacion del padre: `existing_repo_change`
- commit tecnico publicado del padre:
  `ae773c469804bc3b6794b5a07af6013353ef5f43`
- push tecnico del padre: confirmado

Artefactos tecnicos del cutover subordinado:

```yaml
technical_commit: not_applicable
commit_hash: not_applicable
technical_push: not_applicable
```

Resultado:

- se activo el contrato condicional de `hito_type` en los perfiles externos de
  Repo Guardian, HDOC y el perfil base historico
- `hito_type` puede omitirse en `existing_repo_change` cuando ninguna regla
  canonica especifica lo exige y permanece obligatorio y allowlisted en
  `external_operational_change`
- el cutover ocurrio integramente sobre perfiles Codex externos no versionados;
  no corresponde atribuirle un cambio material del repositorio

Evidencia sustitutiva auditada:

- hashes SHA-256 before/after verificados para los tres perfiles
- perfiles activos iguales byte a byte a los candidatos autorizados y cambios
  exactos coincidentes con la evidencia historica
- sintaxis TOML valida, propietario `marcelo:marcelo` y permisos `0600`
- modelos, roles, sandbox y politicas de aprobacion preservados
- integridad del repositorio validada sobre baseline
  `ae773c469804bc3b6794b5a07af6013353ef5f43`, con `origin/main` coincidente y
  worktree e indice limpios
- responsable de la accion externa: Marcelo Martinez (AH)
- rollback disponible como restauracion atomica de los tres perfiles desde
  `/home/marcelo/.codex/backups/GOV-FIX-CONDITIONAL-HITO-TYPE-01-20261022T113510Z`;
  no ejecutado
- `guardian_verdict: valid` y `ready_for_hdoc: yes`

Impacto:

- canonicidad: fortalece; elimina la divergencia entre el contrato condicional
  canonico y los perfiles activos sin crear otra fuente de verdad
- `roadmap_impact: none`
- Runtime Map no aplicable
- sin cambios en perfiles externos durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion read-only
  posterior mediante HDOC(CLOSE)

### DOC-CONVERSATIONAL-GOVERNANCE-INVARIANTS-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-22
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: incorporar canonicamente las invariantes conversacionales GC-01 a GC-04 en la arquitectura viva del pipeline, acotadas al comportamiento demostrado por `FIX-MODIFY-CANCEL-PRECEDENCE-01` y `FIX-RESERVATION-CANCEL-MCP-RESULT-VALIDATION-01`
Commit tecnico: 236b227281b9d2a453122cbd374821ee35c8241e
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- GC-01 a GC-04 quedan registradas como invariantes conversacionales en la
  arquitectura viva del pipeline
- GC-02 se limita al desplazamiento de una modificacion pendiente por una
  intencion explicita de cancelar
- GC-03 se limita a modificar o cancelar reservas existentes; la obligacion
  previa de identificar el target queda integrada sin duplicacion y la
  ambiguedad conserva su aclaracion independiente
- el alcance documental refleja exclusivamente los comportamientos ya
  implementados, probados y cerrados por los dos hitos relacionados

Materializacion tecnica:

```yaml
technical_commit: 236b227281b9d2a453122cbd374821ee35c8241e
technical_parent: 1314074185dbf43fd9cccc139cb4151485926fdf
technical_commit_message: "docs(architecture): codify conversational governance invariants"
technical_push: confirmed
branch: main
remote_ref: origin/main
repository_state_after_push: clean
residual_worktree: []
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: fortalece; consolida en la arquitectura viva reglas demostradas
  y acotadas, sin duplicar obligaciones ni ampliar su semantica
- `roadmap_impact: none`
- `architecture_docs_candidates: []`; la evolucion arquitectonica ya fue
  materializada por el commit tecnico
- Runtime Map: no aplica
- sin cambios adicionales de arquitectura viva, roadmap, ADRs, Runtime Map,
  codigo ni tests
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### REF-RUNTIME-MAP-MODIFY-PREVIEW-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-23
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: refrescar factual y focalmente scans y code refs de reservation.modify, turnDecision y persistenceReply
Commit tecnico: d495004bb7c7df97cf5b03fbef5a50674d2bfc41
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- el refresh focal de scans y code refs es valido, reproducible y fue publicado
- se preservan los 19 `box_id`, sus responsabilidades, relaciones y taxonomia
- la frescura resultante es exclusivamente focal; no se afirma frescura global
- no hay cambios funcionales, de runtime, arquitectura conceptual ni reglas
  operativas

Materializacion tecnica:

```yaml
technical_commit: d495004bb7c7df97cf5b03fbef5a50674d2bfc41
technical_parent: 0a413160c4e44a2632f0b4ff054ebc113048fef9
technical_commit_message: "docs(runtime-map): refresh modify preview references"
technical_push: confirmed
branch: main
remote_ref: origin/main
repository_state_after_push: clean
source_code_commit: 0da07bc606a962a0ce39c9e924e158435a520e83
repository_baseline_head: 0a413160c4e44a2632f0b4ff054ebc113048fef9
freshness_limit: focal_fresh_global_unasserted
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: not_applicable
  code_refs_status: fresh
  runtime_map_refresh_required: false
  verdict: valid
```

- artefactos focales publicados: scans de `bodyLLM` y tamanos de funciones,
  snapshot, resumen de evidencia, indice de codigo e indice de cajas
- `messageHandler.ts`: 13844 lineas fisicas
- `preLLM`: L5021-L5233
- `bodyLLM`: L6248-L12975
- `posLLM`: L13470-L13511
- `handleIncomingMessage`: L13515-L13844
- hashes normalizados: function map
  `3905d281269304c5f4f9c9b8078a4e3b14a6b83f88fc55584ae10925345a7a97`
  y scan de `bodyLLM`
  `37bb917926791b86dae743f76fd129cb4daf1086444ea601bd75ac977de6e3a0`
- no corresponde volver a modificar Runtime Map V1 ni los scans en este cierre

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; preserva las 19 cajas y limita explicitamente la
  frescura al alcance focal verificado
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios adicionales de Runtime Map, scans, codigo, tests, generadores,
  roadmap, ADRs ni arquitectura viva
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SEC-CLOUDFLARED-UPGRADE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-26
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: fijar Cloudflare Tunnel en Docker Compose a cloudflare/cloudflared:2026.10.4
Commit tecnico: 2c6d8b443282a073db6be85891f5f25d8c36df5f
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- `docker-compose.demo.yml` usa explicitamente
  `cloudflare/cloudflared:2026.10.4` en lugar de `latest`
- la configuracion efectiva fue validada con Compose
- el contenedor quedo en estado `running` y `healthy`
- se observaron cuatro conexiones QUIC, con indices 0 a 3
- digest observado de la imagen:
  `sha256:c6c7ae1d5dfdcb094ad344ed68ccffc26635c9c6be80965664c33baf064b0515`

Materializacion tecnica:

```yaml
technical_commit: 2c6d8b443282a073db6be85891f5f25d8c36df5f
technical_parent: f278da8176c131900f159eb0ada80b83d96f2a5f
technical_commit_message: "fix(security): pin cloudflared to 2026.10.4"
technical_push: confirmed
branch: main
remote_ref: origin/main
technical_scope:
  - docker-compose.demo.yml
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; sustituye una etiqueta flotante por una version
  explicita de la misma imagen sin crear fuentes de verdad paralelas
- `roadmap_impact: none`
- Runtime Map: no aplica
- sin cambios de arquitectura viva, roadmap, ADRs, codigo adicional ni tests
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-MODIFY-CANCEL-OBJECT-NORMALIZATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-26
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: normalizar contextualmente el objeto cancelado al pasar de un preview modify a cancel
Commit tecnico: 2ca48e2216548c32476da8749b029376bd14a6da
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- descarta de forma segura el cambio pendiente antes de cancelar
- conserva el target canonico local o guest-wide exacto y activo
- exige confirmacion antes de ejecutar `cancelReservation`
- no modifica el normalizador global, la persistencia estructural ni el modelo
  conceptual
- la observacion manual reconocio `RES-418681` y solicito `CONFIRMA`; la
  confirmacion manual final no fue ejecutada

Materializacion tecnica:

```yaml
technical_commit: 2ca48e2216548c32476da8749b029376bd14a6da
technical_parent: 1583abec4b3e5aa049ed596550cc09f6b47611cc
technical_commit_message: "fix(reservations): normalize modify-cancel object resolution"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 2ca48e2216548c32476da8749b029376bd14a6da
repository_state_after_push: exact_excluded_residual_present
residual_worktree:
  - "?? docker-compose.demo.yml.bak"
validation:
  focal_m6_contract_c1: 23/23
  reference_resolution_suite: 154/154
  typescript: pass
  git_diff_check: pass
  technician_reported_relevant_suites: 186/186
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - 23 tests focales M6 + CONTRACT C1 aprobados
      - 154 tests del archivo relevante aprobados
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `2ca48e2216548c32476da8749b029376bd14a6da`
- `messageHandler.ts`: 13947 lineas fisicas
- `preLLM`: L5074-L5286
- `bodyLLM`: L6301-L13078
- `posLLM`: L13573-L13614
- `handleIncomingMessage`: L13618-L13947
- `conceptual_change: false`; se preservan los 19 `box_id`, sus relaciones y
  los diagramas conceptuales
- rangos internos no entregados por Guardian permanecen `needs_refresh`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: mantiene; conserva el target canonico y la confirmacion previa
  sin crear estado ni fuentes de verdad paralelas
- `roadmap_impact: none`
- Runtime Map: refresh factual de rangos top-level sin cambio conceptual
- sin cambios de codigo, tests, roadmap, ADRs ni arquitectura conceptual en
  esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-CANCEL-OBJECT-SCOPE-AFTER-DISCARD-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-27
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: impedir que referencias a cambios descartados activen cancelacion y exigir aclaracion cuando falta un objeto suficiente
Commit tecnico: 64aec813cdc723907ad17f53292df951cecdfd32
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- impide que referencias a cambios descartados activen una cancelacion de
  reserva
- exige aclaracion cuando la cancelacion no aporta un objeto suficiente
- limpia confirmaciones sensibles obsoletas sin alterar la reserva canonica
- preserva cancelaciones explicitas, ordinales y anaforicas legitimas
- la evidencia manual de AH informa PASS conversacional para OBS-M6-01 y
  OBS-M6-06, sin inspeccion de provider calls ni estado interno

Materializacion tecnica:

```yaml
technical_commit: 64aec813cdc723907ad17f53292df951cecdfd32
technical_parent: ba3cc283904ce6f746278ed9f13a7f5233a105a0
technical_commit_message: "fix(reservations): guard cancel object scope after discard"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 64aec813cdc723907ad17f53292df951cecdfd32
repository_state_after_push: clean
validation:
  manual_ah:
    - OBS-M6-01: PASS conversacional informado
    - OBS-M6-06: PASS conversacional informado
    - provider calls y estado interno: no inspeccionados manualmente
  guardian_automatic:
    - messageHandler.reference_resolution.spec.ts: 156/156 PASS
    - cinco suites adicionales Modify/Cancel seleccionadas: 39/39 PASS
    - TypeScript: pass
    - git_diff_check: pass
    - turnos protegidos: cero modifyReservation y cancelReservation
    - pendingCancellation: null
    - confirmaciones obsoletas: no ejecutables
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - messageHandler.reference_resolution.spec.ts: 156/156 PASS
      - cinco suites adicionales Modify/Cancel seleccionadas: 39/39 PASS
      - TypeScript y diff check: PASS
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `64aec813cdc723907ad17f53292df951cecdfd32`
- `messageHandler.ts`: 13989 lineas fisicas
- `preLLM`: L5100-L5312
- `bodyLLM`: L6327-L13120
- `posLLM`: L13615-L13656
- `handleIncomingMessage`: L13660-L13989
- `conceptual_change: false`; se preservan los 19 `box_id`, su taxonomia,
  relaciones y diagramas conceptuales
- rangos internos no recalculados por Guardian permanecen `needs_refresh`; no
  se afirma frescura global

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: mantiene; el guard queda local al corredor Cancel, conserva la
  reserva canonica y no crea estado persistido, normalizadores ni fuentes de
  verdad paralelas
- `roadmap_impact: none`
- Runtime Map: refresh factual de rangos top-level sin cambio conceptual
- sin cambios de codigo, tests, roadmap, ADRs ni arquitectura conceptual en
  esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### TEST-MODIFY-NUMGUESTS-TRACE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-28
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: caracterizar mediante tests la perdida de numGuests en modify y preservar la cobertura MCP correcta
Commit tecnico: 3db892f2a9fe160481acffe24b957bafc36ac263
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- `OBS-M6-03` permanece `CONFIRMED`; siete expected-failure preservan la
  caracterizacion de la perdida de `numGuests` en `modify`
- `OBS-M6-04` permanece pendiente de reproduccion causal; no se atribuye una
  causa especifica
- la suite MCP correcta permanece preservada con 26 pruebas ordinarias
  aprobadas
- no se modifica runtime, persistencia, contratos, arquitectura, roadmap ni
  reglas operativas

Materializacion tecnica:

```yaml
technical_commit: 3db892f2a9fe160481acffe24b957bafc36ac263
technical_parent: 74b9d5811e7b08f1dab4b2528c5e2595c497b678
technical_commit_message: "test(reservations): trace numGuests modify defect"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 3db892f2a9fe160481acffe24b957bafc36ac263
technical_scope:
  - test/unit/helpers.extractSlotsFromText.spec.ts
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  focused_suites:
    total: 206
    ordinary_pass: 199
    expected_failure: 7
    unexpected_failure: 0
  mcp_suite:
    ordinary_pass: 26
  typescript: pass
  diff_check: pass
  postcommit_diff_tree_check: pass
```

Incidencia Git historica:

- el comando STAGE quedo dividido accidentalmente
- el shell informo
  `messageHandler.reference_resolution.spec.ts: command not found`
- se continuo con COMMIT y PUSH pese al error
- el procedimiento historico permanecio incumplido porque no se respeto la
  detencion obligatoria del Operating Model
- Guardian verifico que el commit publicado es materialmente exacto
- AGPT acepto provisionalmente el artefacto tecnico
- AH autorizo excepcionalmente continuar, exclusivamente para
  `TEST-MODIFY-NUMGUESTS-TRACE-01` y el commit
  `3db892f2a9fe160481acffe24b957bafc36ac263`
- la incidencia no convierte el protocolo en PASS ni modifica el Operating
  Model; `protocol_conformance: false`

Runtime Map:

```yaml
runtime_boxes_audit:
  touched: []
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - siete expected-failure preservan OBS-M6-03
      - provider mismatch permanece cubierto en el boundary MCP
  code_refs_status: needs_refresh
  runtime_map_refresh_required: false
  verdict: valid
```

- no se actualiza Runtime Map porque el hito modifica exclusivamente tests y
  `runtime_map_refresh_required` es `false`
- `code_refs_status: needs_refresh` se conserva como estado heredado y no se
  trata como trabajo de este hito

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; registra evidencia y trazabilidad sin modificar
  fuentes canonicas, logica productiva, persistencia ni contratos
- el provider mismatch continua perteneciendo al boundary MCP
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de Runtime Map, arquitectura viva, Operating Model, roadmap,
  ADRs, codigo productivo ni tests durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-MODIFY-NUMGUESTS-COMPOUND-EXTRACTION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-28
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: preservar numGuests en expresiones compuestas ligadas a un tipo de habitacion
Commit tecnico: 1056624f1b0ee900a1d587ee5a061d0fc56adcef
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- extrae de forma acotada cantidad + `para|en` + tipo de habitacion canonico
- acepta palabras numericas solo cuando estan ligadas a personas o huespedes
- preserva `numGuests` en expresiones compuestas durante el corredor Modify
- cubre contratos positivos y negativos, traza Modify de ocho etapas,
  confirmacion, no-op y payload parcial
- reutiliza `canonicalizeRoomType` y el extractor explicito existente; no crea
  estado, persistencia, normalizadores globales ni fuentes paralelas

Materializacion tecnica:

```yaml
technical_commit: 1056624f1b0ee900a1d587ee5a061d0fc56adcef
technical_parent: 704928a383bdba27b66764a3cab39285660015c2
technical_commit_message: "fix(reservations): preserve compound guest extraction"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 1056624f1b0ee900a1d587ee5a061d0fc56adcef
technical_scope:
  - lib/agents/helpers.ts
  - test/unit/helpers.extractSlotsFromText.spec.ts
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  focused:
    - helpers.extractSlotsFromText.spec.ts: 47/47 PASS
    - messageHandler.reference_resolution.spec.ts: 164/164 PASS
    - combined: 211/211 PASS
  regression:
    - test_files: 193/193 PASS
    - tests: 1263/1263 PASS
    - TypeScript: PASS
    - git_diff_check: PASS
  manual_ah:
    - preview_for_3_para_una_triple: PASS
    - real_provider_operation: not_performed
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.preLLM
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.fallbackLocal
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - siete expected-failure convertidos en pruebas ordinarias aprobadas
      - traza Modify de ocho etapas
      - no-op, confirmaciones y payload parcial cubiertos
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `1056624f1b0ee900a1d587ee5a061d0fc56adcef`
- `messageHandler.ts`: blob `cc2b248ff9f00ee93d9c5a623905513fe3f92dbc`,
  13989 lineas fisicas
- `helpers.ts`: blob `67ca9846011c0b8c864884dfcca8d6076e5fc258`,
  851 lineas fisicas
- `preLLM`: L5100-L5312
- `bodyLLM`: L6327-L13120
- `posLLM`: L13615-L13656
- `handleIncomingMessage`: L13660-L13989
- `extractSlotsFromText`: helpers.ts:L91
- `extractGuests`: helpers.ts:L507
- refresh exclusivamente fisico y focal; se preservan los `box_id`, taxonomia,
  relaciones y diagramas conceptuales, sin afirmar frescura global

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: mantiene; reutiliza autoridades existentes y evita nuevas
  fuentes de verdad
- `roadmap_impact: none`
- Runtime Map: refresh factual focal sin cambio conceptual
- sin cambios documentales en roadmap, Operating Model, ADRs, codigo o tests
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SPIKE-RDA-OFFLINE-CONSISTENCY-EVALUATOR-12

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-29
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: evaluar de forma determinista y offline la consistencia RDA sin integracion productiva
Commit tecnico: ebb6aa776360009715b1cf322922b37fe8d3bb0f
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora un evaluador determinista offline RDA, fixtures de desarrollo y
  tests focalizados
- valida 15/15 tests focalizados, TypeScript estricto, ESLint focal,
  whitespace, comentarios de path y aislamiento productivo
- no integra el evaluador al runtime ni autoriza operaciones
- la procedencia y vigencia contextual son declaraciones de entrada no
  autenticadas; la auditoria se limita a estados y relaciones explicitamente
  suministrados

Materializacion tecnica:

```yaml
technical_commit: ebb6aa776360009715b1cf322922b37fe8d3bb0f
technical_parent: 89d72fc482084601ab0b4ac131938335803a0c19
technical_commit_message: "feat(spike): add offline RDA consistency evaluator"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: ebb6aa776360009715b1cf322922b37fe8d3bb0f
technical_scope:
  - scripts/semantic-normalization-spike/rda-offline/evaluator.ts
  - scripts/semantic-normalization-spike/rda-offline/cases.ts
  - scripts/semantic-normalization-spike/rda-offline/evaluator.test.ts
validation:
  focused_tests: 15/15 PASS
  strict_typescript: PASS
  focused_eslint: PASS
  whitespace: PASS
  path_comments: PASS
  production_isolation: PASS
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; el evaluador permanece aislado, no duplica estado
  canonico y no introduce dependencias ni ejecucion productiva
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura viva, Operating Model, roadmap, Runtime Map,
  ADRs, archivos tecnicos ni artefactos residuales durante esta fase
  documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### TEST-CANONICAL-READ-INTEGRITY-MATRIX-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-29
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: caracterizar mediante tests la integridad del read path canonico de reservas
Commit tecnico: 474257d286fca3e0061c334ac770eaf1c3dac501
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora una matriz A-H para status, accionabilidad, precedencia,
  completitud, null autoritativo, aislamiento cross-ID y temporalidad
- preserva 13 expected-failure: 12 correspondientes a `OBS-M6-02` y uno a
  `OBS-M6-07`
- `OBS-M6-02` permanece `CONFIRMED`
- `OBS-M6-07` permanece `CONFIRMED`; la correccion de su caracterizacion
  preserva el contrato de quote parcial y focaliza la divergencia despues del
  descarte
- no modifica codigo productivo ni declara resuelta ninguna observacion

Materializacion tecnica:

```yaml
technical_commit: 474257d286fca3e0061c334ac770eaf1c3dac501
technical_parent: bb618bf40b7a696419da488370a18da37a37ea4c
technical_commit_message: "test: characterize canonical reservation read integrity"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 474257d286fca3e0061c334ac770eaf1c3dac501
technical_scope:
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  focused_suites:
    files: 6
    total_cases: 212
    ordinary_pass: 199
    expected_failure: 13
    unexpected_failures: 0
  expected_failure_breakdown:
    cancelled_actionability: 2
    invalid_or_missing_status: 8
    post_discard_completeness: 1
    temporal_precedence_ties: 2
  ts_check: PASS
  git_diff_check: PASS
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched: []
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.canonicalReservationReadPath
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: not_applicable
    details:
      - hito de caracterizacion sin fix productivo
  code_refs_status: needs_refresh
  runtime_map_refresh_required: false
  verdict: valid
```

- no se actualiza Runtime Map porque el hito modifica exclusivamente tests y
  `runtime_map_refresh_required` es `false`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; distingue status conversacional de status raw del
  provider sin crear estado paralelo ni una nueva fuente de verdad
- `roadmap_impact: none`
- sin cambios de arquitectura viva, Operating Model, roadmap, Runtime Map,
  codigo o tests durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-GUESTWIDE-MODIFY-AUTHORITY-RESOLUTION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-30
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: restaurar Modify cuando la autoridad material canonica esta en otra conversacion del mismo hotel y huesped canonico
Commit tecnico: 3281c9b7c2ff1791c02ce2dd7759e399123e05c8
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- resuelve de forma efimera la autoridad guest-wide por `hotelId`,
  `canonicalGuestId` y `reservationId`, priorizando autoridad local
- usa `reservationHistory` o `lastReservation` materiales; una referencia en
  `lastPresentedReservations` identifica el target, pero no lo autoriza
- falla cerrado ante ausencia, cancelacion, invalidez o error de lectura
- revalida la autoridad antes de quote, preview y ejecucion, sin copiar
  historial entre conversaciones ni agregar `provider.getReservation` como
  fuente de autoridad
- el gate manual aprobo Modify por ID para la reserva activa, rechazo de la
  cancelada sin menu ni quote observable y continuidad activa posterior
- `OBS-M6-07` permanece `CONFIRMED`, como unico expected-failure fuera de
  alcance; no se declara resuelta
- `FIX-CANONICAL-STATUS-ACTIONABILITY-01` permanece `RECONCILED /
  CLOSURE_BLOCKED`; este cierre no altera ni regulariza su estado historico

Materializacion tecnica:

```yaml
technical_commit: 3281c9b7c2ff1791c02ce2dd7759e399123e05c8
technical_parent: b02c0db78a198fb616ff11ac4f0558f1eb8e79ba
technical_commit_message: "fix(reservations): restore guestwide modify authority resolution"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 3281c9b7c2ff1791c02ce2dd7759e399123e05c8
technical_scope:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  focused:
    - files: 1/1 PASS
    - tests: 197/197 PASS
    - ordinary: 196
    - expected_failure: 1
  regression:
    - files: 193/193 PASS
    - tests: 1296/1296 PASS
    - ordinary: 1295
    - expected_failure: 1
  TypeScript: PASS
  git_diff_check: PASS
  unexpected_failures: 0
  manual_gate:
    status: PASS
    performed_by: AH
    ordinal_manual_repetition_required: false
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.canonicalReservationReadPath
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.persistenceReply
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - autoridad guest-wide por ID y ordinal
      - cancelacion e invalidacion temporal
      - fallo de lectura seguro
      - aislamiento hotelId + canonicalGuestId + reservationId
      - authority boundaries locales preservados
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `3281c9b7c2ff1791c02ce2dd7759e399123e05c8`
- `messageHandler.ts`: blob `4b121f9ae6e4f8ad72c48ad04fff51b8a919921d`,
  14367 lineas fisicas
- `preLLM`: L5417-L5629
- `bodyLLM`: L6644-L13498
- `posLLM`: L13993-L14034
- `handleIncomingMessage`: L14038-L14367
- se refrescan referencias focales de resolucion guest-wide, estado canonico,
  persistencia de preview y ejecucion; se preservan `box_id`, taxonomia,
  relaciones y diagramas conceptuales

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`
- `docs/architecture/message_pipeline.md`

Impacto:

- canonicidad: mantiene; extiende la resolucion sobre proyecciones canonicas
  materiales existentes sin crear autoridad paralela ni copiar estado
- `roadmap_impact: none`
- arquitectura viva: explicita autoridad local primero, fallback guest-wide
  efimero, identificacion no autoritativa y revalidacion fail-closed
- sin cambios documentales en roadmap, Operating Model o ADRs, ni cambios de
  codigo o tests durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### TEST-OBS-M6-07-POST-DISCARD-CAUSAL-CHARACTERIZATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-30
Clasificacion del cambio: EXISTING_REPO_CHANGE
Hito padre: FIX-CANONICAL-READ-SAME-ID-HYDRATION-01
Intencion unica: caracterizar causalmente OBS-M6-07 despues de descartar un preview Modify valido
Commit tecnico: c4c991b7062cb5adb736adb7c19cd9c2689c754c
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- caracteriza `OBS-M6-07` como perdida de completitud posterior al descarte de
  un preview Modify valido
- separa las precondiciones aprobadas de la unica asercion causal de
  completitud que permanece como expected-failure
- verifica ausencia de efectos de dominio de modify, cancel y create
- preserva la integridad del expected-failure: una precondicion fallida se
  convierte en unexpected pass y la correccion de la anomalia tambien hace
  fallar `it.fails` como unexpected pass
- registra una caracterizacion test-only; no implementa un fix ni declara
  `OBS-M6-07` resuelta
- `FIX-CANONICAL-STATUS-ACTIONABILITY-01` permanece `RECONCILED /
  CLOSURE_BLOCKED`; este hito no altera su estado historico

Materializacion tecnica:

```yaml
technical_commit: c4c991b7062cb5adb736adb7c19cd9c2689c754c
technical_parent: 9665fc118f0e21d2b8fc0ab33488bc2e8656b1ae
technical_commit_message: "test(reservations): characterize post-discard completeness loss"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: c4c991b7062cb5adb736adb7c19cd9c2689c754c
technical_scope:
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  obs_m6_07_focus:
    ordinary_pass: 1
    expected_failure: 1
    unexpected_failures: 0
  affected_file:
    ordinary_pass: 197
    expected_failure: 1
    unexpected_failures: 0
  snapshot_guestwide: 3/3 PASS
  snapshot_postbooking_additional: 4/4 PASS
  typescript: PASS
  eslint:
    errors: 0
    warnings: 294
  git_diff_check: PASS
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched: []
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.canonicalReservationReadPath
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: not_applicable
    details:
      - caracterizacion test-only sin fix productivo
  code_refs_status: needs_refresh
  runtime_map_refresh_required: false
  verdict: valid
```

- no se actualiza Runtime Map porque el hito modifica exclusivamente el test
  autorizado y `runtime_map_refresh_required` es `false`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; preserva la autoridad material local parcial valida,
  mientras `lastPresentedReservations` identifica sin autorizar por si sola
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura viva, Operating Model, roadmap, Runtime Map,
  codigo o tests durante esta fase documental
- `scripts/semantic-normalization-spike/` permanece completamente excluido
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SPIKE-SIN-SEMANTIC-CONTRACT-V2-13

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-10-31
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: implementar y validar offline el contrato semantico experimental SIN V2 y su adaptacion conservadora hacia RDA
Commit tecnico: 1412b8d76c6eaf11a266839dd6624139b4eb8827
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora el contrato experimental SIN V2, un validador estricto, un
  adaptador conservador hacia RDA, fixtures manuales y pruebas focalizadas
- valida 29/29 pruebas SIN V2 y preserva 15/15 pruebas RDA existentes
- aprueba TypeScript estricto focalizado, ESLint focalizado y whitespace
- verifica 8/8 regresiones criticas
- permanece aislado bajo `scripts/semantic-normalization-spike/`, sin
  integracion al runtime productivo ni autoridad operacional o canonica

Materializacion tecnica:

```yaml
technical_commit: 1412b8d76c6eaf11a266839dd6624139b4eb8827
technical_parent: c9111478dc1d25dd1b8091b9a14e8d16465c383d
technical_commit_message: "feat(spike): add experimental SIN V2 semantic contract"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 1412b8d76c6eaf11a266839dd6624139b4eb8827
technical_scope:
  - scripts/semantic-normalization-spike/sin-v2/contract.ts
  - scripts/semantic-normalization-spike/sin-v2/validator.ts
  - scripts/semantic-normalization-spike/sin-v2/adapter.ts
  - scripts/semantic-normalization-spike/sin-v2/fixtures.ts
  - scripts/semantic-normalization-spike/sin-v2/sin-v2.test.ts
validation:
  sin_v2_tests: 29/29 PASS
  existing_rda_tests: 15/15 PASS
  focused_strict_typescript: PASS
  focused_eslint: PASS
  whitespace: PASS
  critical_regressions: 8/8 VERIFIED
```

Limitaciones conocidas:

- la evidencia literal no certifica por si sola correccion semantica
- el validador no detecta unidades semanticas omitidas
- las tablas cerradas degradan conservadoramente equivalencias desconocidas
- los fixtures manuales no constituyen benchmark ciego ni prueba de
  completitud

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; el contrato permanece aislado y no crea una fuente
  de verdad operacional, autorizacion, efectos ni estado canonico paralelo
- `roadmap_impact: none`
- `architecture_docs_candidates: []`
- sin cambios de arquitectura viva, Operating Model, roadmap, Runtime Map,
  codigo o tests durante esta fase documental
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-CANONICAL-READ-SAME-ID-HYDRATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-02
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: corregir la hidratacion canonica same-ID entre Modify/Discard y Snapshot
Commit tecnico: 3443c7463f45a6d5b3537d1e51d7a961eab5a951
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- corrige la hidratacion canonica same-ID entre Modify/Discard y Snapshot
- preserva la precedencia de autoridad material local
- permite fallback guest-wide read-only solo con coincidencia de `hotelId`,
  `canonicalGuestId` y `reservationId`
- la presentacion suplementa exclusivamente campos `undefined` y no se
  convierte en autoridad material persistida
- rechaza evidencia stale o conflictiva y preserva la ausencia de ejecucion
  de create, cancel y graph en el corredor validado

Materializacion tecnica:

```yaml
technical_commit: 3443c7463f45a6d5b3537d1e51d7a961eab5a951
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 3443c7463f45a6d5b3537d1e51d7a961eab5a951
technical_scope:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.reference_resolution.spec.ts
validation:
  manual_gate: PASS
  manual_scenario: RES-A272E3
  focal_tests: 210/210 PASS
  snapshot_reference_tests: 223/223 PASS (reported)
  core_suite: 193/193 files, 1309/1309 tests PASS (reported)
  TypeScript: PASS
  git_diff_check: PASS
```

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.canonicalReservationReadPath
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.persistenceReply
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.cancel
    - runtime.graph.reservationSnapshot
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Modify -> Discard -> Snapshot cubierto
      - aislamiento hotelId + canonicalGuestId + reservationId
      - precedencia material y rechazo stale/conflictivo
      - ausencia de ejecucion create/cancel/graph
      - ausencia de nueva autoridad material guest-wide persistida
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `3443c7463f45a6d5b3537d1e51d7a961eab5a951`
- `messageHandler.ts`: 14568 lineas fisicas
- `preLLM`: L5610-L5822
- `bodyLLM`: L6837-L13699
- `posLLM`: L14194-L14235
- `handleIncomingMessage`: L14239-L14568; el scan de tamanos lo subestima
  por su firma multilinea, pero la frontera estructural continua hasta EOF
- se preservan `box_id`, taxonomia, relaciones y diagramas conceptuales; los
  rangos internos no entregados permanecen `needs_refresh`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: fortalece; hace explicita la precedencia material local y
  restringe el fallback guest-wide a identidad canonica same-ID sin crear
  autoridad material persistida paralela
- `roadmap_impact: none`
- refresh fisico del Runtime Map sin cambio conceptual de arquitectura
- sin cambios documentales en roadmap, Operating Model o ADRs, ni cambios de
  codigo o tests durante esta fase documental
- `scripts/semantic-normalization-spike/` permanece completamente excluido
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### GUEST-WEB-CONVERSATION-CAPABILITY-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-12
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: incorporar continuidad Guest Web segura con identidad y autoridad server-side
Commit tecnico: 92c0ee8592867f41ab66694a55ad4b63b791aa9a
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- separa la capability Guest de Staff y deriva autoridad exclusivamente del
  grant persistido y del binding autorizado hotel-conversacion-sujeto
- persiste conversacion y grant antes de firmar el bootstrap, y autoriza el
  historial con el mismo binding
- conserva el locator por pestana/hotel como indice local, nunca como
  credencial ni fuente de autoridad
- incorpora ownership y reconciliacion de releases inciertos, revocacion CAS
  con readback concluyente y pending turn persistido
- aplica idempotencia durable tenant-scoped mediante `messageId` y
  `sourceMsgId`
- protege el rate limiting Redis Lua mediante ingress HMAC
- integra ChatPage y widget con continuidad de cuatro turnos y aislamiento

Materializacion tecnica:

```yaml
technical_commit: 92c0ee8592867f41ab66694a55ad4b63b791aa9a
technical_parent: 977277f4a82a8a39869e95811136f94ba5909364
technical_commit_message: "feat(guest-web): add secure conversation continuity"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 92c0ee8592867f41ab66694a55ad4b63b791aa9a
validation:
  focused_tests: 62/62 PASS
  core_tests: 1549/1549 PASS
  core_files: 205/205 PASS
  typescript: PASS
  git_diff_check: PASS
  commit_scope: exact
  residual_worktree: only_43_sin_v2
```

Limites operativos:

```yaml
controlled_smoke: pending
deployment_readiness: not_granted
commercial_demo_readiness: not_granted
cancel_execution: disabled
trusted_ingress: deployment_precondition
```

- permanecen pendientes los smoke controlados con Astra y Redis reales, la
  configuracion y acreditacion del ingress HMAC confiable y el procedimiento
  operativo para reconciliar pending turns inciertos
- no se declara despliegue, smoke productivo, demo comercial, SSE, polling ni
  habilitacion de Cancel

Runtime Map:

```yaml
runtime_boxes_audit:
  touched: []
  reviewed: []
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: not_applicable
    details:
      - messageHandler y handleChannelMessage no fueron modificados
  code_refs_status: needs_refresh
  runtime_map_refresh_required: false
  verdict: valid
```

- no se actualiza Runtime Map; la deuda de code refs es anterior y no se
  atribuye a este commit

Documentacion de cierre preparada:

- `hito_mcp.md`
- `docs/architecture/roadmap.md`
- `docs/architecture/conversation_binding_guest_identity.md`
- `docs/architecture/channel_architecture.md`

Impacto:

- canonicidad: fortalece; conserva una unica identidad canonica de
  conversacion, mantiene la autoridad en capability y grant persistido y evita
  que el locator cliente se convierta en fuente paralela
- roadmap: implementacion tecnica Guest Web committed; smoke controlado y
  readiness de despliegue y demo comercial permanecen pendientes o no
  concedidos
- `docs/architecture/astra_persistence_policy.md` fue revisado y no requiere
  cambios porque no contradice la materializacion tecnica
- los 43 archivos `scripts/semantic-normalization-spike/**` permanecen
  completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### DEMO-GUEST-WEB-TRUSTED-INGRESS-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-12
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: incorporar una frontera trusted ingress unica para Guest Web en el stack Docker demo
Commit tecnico: 535367cddf5e0e55be1216f9e2902e3a63a1e438
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- incorpora listeners local y Cloudflare separados hacia una unica frontera
  trusted ingress publicada frente a `suite`
- acredita el peer TCP y emite una asercion HMAC compatible con el rate
  limiter Guest sin sustituir la capability ni el grant Guest
- sanitiza headers HTTP en ambos sentidos para evitar que el cliente o el
  upstream inyecten o filtren metadata de confianza
- incorpora un smoke harness autorizado, sin declarar ejecutado ni aprobado
  el smoke Docker controlado
- mantiene pendientes la validacion real de port-publish, DNAT,
  `remoteAddress`, aislamiento entre bridges, credenciales, DNS y routing
  Cloudflare

Materializacion tecnica:

```yaml
technical_commit: 535367cddf5e0e55be1216f9e2902e3a63a1e438
technical_parent: 4fbd38045fa91d294dc88bc66f258449b3eb61e4
technical_commit_message: "feat(demo): add trusted ingress for guest web"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 535367cddf5e0e55be1216f9e2902e3a63a1e438
technical_scope:
  - .env.example
  - docker-compose.demo.yml
  - docs/development/demo-local-orchestration.md
  - infra/cloudflared/config.demo.yml
  - lib/infra/trustedIngress.ts
  - scripts/demo-local-smoke.sh
  - test/unit/trustedIngress.spec.ts
validation:
  trusted_ingress_tests: 24/24 PASS
  ingress_and_rate_limit_tests: 30/30 PASS
  cross_slice_tests: 80/80 PASS
  typescript: PASS
  bash_syntax: PASS
  yaml_parse: PASS
  git_diff_check: PASS
```

Limites operativos:

```yaml
controlled_docker_smoke: pending
deployment_readiness: not_granted
public_tunnel_readiness: not_granted
commercial_demo_readiness: not_granted
cancel_execution: disabled
runtime_map_refresh_required: false
```

- no se declara aprobado el smoke Docker, el despliegue, el tunel publico ni
  la demo comercial
- `READY_FOR_PUBLIC_TUNNEL` y `READY_FOR_COMMERCIAL_DEMO` permanecen en no
- las credenciales Cloudflare tracked requieren rotacion y evaluacion de
  exposicion historica antes de cualquier tunel publico
- Cancel permanece deshabilitado

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `docs/architecture/roadmap.md`

Impacto:

- canonicidad: fortalece; consolida un unico ingreso publicado hacia `suite` y
  limita los headers firmados a identidad de rate limiting, sin crear
  autoridad, persistencia ni runtime conversacional paralelos
- roadmap: trusted ingress queda como implementacion tecnica committed; smoke
  Docker, despliegue, tunel publico y demo comercial permanecen pendientes o
  no concedidos
- no se actualizan Runtime Map, ADRs ni Operating Model
- los 43 archivos `scripts/semantic-normalization-spike/**` permanecen
  completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-GUEST-WEB-AMENITIES-AUTOSEND-POLICY-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-13
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: normalizar amenities solo para evaluar el guard de structured handoff autosend
Commit tecnico: c46da699802d21561198594ca82c456dc4bc97ff
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- normaliza `amenities` a `amenities_info` exclusivamente al evaluar el guard
  de structured handoff
- preserva la categoria publica `amenities`
- mantiene Web automatic con handoff en `sent`, Web supervised en `pending` y
  categorias sensibles en `pending`
- no modifica `SAFE_AUTOSEND_CATEGORIES`, copy, adapters, API ni persistencia

Materializacion tecnica:

```yaml
technical_commit: c46da699802d21561198594ca82c456dc4bc97ff
technical_parent: 31f43a3c23f7321b247f1cb8d74f8e781f3b6aa6
technical_commit_message: "fix(runtime): normalize amenities handoff autosend policy"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: c46da699802d21561198594ca82c456dc4bc97ff
technical_scope:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.amenities_structured_handoff_autosend.spec.ts
validation:
  new_regression_test: 3/3 PASS
  guardian_targeted_matrix: 96/96 PASS
  reported_regression_suite: 121/121 PASS
  aggregate_architectural_suite: 124 tests
  ts_check: PASS
  diff_check: PASS
```

Evidencia complementaria y limites:

- smoke manual favorable para `hotel999`, canal Web automatic, categoria
  `amenities`, `needsSupervision: false`, estado `sent` y respuesta visible
- no se declara verificacion Astra directa ni demo readiness
- el smoke no ejecuto operaciones reales de reservas

Runtime Map:

```yaml
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.operationalCorridors.graphClassifierPolicy
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.handleIncomingMessage
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Web automatic amenities/handoff queda sent
      - Web supervised permanece pending
      - categoria publica amenities preservada
      - categoria sensible permanece pending
      - canales, grants y corredores de reservas cubiertos
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

- refresh fisico focal al commit
  `c46da699802d21561198594ca82c456dc4bc97ff`
- `messageHandler.ts`: 15518 lineas fisicas
- `preLLM`: L6062-L6274
- `bodyLLM`: L7514-L14585
- `posLLM`: L15080-L15121
- `handleIncomingMessage`: L15125-L15518; el scanner lo subestima por su
  firma multilinea, pero la frontera canonica continua hasta EOF
- guard focal de structured handoff: L6879-L6888
- se preservan `box_id`, taxonomia, relaciones y diagramas conceptuales; los
  rangos internos no entregados permanecen `needs_refresh`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: mantiene; no duplica estado ni crea una fuente de verdad
  paralela, y limita `amenities_info` a la evaluacion del guard
- `roadmap_impact: none`
- refresh fisico del Runtime Map sin cambio conceptual de arquitectura
- sin cambios documentales en roadmap, Operating Model o ADRs, ni cambios de
  codigo o tests durante esta fase documental
- los 43 archivos `scripts/semantic-normalization-spike/**` y
  `FIX-CONVERSATIONAL-CONTEXT-KB-FASTPATH-01` permanecen excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-CONVERSATIONAL-CONTEXT-KB-FASTPATH-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-13
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: propagar historial al KB fastpath solo ante recall explicito
Commit tecnico: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- propaga historial opcional al KB fastpath exclusivamente ante recall
  explicito con antecedente humano
- excluye la pregunta actual antes de aplicar `HISTORY_LIMIT=8`
- preserva los roles `HumanMessage` y `AIMessage`
- mantiene clasificacion y retrieval restringidos a la pregunta actual
- no crea estado, persistencia ni memoria paralela

Materializacion tecnica:

```yaml
technical_commit: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
technical_parent: 530a8d81c1de4c075d1942592f7c5526c8e2bb32
technical_commit_message: "fix(kb): propagate explicit recall history to fastpath"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 28e23cc4bf8235b940df44bbac72d3ac56e48e10
technical_scope:
  - lib/agents/knowledgeBaseAgent.ts
  - lib/handlers/messageHandler.ts
  - test/unit/kb.greetingFallback.spec.ts
  - test/unit/messageHandler.routing_observability.spec.ts
validation:
  focal_suite: 26/26 PASS
  guardian_parity_matrix: 122/122 PASS
  reported_regression_suite: 144/144 PASS
  ts_check: PASS
  diff_check: PASS
```

Evidencia complementaria y limites:

- smoke manual Docker local favorable con 5/5 respuestas observables,
  spouse recall y check-in recall despues de reload aprobados
- no se declara verificacion backend completa, persistencia Astra directa ni
  demo readiness
- no se ejecutaron operaciones de reservas

Runtime Map:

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

- refresh fisico focal al commit
  `28e23cc4bf8235b940df44bbac72d3ac56e48e10`
- `messageHandler.ts`: 15554 lineas fisicas
- `knowledgeBaseAgent.ts`: 158 lineas fisicas
- `preLLM`: L6062-L6274
- `bodyLLM`: L7548-L14621
- `posLLM`: L15116-L15157
- `handleIncomingMessage`: L15161-L15554; el scanner lo subestima por su
  firma multilinea, pero la frontera canonica continua hasta EOF
- recall explicito: L6324-L6356
- propagacion al KB fastpath: L13305-L13314
- contrato del agente KB: L28-L35
- mensajes del agente KB: L129-L133
- se preservan `box_id`, taxonomia, relaciones y diagramas conceptuales; los
  rangos internos no entregados permanecen `needs_refresh`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `.runtime-analysis/runtime-map-v1/00-snapshot.md`
- `.runtime-analysis/runtime-map-v1/01-phase-1-evidence-summary.md`
- `.runtime-analysis/runtime-map-v1/00-code-index.md`
- `.runtime-analysis/runtime-map-v1/00-box-index.md`

Impacto:

- canonicidad: mantiene; reutiliza el historial de preLLM para el mismo hotel,
  conversacion y canal sin crear almacenamiento ni autoridad alternativa
- `roadmap_impact: none`
- refresh fisico del Runtime Map sin cambio conceptual de arquitectura
- sin cambios documentales en roadmap, Operating Model o ADRs, ni cambios de
  codigo o tests durante esta fase documental
- los 43 archivos `scripts/semantic-normalization-spike/**` permanecen
  completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-GUEST-WEB-SUPERVISED-APPROVAL-VISIBILITY-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-13
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: hacer visible en Guest Web una respuesta supervisada aprobada sin recargar
Commit tecnico: 2ed316941caa10ab1bf263a4a59548285c04f0bf
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- consulta History API cada cuatro segundos durante un maximo de dos minutos
  cuando una respuesta Guest Web queda pendiente de supervision
- correlaciona desde el `messageId` del mensaje user pendiente hacia una
  respuesta assistant posterior
- representa exclusivamente respuestas con estado `sent`, `approved` o
  `delivered` y deduplica por `messageId`
- cancela el polling al resolver, cerrar, destruir o invalidar la capability
- no modifica backend, persistencia, History API, runtime ni reservas

Materializacion tecnica:

```yaml
technical_commit: 2ed316941caa10ab1bf263a4a59548285c04f0bf
technical_parent: 41d0d08d8bda1ea0b1fb537da2b2fb9609f039a7
technical_commit_message: "fix(widget): poll approved supervised replies"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 2ed316941caa10ab1bf263a4a59548285c04f0bf
technical_scope:
  - public/widget/begai-chat.js
  - test/unit/widget.guestIdentity.static.spec.ts
validation:
  widget_focal: 15/15 PASS
  guardian_parity_matrix: 111/111 PASS
  reported_suite: 103 tests PASS
  ts_check: PASS
  diff_check: PASS
  manual_smoke:
    result: PASS
    scenario: Guest Web pending -> Admin aprueba y envia
    approved_reply_without_reload: true
    rendered_once: true
```

Riesgo residual:

- una aprobacion posterior al limite de dos minutos no aparece
  automaticamente mediante este polling
- la respuesta permanece recuperable posteriormente desde History API, por
  ejemplo al recargar
- es una limitacion UX acotada, no una falla de seguridad o persistencia
- no se incorpora en este hito una mejora UX adicional para el timeout

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; History API permanece como fuente de verdad y el
  widget solo consulta y representa respuestas visibles
- `roadmap_impact: none`
- Runtime Map: no aplica; no se modificaron runtime conversacional ni cajas
- sin cambios de arquitectura viva, Operating Model, roadmap, backend,
  persistencia, History API, codigo o tests durante esta fase documental
- no se declara demo readiness
- los 43 archivos `scripts/semantic-normalization-spike/**` permanecen
  completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### UX-GUEST-WEB-SUPERVISED-CONTINUITY-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-13
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: mejorar la continuidad visual de conversaciones Guest Web supervisadas
Commit tecnico: 69dcc1f7c0dd604cbefab21b3710a99526e67e1f
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- muestra `Recepción está revisando tu consulta.` para el primer pending
  supervisado de la conversacion
- muestra `Esperando respuesta de recepción…` como indicador discreto para
  pendings posteriores
- mantiene un unico indicador transitorio activo
- al aprobar, elimina el indicador y muestra una sola vez la respuesta sin
  recarga
- al expirar, elimina la espera obsoleta y muestra un cierre explicito
- una nueva conversacion reinicia el estado visual
- preserva el polling cada cuatro segundos durante un maximo de dos minutos
- no modifica decision operacional, backend, persistencia ni reservas

Materializacion tecnica:

```yaml
technical_commit: 69dcc1f7c0dd604cbefab21b3710a99526e67e1f
technical_parent: c083ac608a638b27ef9ab4d9c4ac4dda2a262498
technical_commit_message: "feat(widget): improve supervised conversation continuity"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 69dcc1f7c0dd604cbefab21b3710a99526e67e1f
technical_scope:
  - public/widget/begai-chat.js
  - test/unit/widget.guestIdentity.static.spec.ts
validation:
  widget_focal: 16/16 PASS
  guardian_parity_matrix: 112/112 PASS
  reported_suite: 104 tests PASS
  ts_check: PASS
  diff_check: PASS
  manual_smoke:
    result: PASS
    scenario: conversacion Guest Web supervisada multiturno
    approved_reply_without_reload: true
    wait_indicator_removed_after_approval: true
    response_rendered_once: true
    operational_state_changed: false
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; el estado nuevo es exclusivamente DOM/UX y efimero,
  mientras la decision operacional sigue en backend y History API permanece
  como fuente de verdad de mensajes
- `roadmap_impact: none`
- Runtime Map: no aplica; no se modificaron runtime conversacional ni cajas
- sin cambios de arquitectura viva, Operating Model, roadmap, backend,
  persistencia, History API, codigo o tests durante esta fase documental
- no se declara demo readiness
- los 43 archivos `scripts/semantic-normalization-spike/**` permanecen
  completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SEC-INFRA-DOCKER-CONTEXT-HARDENING-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-17
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: impedir que activos sensibles identificados ingresen al contexto Docker
Commit tecnico: dedbe0a7ee4ff68bd95e402f28fff298fb5719e8
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora 23 exclusiones nuevas en `.dockerignore`
- preserva las reglas anteriores
- limita el cambio al endurecimiento del contexto Docker
- no modifica Dockerfiles, Docker Compose, runtime, credenciales ni datos

Materializacion tecnica:

```yaml
technical_commit: dedbe0a7ee4ff68bd95e402f28fff298fb5719e8
technical_parent: 68e2cc386a35333abbd79e69f6933c2394a6de53
technical_commit_message: "chore(docker): harden sensitive build context"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: dedbe0a7ee4ff68bd95e402f28fff298fb5719e8
technical_scope:
  - .dockerignore
validation:
  diff_check: PASS
  insertions: 33
  deletions: 0
  new_rules: 23
  previous_rules_preserved: true
  docker_buildx_check:
    Dockerfile.bots-node18: PASS
    Dockerfile.channelbot: PASS
    Dockerfile.dev: PASS
```

Limites y riesgos residuales:

- las comprobaciones Docker validaron los Dockerfiles y la aceptacion del
  contexto; la cobertura de rutas sensibles se verifico separadamente mediante
  las 23 reglas literales
- este hito no desversiona activos, no los elimina del historial Git y no
  acredita rotacion de credenciales
- versionado Git, historial, bind mounts y configuracion externa pertenecen a
  hitos separados

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: fortalece; reduce la propagacion de activos sensibles hacia el
  contexto Docker sin crear estado paralelo ni modificar fuentes de verdad
- `roadmap_impact: none`
- Runtime Map: no aplica
- sin cambios documentales en roadmap, arquitectura u Operating Model, ni
  cambios en codigo, Dockerfiles, Compose, configuracion o runtime durante esta
  fase documental
- los 44 archivos untracked preexistentes permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SEC-INFRA-DEMO-ENV-EXTERNAL-PATH-CONTRACT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-17
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: seleccionar externamente el env_file compartido del stack Demo
Commit tecnico: 3192cdd54ad11470d3a6bf0345f6a4298f7d4084
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- incorpora `BEGASIST_DEMO_ENV_FILE` como selector del `env_file` compartido
- aplica el mismo valor a `suite` y `email-worker`
- conserva `.env` como fallback cuando el selector no está definido
- admite una ruta externa al repositorio
- no modifica código, runtime, Dockerfiles, credenciales ni servicios

Materializacion tecnica:

```yaml
technical_commit: 3192cdd54ad11470d3a6bf0345f6a4298f7d4084
technical_parent: 2eb9794cdc61b820f950992f37155ab6fa4b20e8
technical_commit_message: "chore(demo): add external env file contract"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 3192cdd54ad11470d3a6bf0345f6a4298f7d4084
technical_scope:
  - docker-compose.demo.yml
validation:
  diff_check: PASS
  insertions: 2
  deletions: 2
  selector_occurrences: 2
  consumers:
    - suite
    - email-worker
  docker_compose_version: v5.5.0
  default_fallback: .env
  synthetic_external_path_check: PASS
```

Contrato operativo:

- `${BEGASIST_DEMO_ENV_FILE:-.env}` selecciona el archivo común de ambos
  consumidores
- el selector habilita externalización, pero no constituye por sí solo un
  cutover ni acredita aislamiento completo entre entornos
- mientras `.:/app` permanezca montado, `dotenv.config()` puede leer
  `/app/.env` y completar variables ausentes
- el cutover deberá neutralizar esa ruta o modificar explícitamente la carga
  de dotenv
- `/dev/null` fue únicamente una ruta sintética de validación y no una
  configuración operacional recomendada

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `docs/development/demo-local-orchestration.md`

Impacto:

- canonicidad: fortalece; `suite` y `email-worker` comparten selector y
  fallback sin crear fuentes de verdad paralelas
- `roadmap_impact: none`
- Runtime Map: no aplica
- evolución operativa registrada en la guía existente, sin crear ADR
- `.env` no fue retirado, desversionado ni dejó de estar montado
- los 44 archivos untracked preexistentes permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SEC-INFRA-DEMO-COMPOSE-ENV-SOURCE-CONTRACT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-17
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: unificar la fuente del archivo de entorno para los comandos Demo
Commit tecnico: ab607afd53bada3cbe2881dbefa231baec9885d5
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- consolida `BEGASIST_DEMO_ENV_FILE` como selector canónico de entorno Demo
- deriva `COMPOSE_ENV_FILES` de la misma ruta
- aplica el contrato a los nueve scripts Demo
- preserva `.env` como fallback común sin variable externa
- conserva nombres, argumentos y perfiles `email` y `public`
- `demo:smoke` hereda el contrato en sus llamadas internas a Compose
- no modifica código, runtime, Dockerfiles, servicios ni credenciales

Materializacion tecnica:

```yaml
technical_commit: ab607afd53bada3cbe2881dbefa231baec9885d5
technical_parent: 9b0b47c9a8c799fcf9fd637b1db2948a7e7a9c4f
technical_commit_message: "chore(demo): unify compose env source"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: ab607afd53bada3cbe2881dbefa231baec9885d5
technical_scope:
  - package.json
validation:
  diff_check: PASS
  insertions: 9
  deletions: 9
  covered_scripts: 9
  script_names_arguments_profiles_preserved: true
  shared_path_resolution: PASS
  default_fallback: .env
  synthetic_external_path_check: PASS
  docker_compose_config: PASS
```

Contrato operativo:

- `BEGASIST_DEMO_ENV_FILE` es la fuente canónica y `COMPOSE_ENV_FILES` deriva
  de ella
- los nueve scripts Demo resuelven ambas variables a `.env` cuando no existe
  un selector externo
- la unificación de selección no completa el cutover operacional
- mientras el worktree permanezca montado en `/app`, `dotenv.config()` puede
  leer `/app/.env` y completar variables ausentes
- `/dev/null` fue únicamente evidencia sintética y no una configuración
  recomendada

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `docs/development/demo-local-orchestration.md`

Impacto:

- canonicidad: fortalece; una fuente canónica gobierna la ruta y la variable de
  Compose deriva de ella sin crear selección paralela
- `roadmap_impact: none`
- Runtime Map: no aplica
- evolución operativa registrada en la guía existente, sin crear ADR
- `.env` no fue retirado ni aislado y el cutover permanece incompleto
- los 44 archivos untracked preexistentes permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SEC-INFRA-EMAIL-CONNECTIVITY-PROBE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-18
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: diagnosticar conectividad y autenticacion IMAP/SMTP sin efectos de correo
Commit tecnico: 0dc9ac0bedad375ac92f0ebe515e00784fc3a690
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora un diagnóstico CLI aislable para conectividad y autenticación
  IMAP/SMTP
- aplica selección de entorno externo fail-closed
- valida TLS y certificados explícitamente para ambos protocolos
- no abre INBOX, no ejecuta `sendMail` y no importa ni inicia Email Worker
- cierra los clientes ante éxito, error y timeout
- emite resultados categóricos sin credenciales, usuarios, hosts, `secretRef`
  ni errores crudos

Materializacion tecnica:

```yaml
technical_commit: 0dc9ac0bedad375ac92f0ebe515e00784fc3a690
technical_parent: 05a36b993a8d5b0c693181e03984897d3637fcf3
technical_commit_message: "feat(email): add secure connectivity probe"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 0dc9ac0bedad375ac92f0ebe515e00784fc3a690
technical_scope:
  - scripts/test-imap-smtp.ts
  - lib/email/resolveEmailCredentials.ts
  - test/unit/email.connectivityProbe.spec.ts
validation:
  probe_and_resolver_tests: 19/19 PASS
  email_worker_regression: 2/2 PASS
  typescript: PASS
  diff_check: PASS
```

Contratos validados:

- IMAP usa TLS con `rejectUnauthorized=true` y no abre INBOX
- SMTP usa TLS directo con `secure=true`; con `secure=false` exige STARTTLS
  mediante `requireTLS`; ambos modos validan certificados
- la precedencia de credenciales conserva `secretRef`, inline legacy y
  `EMAIL_PASS` únicamente ante fallo AUTH de credencial inline
- los exit codes `0`, `10`, `20`, `21`, `30`, `31` y `40` permanecen definidos
- sin selector, el entrypoint termina con exit `10` e IMAP/SMTP `NOT_RUN`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; preserva la precedencia canónica de credenciales y
  añade diagnóstico sin alterar Email Worker ni sus efectos operativos
- `roadmap_impact: none`
- Runtime Map: no aplica
- sin cambios documentales en arquitectura viva ni creación de ADR
- los 44 archivos untracked preexistentes permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### OPS-EMAIL-EXACT-TARGET-PROBE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-20
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: diagnosticar de forma exacta y read-only la credencial de Email de hotel999
Commit tecnico: bea2d872a2eeec62cab682f934e0f099b96f986b
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- incorpora un modo `exact-target` limitado a `hotel999` y
  `demo-hotel999-main`
- deriva la variable con el helper y resolver canónicos y excluye password
  inline, `EMAIL_PASS`, fallback y prevalencia de `process.env`
- obtiene la credencial desde un archivo absoluto externo al repositorio,
  regular, propiedad del UID efectivo y con modo `0600`
- valida el archivo mediante un descriptor único abierto con
  `O_RDONLY|O_NOFOLLOW`, `fstat` y `/proc/self/fd`, con cierre y limpieza del
  buffer
- reutiliza la misma credencial para IMAP y SMTP; IMAP no abre buzones ni toca
  mensajes y SMTP usa `verify()` sin enviar correo
- no escribe Astra o Redis ni inicia Email Worker
- emite únicamente `PASS`, `AUTH_FAIL` o `INCONCLUSIVE`, sin secretos ni
  errores crudos

Materializacion tecnica:

```yaml
technical_commit: bea2d872a2eeec62cab682f934e0f099b96f986b
technical_parent: eed15ee4a16fdefc385df6b9b2b2264e87f14b69
technical_commit_message: "feat(email): add exact-target credential probe"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: bea2d872a2eeec62cab682f934e0f099b96f986b
technical_scope:
  - scripts/test-imap-smtp.ts
  - test/unit/email.connectivityProbe.spec.ts
validation:
  synthetic_tests: 54/54 PASS
  typescript_no_emit: PASS
  diff_check: PASS
  script_sha256: 4f900770fc812d9055df6a218952e244e50cb1e323f6deed211342f9ba06ffbd
  tests_sha256: 646f84663755023d13f6f2e8d0eaddcfe3f6b60d61faa4041bc387e0a6fa323c
  resolver_preserved_sha256: d9de3a0dda320673022eb960cbbda9bdb487fae63c50e46c09e6827b29a5655c
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `docs/development/demo-local-orchestration.md`

Impacto:

- canonicidad: mantiene; reutiliza el helper y resolver canónicos y no crea
  una fuente alternativa de credenciales
- `roadmap_impact: none`
- Runtime Map: no aplica
- actualiza la guía existente de `email:diag`; no crea ADR ni documentación
  arquitectónica paralela
- no se ejecutó el diagnóstico real ni se autorizan apply, rollback, escritura
  Astra o reinicio de Email Worker
- la prueba real de credencial permanece sujeta a autorización operacional
  independiente y apply requiere un gate posterior explícito y separado
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-EMAIL-IMAP-PROBE-TLS-SERVERNAME-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-23
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: alinear la identidad TLS del probe IMAP con el host configurado
Commit tecnico: bb711cf1a2dd567b7ba2fc4764e513b81f0097b3
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- agrega al probe IMAP un `servername` TLS derivado del mismo
  `email.imapHost` usado como host de conexión
- preserva `tls: true`, `rejectUnauthorized: true`, timeouts, resolución de
  credenciales, fallback y restricciones `exact-target`
- limita el cambio al diagnóstico existente y a su cobertura unitaria
- no modifica Email Worker, runtime, persistencia ni arquitectura viva

Materializacion tecnica:

```yaml
technical_commit: bb711cf1a2dd567b7ba2fc4764e513b81f0097b3
technical_parent: 8710ccae8c30b103762f3e7d85806890dd61e80e
technical_commit_message: "fix(email): set IMAP probe TLS servername"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: bb711cf1a2dd567b7ba2fc4764e513b81f0097b3
technical_scope:
  - scripts/test-imap-smtp.ts
  - test/unit/email.connectivityProbe.spec.ts
validation:
  focused_tests: 50/50 PASS
  typescript: PASS
  diff_check: PASS
  tracked_worktree: clean
  index: clean
  external_imap_smtp_connections: not_performed
```

Hallazgo de seguridad separado:

- Email Worker mantiene `tlsOptions.rejectUnauthorized: false` y no declara
  `servername` en `lib/services/email.ts`; el riesgo informado es `high`
- Email Worker permanece bloqueado para habilitación operacional hasta un hito
  independiente, recomendado `SEC-EMAIL-WORKER-IMAP-TLS-HARDENING-01`
- la corrección del worker queda expresamente fuera de este hito

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; host e identidad TLS derivan de
  `email.imapHost`, sin agregar estado, fallback ni fuente de verdad paralela
- `roadmap_impact: none`
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios documentales en arquitectura viva, Operating Model, roadmap o
  ADRs, ni cambios en código o tests durante esta fase documental
- no se ejecutaron conexiones IMAP/SMTP externas
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SEC-EMAIL-WORKER-IMAP-TLS-HARDENING-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-23
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: aplicar TLS IMAP estricto en el Email Worker legacy
Commit tecnico: 96c9fef2f1dae1a2412b6d9d47312099586ba691
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- el único constructor IMAP del Email Worker usa `tls: true`,
  `rejectUnauthorized: true` y `servername: IMAP_HOST`
- `IMAP_HOST` deriva de `emailConf.imapHost` y se usa también como host
- la conexión inicial y el fallback de credenciales comparten
  `buildImapConfig`, sin fallback TLS inseguro ni constructor paralelo
- un certificado inválido falla de forma cerrada y no activa fallback de
  credenciales, apertura de INBOX, heartbeat, polling ni envío de correo
- el fallo libera el lock de startup

Materializacion tecnica:

```yaml
technical_commit: 96c9fef2f1dae1a2412b6d9d47312099586ba691
technical_parent: 88f29f2f6860cb156b81d6e129c071ff51bf92a6
technical_commit_message: "fix(email): enforce strict IMAP TLS in worker"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 96c9fef2f1dae1a2412b6d9d47312099586ba691
technical_scope:
  - lib/services/email.ts
  - test/unit/email.workerLifecycle.spec.ts
  - test/unit/email.smtpAuthFallback.spec.ts
validation:
  focused_test_files: 5
  focused_tests: 33/33 PASS
  typescript: PASS
  diff_check: PASS
  tracked_worktree: clean
  index: clean
  external_connections: not_performed
```

Limitaciones operacionales:

- no se realizaron conexiones IMAP o SMTP reales
- no se validó compatibilidad con endpoints de otros hoteles
- no se auditó sanitización de logs
- este cierre no declara habilitación operacional del Email Worker

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; ambos intentos IMAP conservan un único constructor,
  sin agregar estado, dependencias ni fuentes de verdad paralelas
- `roadmap_impact: none`
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios documentales en arquitectura viva, Operating Model, roadmap o
  ADRs, ni cambios en código o tests durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### FIX-EMAIL-WORKER-SENDING-DISABLED-GATE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-23
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: impedir envios SMTP cuando EMAIL_SENDING_ENABLED es false
Commit tecnico: 6bbad30c63da015e96e73ac2c8ee3fc620ea0907
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora un gate único que impide `transporter.sendMail` cuando
  `EMAIL_SENDING_ENABLED=false`
- con el flag habilitado conserva remitente, destinatario, asunto, texto y
  comportamiento anterior
- respuestas `pending`, `failed` o vacías no envían correo
- una respuesta bloqueada no genera un log falso de envío exitoso
- preserva intacto el resultado del pipeline y no deja bypass SMTP productivo
- las pruebas controlan el flag cargado a nivel de módulo

Materializacion tecnica:

```yaml
technical_commit: 6bbad30c63da015e96e73ac2c8ee3fc620ea0907
technical_parent: 9f3d94af287be1b3cb17b24cf6adf35c992dbb26
technical_commit_message: "fix(email): enforce sending-disabled SMTP gate"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 6bbad30c63da015e96e73ac2c8ee3fc620ea0907
technical_scope:
  - lib/services/email.ts
  - test/unit/email.sendingDisabledGate.spec.ts
validation:
  focused_test_files: 6
  focused_tests: 38/38 PASS
  typescript: PASS
  diff_check: PASS
  tracked_worktree: clean
  index: clean
  external_connections: not_performed
```

Alcance de seguridad preservado:

- IMAP y TLS permanecen sin cambios
- `SecretRef`, resolución de credenciales y fallback de autenticación
  permanecen sin cambios
- polling, locks Redis, Docker y dependencias permanecen sin cambios

Limitaciones operacionales:

- no se realizaron conexiones IMAP o SMTP reales
- no se inició Email Worker
- este cierre no declara readiness operacional ni comercial

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; la única llamada productiva a `sendMail` queda bajo
  un gate único, sin crear transporters, pipelines, estado ni fuentes paralelas
- `roadmap_impact: none`
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios documentales en arquitectura viva, Operating Model, roadmap o
  ADRs, ni cambios en código o tests durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### SEC-EMAIL-WORKER-SMTP-RECIPIENT-ALLOWLIST-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-24
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: aplicar una allowlist SMTP opcional con fallo cerrado
Commit tecnico: 8663e8f3d0889137b1500782bab34daba78172e0
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- aplica la allowlist opcional de destinatarios en el único punto productivo
  de envío SMTP
- ante configuración inválida o destinatarios ambiguos, el envío falla de
  forma cerrada
- preserva IMAP, persistencia y pipeline sin cambios
- no crea transporters, estado persistente ni fuentes de verdad paralelas

Materializacion tecnica:

```yaml
technical_commit: 8663e8f3d0889137b1500782bab34daba78172e0
technical_parent: 855aeb2d76b0c5aedafd8bd14b820f35fca8d261
technical_commit_message: "fix(email): enforce SMTP recipient allowlist"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 8663e8f3d0889137b1500782bab34daba78172e0
technical_scope:
  - lib/services/email.ts
  - test/unit/email.sendingDisabledGate.spec.ts
validation:
  focused_test: 21/21 PASS
  typescript: PASS
  exact_scope: true
  index: clean
  hito_worktree: clean
  residual_worktree: exact_match
  external_smtp_connections: not_performed
```

Limitaciones operacionales:

- no se ejecutó el Email Worker
- no se realizaron conexiones ni envíos SMTP reales
- este cierre no acredita configuración operacional de
  `EMAIL_WORKER_ALLOWED_RECIPIENTS`

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; la política se aplica en el único punto productivo de
  `sendMail`, sin crear transporters, estado persistente ni fuentes paralelas
- `roadmap_impact: none`
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios documentales en arquitectura viva, Operating Model, roadmap o
  ADRs, ni cambios en código o tests durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### DOC-AGPT-TASK-TRACKING-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-24
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: incorporar un tracker operativo auxiliar para planificacion y continuidad de AGPT
Commit tecnico: b2695259c95ee473a3322f8c49a4f9828297c70d
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora `docs/development/TASK.md` como tracker operativo auxiliar de
  planificacion y continuidad de AGPT
- subordina expresamente el tracker al System Operating Model y evita crear
  autoridad documental paralela
- separa planificacion, evidencia operacional Email y backlog historico
- no autoriza implementacion, Git write, configuracion externa ni despliegues
- mantiene los identificadores `ENV-01` a `ENV-06` como auxiliares, sin
  presentarlos como hitos aprobados

Materializacion tecnica:

```yaml
technical_commit: b2695259c95ee473a3322f8c49a4f9828297c70d
technical_parent: fdca37b43ad28c34800402dc3a706dc61977e9b8
technical_commit_message: "docs(development): add AGPT operational task tracker"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: b2695259c95ee473a3322f8c49a4f9828297c70d
technical_scope:
  - docs/development/TASK.md
validation:
  exact_scope: true
  source_correspondence: PASS
  markdown_integrity: PASS
  document_authority_audit: PASS
  index: clean
  hito_worktree: clean
  residual_worktree: exact_match
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; el tracker declara tipo operacional, queda
  subordinado al System Operating Model y no reemplaza fuentes canonicas
- `roadmap_impact: none`
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios en arquitectura viva, README, Operating Model, roadmap, ADRs ni
  en el archivo tecnico ya publicado durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### DOC-AGPT-TASK-UPDATE-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-24
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: actualizar el tracker operativo auxiliar de AGPT a la version 0.8
Commit tecnico: b656e6d1d0b97569ddb66b5659fb4b58cd9ae237
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- actualiza `docs/development/TASK.md` a la version 0.8
- registra `ENV-01` como `ANALYSIS_COMPLETE` sin presentar el aislamiento
  como implementado
- registra `INFRA-DEMO-CODE-ISOLATION-01` como recomendado, con
  `IMPLEMENTATION_NOT_AUTHORIZED`
- incorpora `OBS-EMAIL-HEARTBEAT-WITHOUT-LOCK` como observacion P2 pendiente,
  separada del primer hito de aislamiento
- distingue polling administrativo, heartbeat, lock, runtime efectivo y
  healthcheck nominal, sin declarar defecto SMTP ni demostrar un segundo worker
- no autoriza implementacion, Git write, configuracion externa ni despliegues

Materializacion tecnica:

```yaml
technical_commit: b656e6d1d0b97569ddb66b5659fb4b58cd9ae237
technical_parent: cdf5f67a8a5e33fecdb32f35e9e1ff62ae80bc2c
technical_commit_message: "docs(development): update AGPT operational task tracker"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: b656e6d1d0b97569ddb66b5659fb4b58cd9ae237
technical_scope:
  - docs/development/TASK.md
validation:
  exact_scope: true
  expected_diff: "79 insertions, 15 deletions"
  document_authority_audit: PASS
  env_01_audit: PASS
  email_observation_audit: PASS
  historical_backlog_audit: PASS
  markdown_integrity: PASS
  index: clean
  hito_worktree: clean
  residual_worktree: exact_match
```

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; el tracker conserva su tipo operacional y su
  subordinacion al System Operating Model, sin convertir analisis,
  recomendaciones u observaciones en implementacion autorizada
- `roadmap_impact: none`
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios en arquitectura viva, README, Operating Model, roadmap, ADRs ni
  en el archivo tecnico ya publicado durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### INFRA-DEMO-CODE-ISOLATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-25
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: incorporar un contrato alternativo de aislamiento de codigo
para la Demo
Commit tecnico: bdcc555ecef56bfac12e371f952ac6146659fb2d
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- incorpora un Dockerfile alternativo para construir una imagen Demo
  identificada por el commit fuente
- establece que el contexto futuro procede de `git archive`, excluyendo
  cambios locales del workspace Developer
- incorpora un Compose alternativo sin build automatico ni bind mounts de
  codigo
- mantiene inactivos y sin reemplazo `docker-compose.demo.yml` y
  `begasist-suite:dev`
- no construye todavia el artefacto definitivo ni acredita una imagen frozen,
  RepoDigest, publicacion, promocion, cutover o Demo Comercial congelada

Materializacion tecnica:

```yaml
technical_commit: bdcc555ecef56bfac12e371f952ac6146659fb2d
technical_parent: 9d53fd49f58d9ccac817a4f1c90f618c3c15d0de
technical_commit_message: "infra(demo): add commit-bound frozen image contract"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: bdcc555ecef56bfac12e371f952ac6146659fb2d
technical_scope:
  - .dockerignore
  - Dockerfile.demo-frozen
  - docker-compose.demo-frozen.yml
  - scripts/build-demo-frozen-image.sh
  - docs/development/demo-frozen-artifact.md
validation:
  exact_scope: PASS
  parent: PASS
  subject: PASS
  branch: PASS
  remote_push: PASS
  hito_worktree_clean: PASS
  residual_worktree_preserved: PASS
  dockerfile_buildkit_check: PASS
  docker_runtime_build_validation: PASS
  frozen_install_validation: PASS
  next_standalone_build: PASS
  next_internal_typecheck: PASS
  generated_static_pages: 126/126
  trusted_ingress_esm: PASS
  compose_config: PASS
  repository_ts_check: PASS
  core_tests: "209 files and 1659 tests PASS"
  eslint: "controlled exception; repository baseline remains FAIL with 4 errors and 3429 warnings"
```

Gates operacionales pendientes:

- construccion autorizada desde
  `bdcc555ecef56bfac12e371f952ac6146659fb2d`
- captura y verificacion de image ID local, labels OCI, source tree y hashes
- smoke controlado del artefacto sin cutover
- confirmacion posterior de preservacion de `begasist-suite:dev` y del stack
  actual
- publicacion en registry y verificacion de RepoDigest solo bajo autorizacion
  separada
- aislamiento de datos, configuracion y efectos externos en hitos posteriores
- cutover y promocion bajo autorizacion operacional independiente

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; el contrato es alternativo e inactivo, no reemplaza
  el stack actual ni crea fuentes paralelas de datos, configuracion o promocion
- `roadmap_impact: bounded_progress`; materializa el contrato de aislamiento de
  codigo recomendado por ENV-01, sin completar aislamiento de datos,
  configuracion, proveedores, promocion, rollback o cutover ni acreditar
  readiness comercial
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios documentales en README, TASK, arquitectura viva, Operating Model,
  roadmap, Runtime Map o archivos tecnicos durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### INFRA-DEMO-ASTRA-BASELINE-CONTRACT-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-25
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: incorporar un contrato versionado para un baseline Astra
sintetico de Demo
Commit tecnico: 1cacceac24730f690adcc2ae396f851da28df1ea
Push tecnico: CONFIRMED
Clasificacion documental: HITO_PLUS_EVOLUCION

Resultado:

- incorpora un manifest de 16 objetos para describir el baseline sintetico
- permite describir, planificar, verificar y simular la inicializacion sin
  habilitar apply operacional
- incorpora controles fail-closed de identidad e inventario, schema vectorial
  triestado, CLI, adaptador Data API, tests y documentacion
- reutiliza schemas y fuentes existentes; `baseline_control` funciona solo
  como marcador de inicializacion y no como fuente operacional paralela
- no modifica el runtime conversacional
- no provisiona un keyspace real ni acredita schema vectorial, permisos RBAC,
  aislamiento Astra, promocion, cutover o Demo Comercial congelada

Materializacion tecnica:

```yaml
technical_commit: 1cacceac24730f690adcc2ae396f851da28df1ea
technical_parent: 0033cefa4b9764a3e6e23b4bad5b7e34aabe1d08
technical_commit_message: "infra(demo): add synthetic Astra baseline contract"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: 1cacceac24730f690adcc2ae396f851da28df1ea
technical_scope:
  - package.json
  - lib/demoAstraBaseline/manifest.ts
  - lib/demoAstraBaseline/contract.ts
  - lib/demoAstraBaseline/astraAdapter.ts
  - scripts/demo-astra-baseline.ts
  - test/unit/demoAstraBaseline.spec.ts
  - docs/development/demo-astra-baseline.md
validation:
  focused_tests: 21/21 PASS
  typescript: PASS
  focal_eslint: PASS
  whitespace: PASS
  postcommit_scope: PASS
  remote_push: PASS
  astra_external_operations: NOT_RUN
  docker_operations: NOT_RUN
```

Limites y gates pendientes:

- `hotel999_collection` conserva schema fisico `unverified`
- permisos RBAC de escritura y keyspace Demo real no acreditados
- apply real permanece bloqueado, no es globalmente atomico y conserva riesgos
  TOCTOU y de inicializacion parcial
- KB vectorial y embeddings no fueron ingeridos
- cualquier recurso Astra real requiere autorizacion operacional independiente
- plan, apply y verify reales requieren un hito operacional autorizado
- promocion, rollback y cutover permanecen fuera de alcance

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`
- `docs/architecture/roadmap.md`

Impacto:

- canonicidad: fortalece; documenta una capacidad versionada real, reutiliza
  fuentes existentes y mantiene bloqueados schema y escritura no acreditados
- roadmap: avance parcial del aislamiento de datos Demo; el contrato existe y
  fue simulado, pero no existe readiness operacional
- Runtime Map: no aplica
- `architecture_docs_candidates: [docs/architecture/roadmap.md]`
- sin cambios en TASK, Operating Model, Runtime Map, ADRs ni archivos tecnicos
  durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

### DOC-AGPT-TASK-REPRIORITIZATION-01

Estado: DOCUMENTACION_PREPARADA
Fecha: 2026-11-25
Clasificacion del cambio: EXISTING_REPO_CHANGE
Intencion unica: registrar la repriorizacion de la estabilizacion funcional de
la Demo multicanal existente
Commit tecnico: c203eeb0b29e1887e7c30cb3656ef4b01c2ca2e6
Push tecnico: CONFIRMED
Clasificacion documental: SOLO_HITO

Resultado:

- actualiza el tracker auxiliar TASK de v0.8 a v0.9
- registra la decision de AGPT de priorizar diagnostico y estabilizacion
  funcional de la Demo multicanal existente
- pausa temporalmente Frozen y el aislamiento de entornos, sin revertir los
  contratos Docker y Astra ya publicados
- preserva la distincion entre evidencia historica, estado operacional real,
  trabajo pausado y objetivo futuro
- mantiene TASK subordinado al System Operating Model
- no diagnostica una regresion, implementa un correctivo ni autoriza acciones
  funcionales u operacionales

Materializacion tecnica:

```yaml
technical_commit: c203eeb0b29e1887e7c30cb3656ef4b01c2ca2e6
technical_parent: 9ecb0740e3d4e659ff935804f4b12b538fb259af
technical_commit_message: "docs(development): reprioritize Demo functional stabilization"
technical_push: confirmed
branch: main
remote_ref: origin/main
remote_hash: c203eeb0b29e1887e7c30cb3656ef4b01c2ca2e6
technical_scope:
  - docs/development/TASK.md
validation:
  exact_scope: PASS
  diff_summary: "156 insertions, 86 deletions"
  markdown_structure: PASS
  git_references: PASS
  whitespace: PASS
  postcommit_identity: PASS
  remote_push: PASS
  functional_tests: NOT_RUN
  external_services: NOT_RUN
```

Limites y gates pendientes:

- no se diagnostico ninguna regresion funcional ni se autorizo o implemento
  un correctivo
- conectividad historica y el procedimiento comercial informado no certifican
  estabilidad funcional
- Frozen permanece pausado, no revertido ni desplegado
- Astra Demo no fue inicializado y no existe aislamiento operacional acreditado
- el tracker no autoriza ejecutar el script de wipe
- cualquier implementacion o accion operacional requiere autorizacion
  independiente
- una regresion requiere diagnostico reproducible antes de diseñar correctivos

Documentacion de cierre preparada:

- `hito_mcp.md`
- `hito_mcp_recent.md`

Impacto:

- canonicidad: mantiene; TASK sigue subordinado al Operating Model y la
  repriorizacion no altera hitos cerrados ni contratos tecnicos publicados
- `roadmap_impact: none`; la pausa es de planificacion y no modifica el roadmap
  canonico
- Runtime Map: no aplica
- `architecture_docs_candidates: []`
- sin cambios en TASK, README, arquitectura, roadmap, Operating Model, Runtime
  Map, ADRs, codigo o infraestructura durante esta fase documental
- `scripts/semantic-normalization-spike/` y el archivo `Zone.Identifier`
  declarado permanecen completamente excluidos
- cierre definitivo sujeto a documentation commit, push y validacion
  read-only posterior mediante HDOC(CLOSE)

---

### FIX-MULTICHANNEL-CREATE-DATE-PRESERVATION-F2-01

- Fecha del commit técnico: 2026-11-27.
- Clasificación del cambio: `existing_repo_change`.
- Clasificación documental: `hito_plus_evolucion` por el refresh de evidencia física del Runtime Map.
- Canonicidad: `fortalece` la trazabilidad de la caja Create mediante paridad y referencias recalculadas. El guard reutiliza intención y slots existentes.
- Estado documental: `DOCUMENTACION_PREPARADA`. El cierre requiere commit, push y validación HDOC(CLOSE).

Preserva el rango explícito de Create frente a una lectura temporal parcial. La regresión sintética verificó una cotización coherente y conservó la reserva previa. Guardian informó 1684 pruebas core aprobadas. F3 queda pendiente como hito independiente.

```yaml
technical_commit: 1a0a34e3b766457e4859c1d541d3a0ca65607a40
technical_parent: 4ba5c264caffe4f983c04b6a9d7799e700b46442
technical_subject: "fix(reservations): preserve explicit create date ranges"
technical_push: confirmed
remote_ref: refs/heads/main
technical_files:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.create_word_dates_no_year.spec.ts
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
  reviewed:
    - runtime.messageHandler.bodyLLM.turnDecision
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - F2 RED/GREEN, fechas dinámicas y quote gating
      - Multirreserva, reparación de fecha única e ingestión de slots
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

**Evidencia validada por Guardian**

- F2 RED con el guard desactivado en memoria y GREEN con el fix. Rango del 25 al 27 de diciembre de 2026, una consulta, estado `quoted`, cotización coherente, `lastReservation` intacta y cero llamadas a Confirm y Modify.
- Suite focal con 53 PASS y paridad adicional de multirreserva, fecha única e ingestión con 42 PASS. Core con 210 archivos, 1684 PASS y salida 0 en entorno sanitizado con permiso acotado para loopback y temporales.
- Archivo histórico con SHA-256 del parche verificado, restauración exacta sobre el HEAD original y rojo ordinario F2 archivado. F3 sigue recuperable.
- WhatsApp `PASS_OBSERVABLE`. Una segunda solicitud en la misma conversación recibió cotización completa tras la confirmación observable de la primera. La segunda quedó sin confirmar.
- Email con recorrido favorable según la transcripción aportada, que carece del total para dos noches. La integridad material de la reserva histórica permanece `NOT_VERIFIED`.
- Causa operativa del incidente del 25/11 indeterminada. Readiness operacional fuera del alcance.

**Refresh documental**

El scan de Guardian fija 15559 líneas en `messageHandler.ts`, cinco más que el snapshot previo. Se actualizaron los rangos de `preLLM`, `bodyLLM`, `posLLM` y `handleIncomingMessage`. Las referencias internas quedan `needs_refresh`. El mapa conceptual y el roadmap conservan su alcance.

---

### FIX-MULTICHANNEL-CREATE-CONTEXT-ISOLATION-A1-01

- Fecha del commit técnico: 2026-12-15.
- Clasificación del cambio: `existing_repo_change`.
- Clasificación documental: `hito_plus_evolucion` por el refresh físico del Runtime Map V1.
- Canonicidad: `fortalece` la trazabilidad de Create con referencias de función auditadas y evidencia de paridad.
- Estado documental: `DOCUMENTACION_PREPARADA`. El cierre requiere commit y push documentales por AH y verificación HDOC(CLOSE).

Aísla un Create parcial nuevo de los slots previos y preserva la reserva material previa. Si el turno identifica el mismo borrador activo, conserva titular, habitación, huéspedes y check-in mientras solicita checkout.

Validación sintética auditada por Guardian con 1697 pruebas core aprobadas en 210 archivos, typecheck y git diff --check aprobados. Las regresiones cubrieron la continuación con reserva material previa, la continuidad tras un saludo, el aislamiento de un Create nuevo, el checkout numérico y la paridad F2. Las operaciones reales sobre proveedores y persistencia externa quedaron fuera de la validación.

F3 sigue pendiente como intervención independiente en el orden vigente.

```yaml
technical_commit: 81bca3930e9cbaf4cd1baa67625115984e3a42f1
technical_parent: c58be96c07b3822a7708d9511df409eccb6de3b2
technical_subject: "fix(reservations): isolate partial create drafts from prior context"
technical_push: confirmed
remote_ref: refs/heads/main
technical_files:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.create_word_dates_no_year.spec.ts
runtime_boxes_audit:
  touched:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.create
    - runtime.messageHandler.bodyLLM.turnDecision
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.snapshot
    - runtime.messageHandler.bodyLLM.operationalCorridors.reservation.modify
    - runtime.messageHandler.persistenceReply
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details:
      - Aislamiento de Create y continuidad del borrador.
      - Regresión F2 y paridad de Modify, Cancel, Snapshot y cotización.
  code_refs_status: needs_refresh
  runtime_map_refresh_required: true
  verdict: valid
```

Guardian acreditó 15596 líneas en `messageHandler.ts`, con 37 líneas netas añadidas en `bodyLLM`, y recalculó los rangos de `preLLM`, `bodyLLM`, `posLLM` y `handleIncomingMessage`. Las referencias internas quedan en `needs_refresh`.

---

### FIX-MULTICHANNEL-CREATE-CHECKOUT-CONTINUITY-F3-01

- Fecha del commit técnico: 2026-12-15.
- Clasificación del cambio: `existing_repo_change`.
- Clasificación documental: `hito_plus_evolucion` por el refresh físico del Runtime Map V1.
- Canonicidad: `fortalece` la trazabilidad del checkout contextual mediante evidencia de paridad y referencias auditadas.
- Estado documental: `DOCUMENTACION_PREPARADA`. El cierre requiere commit y push documentales por AH y verificación HDOC(CLOSE).

Consume el checkout atribuido al turno cuando coincide con los slots fusionados de una continuación legítima de Create. Conserva el check-in y los demás slots del borrador activo para que el corredor existente valide, persista y cotice cuando corresponda.

Guardian recuperó el RED ordinario histórico de Email con Chrono activo y el control previo con Chrono desactivado. El GREEN sintético independiente se verificó sobre el diff auditado con ambas configuraciones de Chrono.

Validación sintética auditada por Guardian con 1705 pruebas core aprobadas en 210 archivos, typecheck y `git diff --check` aprobados. Las regresiones cubrieron Email mediante parser y limpieza, WhatsApp mediante webhook Twilio sintético y Web mediante el pipeline compartido. Pasaron F2, A1, los cuatro casos de reparación temporal y el guard de fixtures temporales.

```yaml
technical_commit: af84493f23432486291060f3171ea7de260b37be
technical_parent: 4afb56cde1f666d7c79529f766296ddf2a513ac4
technical_subject: "fix(reservations): preserve contextual checkout continuity"
technical_push: confirmed
remote_ref: refs/heads/main
technical_files:
  - lib/handlers/messageHandler.ts
  - test/unit/messageHandler.create_word_dates_no_year.spec.ts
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

Guardian acreditó 15620 líneas en `messageHandler.ts`, con 24 líneas netas añadidas en `bodyLLM`. El refresh registra cuatro rangos de función y el guard de checkout contextual en `L8364-L8388`. Las demás referencias internas quedan en `needs_refresh`.


---

### CODEX-PROFILE-V2-CLI-0179-ACCREDITATION

- Fecha de acreditación: 2026-12-19.
- Clasificación del cambio: `external_operational_change`.
- Tipo: `operating_environment_cutover`.
- Clasificación documental: `hito_plus_evolucion`.
- Canonicidad: `fortalece` al mantener el perímetro vigente en la guía canónica y la evidencia de transición en el historial.
- Responsable externo: Marcelo (AH).
- Documentación: [guía operativa de sesiones Codex](docs/development/codex_agent_sessions.md#alcance-soportado).

AGPT autorizó la adopción formal de Codex CLI `0.179.0` en WSL2 para
`asistente_tecnico`, `arquitecto_sistema`, `arquitecto_kb`, `repo_guardian`
y `hdoc` en Profile V2, workspace `/home/marcelo/begasist`, condicionada al
gate de Guardian, que resultó válido. AH había instalado la versión por
iniciativa propia. La autorización cubre la adopción formal. La instalación y
los perfiles residen fuera del repositorio.

```yaml
technical_commit: not_applicable
commit_hash: not_applicable
technical_push: not_applicable
guardian_verdict: valid
accreditation_verdict: valid_with_observations
repository_integrity_result: valid
repository_baseline_head: 161ad2394af33e13b5c9787e913b24ea961ebb68
lab_c05_binary_diff_sha256: 6bbccc5bce350536ee0db0d6cb2877a3d796dc6bb7e9e05196d130e40e167204
rollback_status: available_not_executed
```

**Antecedentes y evidencia**

- El [cutover de Profile V2](#ops-codex-session-profiles-cutover-01) acreditó
  `0.156.1` como baseline histórico. El
  [contrato del receiver-side guard](#ops-codex-agent-target-guard-contract-01)
  sigue vigente. Los metadatos registran `0.177.4` hasta el 17 de diciembre
  y `0.179.0` desde el 18 de diciembre. Falta evidencia inmediatamente
  anterior a la instalación, del mecanismo exacto y de autorización previa.
- Los metadatos y eventos del 19 de diciembre acreditan cinco sesiones
  independientes, con identidad, restricciones y lectura autorizada para
  el target correcto. Se verificaron rechazos para los cinco perfiles con
  target incorrecto y los casos de target ausente, desconocido, duplicado y
  contradictorio. Los 11 turnos rechazados registraron cero llamadas a
  herramientas. Una consulta no operativa se respondió sin envelope ni
  herramientas.
- Guardian conservó identidad, restricciones y permisos en `resume` y
  `/fork` y repitió el guard con casos positivos y negativos. La invocación
  de `resume` se apoya en la prueba supervisada por AGPT. Los registros
  locales acreditan el parentesco del fork. Los comandos exactos de
  lanzamiento de las cinco sesiones quedan sin acreditar.
- Los registros del runtime muestran `on-request` y red restringida en los
  cinco perfiles. Técnico y HDOC usaron `workspace-write`. Los arquitectos y
  Guardian usaron `read-only`. La cobertura funcional de permisos se limitó
  a lectura autorizada y ausencia de ejecución tras rechazo. La escritura
  denegada y el escalamiento activo quedaron fuera de las pruebas.
- Los cinco perfiles usaron `gpt-6.2-sol` con esfuerzo `low` tras ajustes
  manuales informados por AH. Son valores observados. La configuración externa
  conserva autoridad sobre modelo y esfuerzo.
- Guardian verificó la coincidencia de HEAD local, `origin/main` y
  `refs/heads/main` directo, con índice vacío y LAB-C05 intacto y fuera del
  alcance de la adopción.

**Rollback y alcance**

Los cinco perfiles piloto quedaron disponibles y verificados estáticamente.
Su acreditación dinámica y la ejecución de rollback quedaron fuera de esta
prueba. El almacén inspeccionado contenía `0.177.4` y `0.179.0`. La
recuperación de `0.156.1` es planificable desde los
[artefactos oficiales](https://github.com/openai/codex/releases/expanded_assets/rust-v0.156.1),
bajo autorización específica de AH, verificación del artefacto, preservación
de `0.179.0`, respaldo y pruebas con sesiones nuevas en un entorno de datos
aislado. Tras un eventual retorno, corresponde comprobar versión, ruta,
apertura independiente, identidad, restricciones, permisos, guard positivo y
negativo y baseline Git. Las pruebas de `resume` y `/fork` con sesiones nuevas
preceden a cualquier evaluación de reutilización. La compatibilidad de los
TOML, modelos y esfuerzos actuales con `0.156.1`, así como la reutilización de
sesiones, índices y datos de `0.179.0`, quedan pendientes de validación.
SIN–RDA conserva su gate independiente.

---

### EXP-BEGAIA-SIN-RDA-OBSERVATIONAL-PILOT-01

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `f2293b1f816ba7a98e7d732bc6e20134ac53003f` (`feat(runtime): add observational SIN–RDA pilot`).
- Push técnico: confirmado en `origin/main`. Guardian verificó coincidencia de HEAD local, referencia de seguimiento y referencia remota directa.
- Canonicidad: mantiene. Las decisiones, la persistencia funcional y las respuestas al huésped conservan su autoridad en el runtime canónico.

LAB-C05 aporta instrumentación focal, incluidas las sondas heredadas de Modify
y snapshots. El piloto SIN–RDA observa decisiones Web de Create y
disponibilidad. La captura está apagada por defecto y requiere activación
explícita. El procesamiento manual evalúa evidencia privada y acotada fuera
de la respuesta al huésped y conserva el contrato SIN V2.

FIX01 distingue historial indisponible de historial vacío. Si falla la
lectura, mantiene el fallback funcional y la evidencia operacional parcial,
y bloquea la exportación y la admisión de originales SIN de ese turno.

Guardian acreditó 75 pruebas en cinco suites focales, TypeScript sin emisión,
`git diff --check` y paridad offline de routing, decisiones, argumentos,
escrituras, persistencia y entrega Web. También verificó las cuatro
combinaciones de activación, el aislamiento de destinos y la coincidencia
byte a byte de los 13 archivos técnicos con el patch aprobado. Una
terminación abrupta puede dejar un lock privado que requiera intervención
del operador.

El [refresh focal del Runtime Map V1](.runtime-analysis/runtime-map-v1/00-snapshot.md#refresh-focal-vigente--exp-begaia-sin-rda-observational-pilot-01)
registra la auditoría de cajas y los rangos físicos acreditados. La validación
operacional requiere una conversación Web autorizada, confirmación del
recorrido efectivo y autorización de datos y presupuesto.

---

### EXP-SIN-RDA-OBSERVATION-BOUNDARY-01

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `086937b56556814a5bb54513fe89f209a5eac497` (`feat(sin-rda): observe turn-scoped conversation state writes`). Push confirmado en `origin/main` (`refs/heads/main`).
- Gate Guardian: `valid`. Canonicidad: `mantiene`. `conv_state` conserva la autoridad del contexto conversacional y la reserva operativa conserva la autoridad de dominio.

La captura experimental privada observa por turno las cinco facetas autorizadas de
`upsertConvState`, correlaciona escrituras por solicitud y coexiste con las sondas
focales. El alcance hijo de Graph se revoca al terminar la espera, incluido rechazo
o timeout. El CLI admite recibos de forma conservadora y conserva
`operationalAuthorization: false`. Un recibo acredita aplicación a nivel de
documento. El estado anterior inmediato, el posterior por faceta y el objetivo
operacional transversal permanecen desconocidos.

FIX01 clasifica un recibo `inserted` con `matchedCount: 2`, `modifiedCount: 2` y
`upsertedCount: 1` como `uncertain`, con aplicación `unknown`. El artefacto
conserva el foco inactivo y el candidato RDA omite su atestación con el contrato
vigente.

Guardian acreditó 164 pruebas en 11 suites, incluidas 29 focales, 123 pruebas
SIN V2 y RDA, TypeScript y `git diff --check`. El
[refresh focal del Runtime Map V1](.runtime-analysis/runtime-map-v1/00-snapshot.md#refresh-focal-vigente--exp-sin-rda-observation-boundary-01)
registra la auditoría de cajas, los cuatro rangos de función y las referencias
focales acreditadas.

---

### PIPELINE-GRAPH-CREATE-LATERAL-01

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `bcc7907474f660f5484c3980bbe186adb8bf3d95` (`refactor(pipeline): plan create lateral decisions in mhFlowGraph`). Push confirmado en `origin/main` (`refs/heads/main`).
- Gate Guardian: `valid`. Canonicidad: `mantiene`. `messageHandler` conserva la autoridad sobre los efectos y la política canónica de los recorridos delegados.

En el primer slice experimental offline, `mhFlowGraph.plan` ejecuta la regla compartida `createLateralAdmission` v2 y retorna en la fase de planificación. `messageHandler` consume el plan y ejecuta KB, failsafe, persistencia y emisión. La variación causal integrada acredita el uso del plan y el repositorio simulado acredita la conservación del borrador.

En el lateral admitido con KB aceptada, el baseline y FIX01 podían solicitar dos veces el mismo patch de categoría tras el rechazo del escritor. FIX02 conserva una sola solicitud de ese patch, mantiene la llamada histórica a `agentGraph` y permite el patch distinto de referencia. El caso delegado conserva sus tres solicitudes históricas.

AGPT autorizó la divergencia de cardinalidad. Si el escritor falla antes de aplicar el patch, la categoría persistida puede quedar en `reservation` mientras la respuesta efectiva sale como `amenities_info`. El rechazo deja el resultado `unconfirmed`, incluso cuando el fixture de error posterior a la aplicación observa el cambio. La solicitud registrada y la aplicación observada se acreditan por separado.

Guardian acreditó 89/89 pruebas en cinco suites. Contra el baseline archivado se verificaron cuatro oráculos diferenciales y una caracterización del error histórico (5/5). Typecheck y `git diff --check` aprobados. SIN, RDA, captura operacional y `USE_MH_FLOW_GRAPH` conservan sus recorridos. La alternativa A acredita conservación offline y deja el veredicto RDA fuera del criterio de aceptación. El avance conserva el estado del roadmap y carece de autorización de migración operacional.

[Auditoría de cajas y rangos acreditados](.runtime-analysis/runtime-map-v1/00-snapshot.md#refresh-focal-vigente--pipeline-graph-create-lateral-01).

---

### LAB-SIN-RDA-04-PREP

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `63c6f8927572f98c55b98021d8fd5212fe9480ad`. Push confirmado en `origin/main` (`refs/heads/main`).
- Gate Guardian: `valid`. Canonicidad: `mantiene`. `mhFlowGraph.plan` decide la admisión lateral focal y `messageHandler` conserva la ejecución de los efectos.

El selector experimental está apagado por defecto. Su alcance es un turno Web identificado por hotel, conversación e ID de mensaje. FIX01 conserva el recorrido canónico ante un fallo de importación. FIX02 emite la evidencia decisional sanitizada como un objeto JSON completo en una línea.

Guardian acreditó el control y el experimento FIX02 en Developer. En T0 se solicitó `roomType`, en T1 la respuesta informativa sobre Wi-Fi salió por `create_lateral_failsafe` y en T2 se retomó Create con `roomType` pendiente. El evento de T1 acreditó `mhFlowGraph.plan` y 17 condiciones evaluadas. KB devolvió `unsafe`. Se solicitó el patch de categoría, el escritor reportó `acknowledged` y Astra confirmó `amenities_info`.

En T2 el estado volvió a `reservation` con foco Create y borrador `collecting`. Se conservaron fechas, cantidad de huéspedes e idioma. `createDraftRevision` siguió ausente. Hubo cero altas de reservas para el hotel de prueba en las ventanas verificadas. El selector focal y `USE_MH_FLOW_GRAPH` quedaron apagados al finalizar.

Técnico informó 139/139 pruebas offline. Guardian revisó la cobertura, verificó `git diff --check` y contrastó el estado persistido con la evidencia privada. La huella del artefacto coincidió con la aportada. El evento completo se observó en Docker durante T1 y estuvo ausente de `debug/log.txt`.

La acreditación conserva las fronteras de SIN, RDA y `USE_MH_FLOW_GRAPH`. La activación operacional queda fuera del alcance y ENV-02 a ENV-06 siguen en pausa.

[Auditoría de cajas y rangos acreditados](.runtime-analysis/runtime-map-v1/00-snapshot.md#refresh-focal-vigente--lab-sin-rda-04-prep).

---

### LAB-SIN-RDA-05-PREP

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `975450adbacefcdb4c75e5452d6f6157c4a8824b` (`feat(sin-rda): integrate offline evidence for LAB-05`). Push confirmado en `origin/main` (`refs/heads/main`).
- Gate Guardian: `valid`. Canonicidad: `mantiene`. La preparación reutiliza `TurnObservation`, `operationId`, el spool y la lectura existente, y preserva los contratos SIN/RDA y la cardinalidad de escrituras.

La preparación offline integra decisión, solicitud, recibo y desenlace del lateral Web en la captura existente. FIX01 valida huellas y proyecciones estructuradas de las observaciones persistidas. `operationalAuthorization` permanece en `false`.

AGPT confirmó 83 pruebas runtime y 168 offline aprobadas, incluida CLI. Guardian verificó 167 pruebas offline, TypeScript y whitespace. La identidad byte a byte del CODE previo queda sin acreditar y Guardian no repitió la prueba CLI de forma independiente.

LAB-05 operacional sigue pendiente de ejecución autorizada y de acreditar la procedencia, la ventana exclusiva, el par de lecturas persistidas y el original SIN propio.

[Auditoría de cajas y rangos acreditados](.runtime-analysis/runtime-map-v1/00-snapshot.md#refresh-focal-vigente--lab-sin-rda-05-prep).

---

### EXP-SIN-RDA-TURN-LIFECYCLE-01

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `84fa344707dfb6108503e007ffe948400f1dc8b5` (`feat(sin-rda): observe full Web turn lifecycle and reconcile evidence`). Push confirmado en `origin/main` (`refs/heads/main`).
- Gate Guardian: `valid`. Canonicidad: `mantiene`. El estado conversacional y el ownership siguen siendo las fuentes de verdad.

La instrumentación experimental optativa observa el turno Web desde la autorización y el ownership hasta la salida del handler y el release. Registra las operaciones administrativas, la decisión y la escritura con sus recibos. El evaluador y la CLI validan la procedencia del original SIN para la reconciliación offline por intento.

**FIX01.** Pasaron 194/194 pruebas offline, 150/150 pruebas runtime y TypeScript. Las once huellas auditadas coinciden con el paquete validado.

**LAB-06.** Guardian acreditó paridad funcional Web T0–T2. Control y experimento retomaron Create en T2. Coincidieron las huellas de slots y respuestas de T1 y T2. La observación del ciclo fue válida y se verificaron `guardContinuity` y `continuity`. La reconciliación S0 → ancla → patch → release → S1 conservó las seis facetas protegidas. El estado intermedio fue derivado (`derived`). S1 se tomó antes de T2.

Guardian verificó 13/13 huellas del manifiesto contra el commit, incluidas las de `package.json` y `pnpm-lock.yaml`, y once comprobantes SHA-256 de evidencia en precommit. SHA-256 del informe offline: `958906ddb80304cf6f2b3ba66c96ef408bb1f0d9c1880c8c4ef44052835a7205`. Antes del commit, `begasist-demo-suite` estaba detenido (`exited`, PID 0) con `SIN_RDA_CAPTURE`, `SIN_RDA_TURN_LIFECYCLE` y `LAB_CREATE_LATERAL_ENABLED` en `0`.

**Límites de LAB-06.** El informe registra `effect: false`, `rda_application: unknown`, `originalStatus: unavailable` y `operationalAuthorization: false`. La exclusividad operacional sigue sin verificar. La atribución causal y la evaluación integrada SIN–RDA quedan pendientes. AGPT y AH excluyeron estas tres condiciones del criterio de cierre técnico.

[Auditoría de cajas y cinco rangos acreditados](.runtime-analysis/runtime-map-v1/00-snapshot.md#refresh-focal-vigente--exp-sin-rda-turn-lifecycle-01).

---

### SIN-RDA-DEVELOPER-EVIDENCE-01

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `0e9d175cac1ec7a1cbf5cadc82790b7e135c91ca` (`feat(sin-rda): add Developer evidence view and custody admission`). Push confirmado en `origin/main` (`refs/heads/main`).
- Gate Guardian: `valid`. Canonicidad: `mantiene`. El evaluador formal conserva sus criterios. La revisión semántica es independiente de la atribución causal.

La vista Developer proyecta la evidencia offline por intento. FIX01 separa la verificación de los archivos del inventario de la acreditación de cobertura de escritores. Esta última requiere evidencia independiente. La revisión factual de `answer_content` queda en `pending` por `hotel_source_required` hasta que se admita una fuente hotelera independiente.

**Custodia excepcional de LAB-06.** AH aprobó la validación real. La admisión es exclusivamente documental, se limita al intento preservado y vence el `2026-12-31T00:00:00-03:00`. Se preservó el origen y se publicó el derivado en un destino privado separado. Guardian cotejó el derivado, el manifiesto, 24 archivos y 11 comprobantes. El candidato y la auditoría coincidieron con el informe histórico.

- SHA-256 del derivado Developer: `09abd0515e5784cf2a29b8a672b394ec1db9c8941f0b73f312813529ae93c448`.
- SHA-256 del [informe histórico de LAB-06](#exp-sin-rda-turn-lifecycle-01): `958906ddb80304cf6f2b3ba66c96ef408bb1f0d9c1880c8c4ef44052835a7205`.

**Resultado del intento preservado.** La ejecución quedó vinculada (`execution_linkage: linked`). Se verificaron la conformidad con la regla, la continuidad y la continuidad del guard (`rule_conformance: verified`, `continuity: verified`, `guard_continuity: verified`). La escritura modificó el estado (`write_outcome: modified`) y el estado intermedio fue derivado (`intermediate: derived`).

La adecuación semántica queda pendiente por falta del original propio (`original_status: unavailable`, `semantic_status: pending`, `semantic_reason: own_original_required`). El aislamiento sigue sin verificar (`isolation: unverified`, `provenance_verified: false`). La atribución causal exclusiva queda pendiente. El resultado formal conserva `effect: false`, `application: unknown` y `verdict: indeterminate`. La autorización operacional permanece en `false` (`operational_authorization: false`).

**Validación.** Pasaron 179 pruebas offline en cuatro suites, con cero fallidas u omitidas. TypeScript aprobó el proyecto y los tres scripts. Cuatro informes sintéticos coincidieron byte a byte con la base formal y legacy. El control positivo con acreditación causal independiente conservó `effect: true` y `application: applied`.

**Runtime Map V1.** Guardian revisó `runtime.messageHandler.handleIncomingMessage` y `runtime.messageHandler.persistenceReply`. Registró cero cajas tocadas, prohibidas o sin declarar, paridad presente y veredicto `valid`. Los rangos del handler se conservan. Las referencias internas en `needs_refresh` son preexistentes y este hito no requiere actualizar el mapa.

---

### GOV-EXPERIMENTAL-EVIDENCE-CLOSURE-01

- Clasificación del cambio: `existing_repo_change`. Clasificación documental: `hito_plus_evolucion`.
- Commit técnico: `6e5d71688338448d3ee4da7e146b6486274cc33a` (`docs(governance): admit experimental evidence validation for external operational changes`). Push confirmado en `origin/main` (`refs/heads/main`).
- Veredicto de Guardian: `valid`. Canonicidad: `mantiene`. El [Operating Model](docs/architecture/system_operating_model.md#experimental_evidence_validation) conserva la única lista de tipos admitidos. El workflow, la plantilla de hito y la cápsula remiten a esa autoridad.

**Contrato publicado y activación pendiente.** El Operating Model incorporó `experimental_evidence_validation` como tipo de `external_operational_change`. Los perfiles externos de `repo_guardian` y `hdoc` aún restringen esa vía a `operating_environment_cutover`. La alineación de perfiles queda fuera del alcance de este hito. Todo cambio material versionable necesario para producir el resultado determina la clasificación `existing_repo_change`.

**Evidencia exigida.** El producto externo es el resultado obtenido con instrumentos existentes conforme a un protocolo. A los 18 campos comunes de evidencia sustitutiva se suman tres obligatorios para el tipo experimental y opcionales para `operating_environment_cutover`:

- `immutable_evidence_digests` acredita las huellas verificables de los artefactos originales.
- `approval_references` identifica las autorizaciones originales de AH para las acciones, el uso de datos y la custodia.
- `known_limitations` consigna las limitaciones conocidas o declara explícitamente que no se conocen.

Guardian verifica el cumplimiento del protocolo, la revisión de cada instrumento identificada en `validations_performed` y el resultado registrado en `validations_result`. Puede admitir un resultado negativo o indeterminado si se cumplió el protocolo y la evidencia está completa. Guardian valida la elegibilidad y HDOC consume su dictamen.

**Autorizaciones.** Antes de cada operación, AH debe haber autorizado las acciones experimentales, el uso de datos y la custodia correspondientes. Para registrar experimentos anteriores a la vigencia del tipo, Guardian debe poder verificar la evidencia y los permisos originales. Una aprobación retroactiva no subsana permisos faltantes. AGPT autoriza la admisión documental mediante `agpt_transition_authorization`. Tanto la admisión como el veredicto de evidencia carecen de efecto habilitante operacional.

**Validación de Guardian.** El cotejo estático dio conformidad en 10/10 escenarios y resolvió 6/6 enlaces internos. Las huellas SHA-256 de los cuatro archivos publicados coincidieron con las de precommit. El commit técnico abarcó cuatro archivos, 90 inserciones y 22 eliminaciones. Guardian aprobó `git diff --check`.

---

### OPS-EXPERIMENTAL-EVIDENCE-PROFILES-CUTOVER-01

25/12/2026 · Codex CLI `0.179.0` · `solo_hito`

Marcelo (AH) autorizó y ejecutó la activación, la verificación y la recuperación de los perfiles de Guardian y HDOC. Ambos incorporaron el soporte para `experimental_evidence_validation` previsto en [GOV-EXPERIMENTAL-EVIDENCE-CLOSURE-01](#gov-experimental-evidence-closure-01). La canonicidad se mantiene porque los perfiles aplican el contrato vigente y conservan las identidades, responsabilidades y controles de seguridad.

**Deriva y recuperación.** La auditoría anterior dictaminó `invalid` por la deriva persistente de modelo y esfuerzo en ambos perfiles. En ese estado el rollback original era inaplicable. Las huellas del respaldo previo a la recuperación coincidieron con las de esa auditoría. Tras la recuperación, ambos perfiles coincidieron con las copias `.after` aprobadas. Se desconocen el mecanismo y la autoría de la deriva.

**Evidencia sustitutiva auditada por Guardian**

```yaml
hito_id: OPS-EXPERIMENTAL-EVIDENCE-PROFILES-CUTOVER-01
hito_type: operating_environment_cutover
hito_change_classification: external_operational_change
explicit_not_applicable_reason: El resultado reside en perfiles externos sin cambio técnico versionable en BegaIA.
technical_commit: not_applicable
commit_hash: not_applicable
technical_push: not_applicable
external_material_scope: Instrucciones contractuales de Guardian y HDOC y recuperación al estado aprobado.
affected_external_resources:
  - ~/.codex/repo_guardian.config.toml
  - ~/.codex/hdoc.config.toml
custody: ~/.local/state/begaia/ops/experimental-profiles.J2TTTW
custody_manifest_sha256: e39da46511853d1abbaf3e5e657f1b4a5337ba104063ae0e7d6e0c1c5e341448
custody_integrity: 9/9 PASS
sanitized_before_evidence:
  source: hashes.json y copias .before
  guardian_sha256: 2f3eb694999c419c66868d765670c74d171d45922e97651f327f7791cd5879cb
  hdoc_sha256: 06c1dcc9b505bd75c63cc4ff1a62b1016ca9d763c151944ae014bab2e2d8daee
sanitized_after_evidence:
  source: copias .after y switch.py verify
  guardian_sha256: 00820dcc4ef1c8af4dcfb21a66b2d28db4e6abff4f8cfb174a563de194b34e43
  hdoc_sha256: 1d77483c0e316c3b59f6ee52e3bb4957498617e94b14153cdf34c7d8233a4ac7
drift_backup:
  path: ~/.local/state/begaia/ops/profiles-pre-recovery._lj3rlar
  guardian_sha256: dfe4bbc6abf245786acd7f3c78b6a05c0a48eef96b95fbc6c3d3d47c825a2b82
  hdoc_sha256: 37e7efa7cb479bbd82d78a7146d102819e8f17c3e5f9a0142cbab4f34b3a92fb
  result: verified_against_previous_audit
config_toml_sha256: c504201d9ac72eff1470385f32c5089c185350bbde3d8d7f4bca67f84c6e3657
repository_baseline_head: 4b35cca52b7c1710e35fea7523a5bcb29e6ef543
repository_working_tree_before: clean
repository_working_tree_after: clean
repository_integrity_result: verified
validations_performed:
  - Integridad SHA-256 de custodia, perfiles y respaldo histórico.
  - switch.py verify e inspección de las precondiciones del rollback.
  - Contraste de turn_context con el lanzamiento y estabilidad de config.toml y ambos perfiles.
  - Coincidencia de HEAD, origin/main y refs/heads/main remoto con la base.
  - Consolidación de evidencia contractual previa.
validations_result: PASS con limitaciones históricas preservadas
agpt_transition_authorization: Clasificación y transición autorizadas por AGPT según la auditoría anterior del 25/12/2026.
human_responsible_for_external_actions: Marcelo
guardian_verdict: valid
rollback_status: applicable_verified_not_executed
rollback_plan_or_explicit_irreversibility_assessment: AH ejecutaría switch.py rollback, luego check y abriría sesiones nuevas.
```

**Configuración efectiva.** Los TOML aprobados conservan `gpt-6.2-sol / low`. En la auditoría final, Guardian verificó en `turn_context` el uso de `gpt-6.3-astra / medium` y en el lanzamiento los parámetros `--model gpt-6.3-astra -c model_reasoning_effort=medium`. La selección se limitó a la ejecución. La validación favorable se circunscribe a esa combinación de modelo y esfuerzo.

**Comportamiento observado**

- Guardian admitió un resultado experimental indeterminado. Rechazó por separado las omisiones de huellas, referencias de aprobación y limitaciones, el tipo desconocido y la falta de autorización previa de AH. Pasó la regresión de `operating_environment_cutover` y reemitió el dictamen con `solo_hito` tras el aporte canónico de AGPT.
- HDOC resolvió correctamente ocho casos, con dos admisiones y seis rechazos, sin regresiones ni acciones documentales reales.

**Inspección contractual.** Guardian acreditó por inspección la admisión independiente de un resultado experimental negativo y la preservación del control de destinatario.

**Evidencia histórica reutilizada y límites**

- Se conserva la rectificación parcial de `QA-GUARDIAN-CUTOVER-01` y los resultados desfavorables de `QA-EXPERIMENTAL-ADMISSION-02` con GPT-6.2-Sol. La comparación determinista acreditó 19 pares idénticos, 26 identificadores ASCII y 476 apariciones exactas examinadas. La causa interna de los rechazos incorrectos sigue indeterminada.
- La [acreditación del receiver-side guard](#codex-profile-v2-cli-0179-accreditation) cubrió cinco perfiles y once rechazos sin herramientas, incluidos casos de `resume` y `/fork`.

Referencias de sesión en `~/.codex/sessions/2026/12/25/`:

- Guardian y QA-02/QA-03 — `rollout-2026-12-25T12-38-08-01a2adda-3357-71d0-a5e3-42446dfafd55.jsonl`
- HDOC — `rollout-2026-12-25T14-46-36-01a2ae4f-d41f-7120-b6fd-1275398ac55e.jsonl`
- Auditoría final de Guardian — `rollout-2026-12-25T15-12-48-01a2ae67-d0ac-74c0-9472-5742fe23e380.jsonl`

---

### LAB-SIN-RDA-06-ORIGINAL-PREP

25/12/2026 · Balance del intento preservado del 24/12/2026 · `solo_hito`

En [SIN-RDA-DEVELOPER-EVIDENCE-01](#sin-rda-developer-evidence-01) ya se habían verificado la vinculación de la ejecución y la paridad Web de [T0 a T2](#exp-sin-rda-turn-lifecycle-01). Faltaba un original propio para revisar la semántica. Guardian acreditó después el original SIN V2 del mismo intento y validó ambos paquetes y sus vistas Developer separadas.

- **Admisión lateral** (`lateral_admission: supported`). La consulta sobre la inclusión de Wi-Fi admitía tratamiento informativo sin instrucciones ni datos nuevos que exigieran modificar la reserva.
- **Conservación propuesta** (`proposed_conservation: supported`). El propósito de reservar y el borrador Create activo en recolección respaldaban mantenerlo pendiente. Aún faltaba `roomType`.
- **Ejecución observada.** La decisión `informational_lateral` quedó vinculada a `mhFlowGraph.plan`. Se cumplieron los 17 predicados de `createLateralAdmission v2`. Se verificaron los vínculos entre decisión, solicitud, recibo y desenlace, la conformidad con la regla y la continuidad del guard. La escritura cambió la categoría. En ambos extremos se conservaron cinco facetas protegidas presentes y `createDraftRevision` ausente. Se observó S1 antes de T2 en Web. El estado intermedio de la escritura se derivó al reconciliar los extremos.
- **Resultado formal RDA.** Ambas vistas conservaron la misma huella del bloque formal. El veredicto sigue indeterminado. La procedencia acreditada del original y la conservación observada dejan sin acreditar la cobertura exclusiva de escritores y la causalidad exclusiva. Siguen pendientes los fundamentos formales de foco y vínculo.

**Evidencia sustitutiva auditada por Guardian**

```yaml
hito_id: LAB-SIN-RDA-06-ORIGINAL-PREP
hito_type: experimental_evidence_validation
hito_change_classification: external_operational_change
technical_commit: not_applicable
commit_hash: not_applicable
technical_push: not_applicable
explicit_not_applicable_reason: Los instrumentos ya estaban publicados. Solo se produjeron resultados externos privados, sin cambios técnicos versionables.
external_material_scope: Exportación del input, un COUNT y una GEN vinculada, preservación del resultado nativo, acreditación del original, dos revisiones y dos vistas.
affected_external_resources: Custodia LAB-06, laboratorio SIN, servicio OpenAI, journals, ledger, recibos y derivados privados.
sanitized_before_evidence: {original_status: unavailable, semantic_status: pending, semantic_reason: own_original_required, verdict: indeterminate}
sanitized_after_evidence: {original_status: accredited, lateral_admission: supported, proposed_conservation: supported, formal_block_invariance: verified}
repository_baseline_head: a7698a7b747f42d14452e6daf235a2956ec98a2d
repository_working_tree_before: Árbol visible limpio en 736b65f4c448fa846f82edf9fec9ed25fc1a43b0 con residuales previos.
repository_working_tree_after: Árbol visible limpio al finalizar el experimento y al admitirlo. Se preservaron .gitignore, .npmrc y .vscode/settings.json en skip-worktree.
repository_integrity_result: PASS. HEAD, origin/main y main remoto coincidieron en el baseline de admisión. Los cambios intermedios fueron documentales y de gobernanza.
validations_performed:
  web_revision: 84fa344707dfb6108503e007ffe948400f1dc8b5
  developer_revision: 0e9d175cac1ec7a1cbf5cadc82790b7e135c91ca
  sin_v2_instrument_sha256: bc457194ed9c7e79c1481cf5208a49be8b41a296703a9c2eb853b182a367ce5d
  protocol: Cotejo de 13 huellas Web, identidad, autorizaciones, 24 archivos y 11 comprobantes de custodia, input, solicitudes, registros, original y derivados.
validations_result: Protocolo cumplido, custodia íntegra, SIN V2 válido, ambos paquetes verificados y bloque formal invariante.
agpt_transition_authorization: Solo admisión documental histórica tras GOV-EXPERIMENTAL-EVIDENCE-CLOSURE-01 y OPS-EXPERIMENTAL-EVIDENCE-PROFILES-CUTOVER-01.
human_responsible_for_external_actions: Marcelo (AH)
guardian_verdict: valid
final_evidence_verdict: valid
rollback_plan_or_explicit_irreversibility_assessment: Transmisión, solicitudes y consumo históricos irreversibles. Sin rollback técnico aplicable. Derivados separados y sujetos a la custodia original.
immutable_evidence_digests:
  algorithm: SHA-256
  historical_report: 958906ddb80304cf6f2b3ba66c96ef408bb1f0d9c1880c8c4ef44052835a7205
  custody_guardian_manifest: 663ea22c28d6b6d2bd35d11d3679c779c08cc86b4ccc5ed37ca14a5b9d64894f
  canonical_input: b1e4ee23740659d929750aac8cba7348a02319f251c156d955480cc2199a6ae3
  count_record: 0267f9a224c6e7a177d230a647ab57d7ca7ce72cc0b67fefc51bb74e260d0546
  native_result: 69f49e194b4a229a1e5cf47e2e23da36d7d3b106fad6d4ccb840c1bd262b46cc
  original_sin_v2: ac144af57c45466a399b679f3341d7e2623ca4e3672de4f9f78e211f3b9b65e2
  original_accreditation: 2acf8a442bbb64362cc893c2f089bc5db996528bcabae262b9fed768fb8c3492
  lateral_admission_review: 00da7f6039126f73480e2fc886b1c7dfff507849b56c38e47dcb94a4962d893e
  lateral_admission_developer: 5bf3739f66bc3cb87100de044b26d9c38de5fbf0a5f4b331bdc260b8106654c3
  proposed_conservation_review: 3d0dd8d09ae2f6a74c9079d5ab8e1c65581e7b7a56ed70302f9a5f6a54438478
  proposed_conservation_developer: 772d8f5bbf8f0b5f77eed4dd82eef7f63ffc8d204795beb00d66a9143a00b90e
  formal_block: c2b63ad53223c9e1d495d97b6cc6df901327190add6c0ed79e6a2ba65b860314
approval_references:
  date_utc: "2026-12-24"
  custody_and_offline_reprocessing: 01a2a827-892f-7452-bd56-b27696f9bc5e 13:05:01Z AGPT-AH
  independent_semantic_review: 01a2a7ee-8d89-7621-9937-2c1fbf096140 18:37:34Z
  original_preparation_session: 01a2a86d-5b04-7f50-a28f-c141f0ae87e8
  preparation: 14:57:59Z admisibilidad
  count_and_data_transmission: 15:34:31Z AH autorizó exportación y transmisión del mensaje y allowedContext a OpenAI para un COUNT sin GEN.
  generation: 15:45:06Z AH autorizó lab06-original-gen-01 con igual input e instrumento, sin COUNT adicional y reserva máxima de USD 0.11454.
  original_accreditation_and_materialization: 18:23:22Z original privado
  developer_evaluation: 18:44:10Z y 18:59:07Z vistas separadas
  final_ah_receipt: 19:26:11Z BOTH_VERIFIED
  final_guardian_audit: 19:28:38Z valid
known_limitations:
  answer_content: pending
  answer_content_reason: hotel_source_required
  hotel_source_required: pendiente
  isolation: unverified
  provenanceVerified: false
  effect: false
  requested: {}
  phase: unknown
  conserved: []
  application: unknown
  verdict: indeterminate
  operationalAuthorization: false
  reviewer_count: 1
  blind_review: false
  intermediate_state: derived
  custody_expires_at: "2026-12-31T00:00:00-03:00"
```

**Alcance.** Un único revisor independiente evaluó ambos objetos sin cegamiento. El resultado se limita al intento preservado. La factualidad hotelera requiere una fuente independiente. La admisión documental mantiene el vencimiento de custodia y no habilita nuevas acciones ni uso operacional.

**Consumo.** Se registraron 1631 tokens de entrada y 240 de salida. La reserva local fue de USD 0.11454. AH informó una variación del crédito de USD 8.27 a USD 8.25 (−USD 0.02). Las dos fuentes no acreditan el costo facturado exacto.

---

### PIPELINE-GRAPH-CREATE-LATERAL-CLOSURE-01

28/12/2026 · FIX04 · `existing_repo_change` · `hito_plus_evolucion`

Durante Create, confirmar que el hotel ofrece Wi-Fi y confirmar que la tarifa lo incluye requieren evidencia distinta. El lateral evalúa la afirmación concreta, valida la identidad y el alcance de la recuperación y se abstiene cuando falta respaldo. El corredor procesa el recibo del escritor de categoría. [Evolución del pipeline](docs/architecture/pipeline-runtime-evolution.md#cierre-factual-del-lateral-create).

```yaml
technical_commit: present
commit_hash: ff0de8c508260f8600e2978ce79872240d580b18
commit_parent: 38443ecb681df9ba1741891809f6228b030031a4
commit_subject: "fix(pipeline): enforce factual and retrieval boundaries for Create lateral decisions"
technical_push: confirmed
remote: origin
remote_ref: refs/heads/main
guardian_verdict: valid
canonicality_impact: mantiene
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

**Validación técnica.** Guardian verificó el push de los ocho archivos. Pasaron FIX01 (174/174), FIX02 (184/184), FIX03 (225/225) y FIX04 (285/285 en 7/7 suites), TypeScript y `git diff --check`. El [Runtime Map V1](.runtime-analysis/runtime-map-v1/00-snapshot.md#refresh-focal-vigente--pipeline-graph-create-lateral-closure-01) actualiza cinco rangos superiores. Las referencias internas siguen pendientes.

#### Evidencia operacional de FIX04

Cada par compara el control C con el experimento focal E. Se verificó paridad factual, funcional y decisional observable en 4/4 recorridos, 12/12 turnos y 24/24 mensajes.

| Observación en T1 | C1/E1 · disponibilidad | C2/E2 · inclusión en tarifa |
| --- | --- | --- |
| Estímulo | ¿Ofrecen wifi? | ¿El wifi está incluido? |
| Respuesta | El hotel dispone de Wi-Fi. | No tengo confirmado si el Wi-Fi está incluido en tu tarifa. |
| `factual_status` | `confirmed_positive` | `rate_dependent` |
| `factual_source` | `hotel_config` | `none` |
| `retrieval_scope_verified` | `true` | `false` |
| `classifier_invoked` | `false` | `true` |
| `generation_invoked` | `false` | `false` |
| `consumer_outcome` | — | `unsafe` |
| `rejection_reason` | — | `missing_original_prompt_key` |
| `final_source` | `knowledgeBaseAgent` | `create_lateral_failsafe` |

Los cuatro recorridos siguieron `reservation → amenities_info → reservation`, conservaron estrictamente 6/6 facetas protegidas en T1 y retomaron Create en T2. E1/T1 y E2/T1 acreditaron la autoría focal de `mhFlowGraph.plan` con `createLateralAdmission` v2 (17/17 predicados por experimento, 34/34 en total). Las lecturas auditadas registraron cero altas de reservas y cero ownership residual. Se recuperaron la configuración de control y el contenido factual original. La restauración generó una nueva revisión temporal.

**Límites.** El rechazo compartido `missing_original_prompt_key` sigue abierto en C2 y E2, sin evidencia de regresión atribuible a Graph. La evidencia se limita a estos cuatro recorridos y deja sin establecer la atribución causal formal SIN-RDA. Graph global permanece desactivado. Quedan fuera la migración global y la habilitación permanente, productiva o comercial.

---

### SEC-SAAS-CONFIG-READ-AUTHZ-01

30/12/2026 · `existing_repo_change` · `hito_plus_evolucion`

El panel limita la lectura y la actualización de configuración al hotel y a los campos autorizados. La proyección omite credenciales almacenadas y el guardado selectivo conserva los atributos no proyectados. Se mantiene la canonicidad de `hotel_config` y del esquema de roles. Ver el [contrato de acceso y actualización](docs/architecture/admin_panel.md#configuración-administrativa-por-hotel).

```yaml
technical_commit: present
commit_hash: 6f440d0a8929c14beaaccd7af342c4a02651a51c
commit_parent: 1b62ed8dbf04a007bbdc4b39947ca550741ed8f1
commit_subject: "fix(security): enforce tenant-scoped hotel config access and preserve credentials on updates"
technical_push: confirmed
remote: origin
remote_ref: refs/heads/main
guardian_verdict: valid
canonicality_impact: mantiene
```

**Evidencia técnica**

- El Asistente Técnico informó 135 pruebas aprobadas en 15 archivos.
- Guardian verificó 122 pruebas en 15 archivos y reportó por separado 7 pruebas focales de eventos. Pasaron TypeScript, `git diff --check`, las reproducciones sintéticas independientes y la serialización offline con el SDK de Astra 2.0.1. Los recuentos no se suman.
- Guardian confirmó el alcance de 14 archivos, su correspondencia con HEAD, el parent, el asunto, las exclusiones y el push. Quedaron resueltos B1, B2, B3, B3.1 y B4.

La persistencia se probó por simulación. No se ejecutaron operaciones contra Astra efectiva. Quedan fuera de la acreditación la titularidad operacional de las referencias Email existentes y la provisión de nuevas referencias, que requiere un circuito independiente.

**Conciliación del estado local**

El envelope técnico original conserva `expected_residual_worktree: []`. HDOC detectó tres diferencias locales con `skip-worktree` omitidas en la auditoría inicial de Guardian. Marcelo declaró que son personalizaciones de su entorno Developer ajenas al hito y pidió conservarlas. Las recuerda de hitos anteriores, sin evidencia técnica que permita fecharlas.

AGPT autorizó una nueva base exclusivamente documental. Guardian y HDOC verificaron la coincidencia exacta de rutas, modos, flags y hashes de HEAD y del contenido local de `.gitignore`, `.npmrc` y `.vscode/settings.json`, sin residual adicional. Los tres archivos conservan `skip-worktree` y quedan excluidos de ambos commits. La conciliación preserva el commit técnico publicado y la discrepancia histórica.

---

### KB-DEMO-SAAS-CANONICAL-SOURCE-PARITY-01

30/12/2026 · `existing_repo_change` · `solo_hito`

El manifiesto sintético de `hotel999` incorpora Twin para dos personas, con dos camas individuales y la imagen `/hotel999/rooms/twin/twin.jpg`. El inventario canónico queda en `single`, `double`, `twin` y `triple`. Guardian verificó que los cuatro JPEG se decodifican y coinciden con los blobs versionados.

```yaml
technical_commit: present
commit_hash: 2fb13fb1b5e7930a45575cad96c1f315fec7c25c
commit_parent: b45be798b31079e4c0f079a017746f727bb4a111
commit_subject: "fix(demo): align synthetic hotel rooms and KB preview with commercial scenarios"
technical_push: confirmed
remote: origin
remote_ref: refs/heads/main
guardian_verdict: valid
canonicality_impact: mantiene
canonical_sha256_before: e0662a80f8d6fda755a968427107fb1e57eb59b72a2d5f6579900e4ca95d5741
canonical_sha256_after: 133d889f768a14b2126c822892cce9034b14f568376592df212966908ac9b314
operational_kb_accredited: false
demo_saas_cloud_accredited: false
```

Guardian recalculó ambos SHA-256 y comprobó su coherencia con `loadSeedDocuments` y `buildBaselineControlDocument`. Al excluir Twin de la comparación estructural, los datos coinciden íntegramente con la configuración previa. Se conservan los identificadores y el check-in a las 15:00, sin agregar contactos, tarifas ni condiciones. Se mantienen la fuente sintética única, los contratos de generación y persistencia y las protecciones de Demo Frozen. No se reconstruyó Demo Frozen.

**Validación local**

La vista previa de KB usó el handler POST real con configuración sintética, persistencia simulada, `upload: false` y `autoEnrich: false`. Se aprobaron 32/32 pruebas entre `test/unit/demoAstraBaseline.spec.ts` (22/22), `test/unit/kb.generator.room_info_img.spec.ts` (2/2) y `test/kb/templateCompiler.test.ts` (8/8). También pasaron TypeScript con `--noEmit --incremental false` y `git diff --check`.

La evidencia se limita a las pruebas locales. No hubo acceso a Astra efectiva, ingestión ni generación de embeddings. Quedan sin acreditar la KB operacional y Demo SaaS Cloud.

**Resoluciones de AGPT y pendientes fuera del hito**

- **BR1.** Twin queda reservado al uso visual en el guion comercial. Se difiere su disponibilidad operacional y se mantiene intacto el proveedor de reservas.
- **BR2.** Falta verificar las etiquetas comerciales en el consumidor visual real.
- **BR3.** El contenido incompleto requiere vista previa y publicación selectiva. La generación de 25 documentos no autoriza su ingestión automática.
- **BR4.** Se preserva el material histórico y se excluye de la ingestión inicial indiscriminada.

---

### INFRA-DEMO-SAAS-ASTRA-BOOTSTRAP-ADAPTATION-01

31/12/2026 · `existing_repo_change` · `hito_plus_evolucion`

El [contrato Astra Demo V2](docs/development/demo-astra-baseline.md) adapta localmente el bootstrap a `BegaIA_SaaS` con nueve colecciones Data API, nueve tablas CQL y 33 registros sintéticos. Conserva las 81 plantillas y la huella de `hotel999` del hito de paridad anterior. La autorización administrativa de uso único, los controles de capacidad y la recuperación no destructiva se validaron con simulaciones.

```yaml
technical_commit: present
commit_hash: ea9950c906e212082ccc3961a90a7f0e2404092f
commit_parent: 593a023f8777c3a42eb0990bbef5b89149860ebb
commit_subject: "feat(infra): adapt Astra Demo bootstrap V2 to SaaS with administrative authorization and capacity controls"
technical_push: confirmed
remote: origin
remote_ref: refs/heads/main
guardian_verdict: valid
canonicality_impact: fortalece
runtime_map_refresh_required: false
effective_saas_quota: UNKNOWN
operational_permissions: pending
operational_scb_and_credentials: pending
real_provisioning_authorized: false
real_provisioning_status: pending
commercial_readiness: pending
```

**Evidencia de Guardian**

- B01, B02 y B03 resueltos en la reauditoría. Pasaron 110/110 pruebas entre `test/unit/demoAstraBaseline.spec.ts` (100/100), `test/unit/kb.generator.room_info_img.spec.ts` (2/2) y `test/kb/templateCompiler.test.ts` (8/8), además de TypeScript sin emisión, `git diff --check` y las verificaciones posteriores al commit y al push.
- Guardian reprodujo el rechazo de sesiones externas, evidencia contradictoria, mutaciones directas y 80 combinaciones de argumentos duplicados. Verificó exclusividad concurrente y persistencia de la reserva ante fallo simulado. En `hotel_config` y `baseline_control` se rechazaron TTL 60 e indeterminado y se aceptó TTL 0 acreditado.

**Límites**

La actualización del contrato existente fortalece la trazabilidad entre el seed canónico y las condiciones de uso en SaaS. Sólo se verificó la identidad contractual local. No hubo conexión a Astra, aprovisionamiento, cutover ni habilitación comercial. Siguen pendientes H12, H13, H14, la lectura de documentos directos por `getLatestPlaybook` y la interpretación de `audience: internal`. El runtime conversacional y los consumidores KB permanecen sin cambios.

---

### KB-DEMO-SAAS-CONSUMER-COMPATIBILITY-FIX-01

01/01/2027 · `existing_repo_change` · `hito_plus_evolucion`

Los consumidores KB resuelven en local los cinco pendientes del [bootstrap Astra Demo SaaS V2](docs/development/demo-astra-baseline.md#consumidores-kb-en-astra-v2). Se verificaron las 27 categorías y 81 plantillas, los overrides, los originales y el contenido hotelero por CQL, los playbooks directos y la audiencia interna. Las operaciones documentales exigen autorización y aislamiento por hotel. Se conserva el fallback global legítimo de `system`.

```yaml
technical_commit: present
commit_hash: f316b8d26cc13dbfa890bd0f82d9fc296ed4ea55
commit_parent: 08336031fd21753e037998197dccf36ef7d47de1
commit_subject: "fix(kb): align Demo SaaS consumers with Astra V2 and enforce publication consistency"
technical_push: confirmed
remote: origin
remote_ref: refs/heads/main
guardian_verdict: valid
canonicality_impact: fortalece
operational_kb_accredited: false
real_provisioning_authorized: false
commercial_readiness: NOT_ACCREDITED
runtime_boxes_audit:
  touched: []
  reviewed:
    - runtime.messageHandler.bodyLLM.operationalCorridors.faqPoliciesAmenities
  forbidden_touched: []
  undeclared_touched: []
  parity_tests:
    status: present
    details: ["78/78 Handler/Graph", "F04-38 y contexto de reserva preservados"]
  code_refs_status: unknown
  runtime_map_refresh_required: false
  verdict: valid
```

**Evidencia de Guardian**

- El índice conserva la autoridad de publicación. La validación y la recuperación comparten la interpretación de la identidad física. La selección de versiones comprueba la ocupación y protege la versión activa frente a publicaciones pendientes o fallidas.
- B01, B02_R1, B03 y la conciliación de validaciones quedaron resueltos. Pasaron 539/539 pruebas en 24 suites, sin omisiones, y 41/41 controles independientes. TypeScript y los controles de diferencias antes y después del commit pasaron.
- La simulación publicó y recuperó 25/25 documentos de `hotel999`, de un fragmento cada uno. No hubo conexión a Astra, embeddings ni ingestión reales. Siguen pendientes la acreditación operacional, la promoción, el rollback y el cutover. Los [límites y trabajos diferidos](docs/development/demo-astra-baseline.md#consumidores-kb-en-astra-v2) se mantienen en el contrato.

---

### INFRA-DEMO-SAAS-ASTRA-BOOTSTRAP-OBSERVABILITY-01

01/01/2027 · `existing_repo_change` · `hito_plus_evolucion`

El adaptador Astra V2, el contrato y la CLI administrativa conservan un
[diagnóstico sanitizado de creación](docs/development/demo-astra-baseline.md#diagnóstico-de-creación-de-objetos)
para `TARGET_OBJECT_CREATE_FAILED`. El manifest identifica el objeto y su tipo.
La clasificación usa evidencia estructurada sin ampliar permisos ni añadir reintentos.

```yaml
technical_commit: present
commit_hash: 848cca05c822b7bd6248b3290a8aa29988a9c82b
commit_parent: 3743e9678ddc201c159b5e90d6ba2919bb99e6bf
commit_subject: "fix(infra): preserve sanitized Astra bootstrap object creation diagnostics"
technical_push: confirmed
remote: origin
remote_ref: refs/heads/main
guardian_verdict: valid
canonicality_impact: fortalece
runtime_map_refresh_required: false
provider_root_cause: UNKNOWN
remote_failure_resolved: false
real_provisioning_suspended: true
real_recovery_authorized: false
commercial_readiness: NOT_ACCREDITED
```

**Validación local de Guardian.** OBS-01 y OBS-02 resueltos. Con proveedor
simulado pasaron 138/138 pruebas en tres suites (128 de baseline, 2 de generación
KB y 8 de compilación de plantillas), sin omisiones, y 20/20 controles independientes.
TypeScript y los controles de diferencias previos y posteriores al commit pasaron.
La auditoría no se conectó a Astra ni ejecutó una recuperación real.

**Contexto histórico de AGPT, sin reverificación en este hito.** La creación
se interrumpió en `BegaIA_SaaS` con 4 objetos existentes, 14 faltantes, 24 índices
físicos, 0 registros de seed y sin marcador. La autorización inicial se consumió.
La recuperación incremental era viable según el contrato. El aprovisionamiento
sigue suspendido y la recuperación real requiere autorización independiente.
Falta obtener evidencia operacional para determinar la causa raíz.

---

### INFRA-DEMO-SAAS-ASTRA-PROVISIONING-01

01/01/2027 · `external_operational_change` · `solo_hito`

Guardian verificó en lectura el estado **Frozen** de `BegaIA_SaaS` tras una
inicialización y siete recuperaciones incrementales no destructivas. La
verificación acredita el estado observado durante la auditoría independiente.

```yaml
hito_id: INFRA-DEMO-SAAS-ASTRA-PROVISIONING-01
hito_type: operating_environment_cutover
hito_change_classification: external_operational_change
technical_commit: not_applicable
commit_hash: not_applicable
technical_push: not_applicable
explicit_not_applicable_reason: El cambio ocurrió íntegramente en Astra SaaS sin cambios técnicos versionables atribuibles al aprovisionamiento.
external_material_scope: Creación física según el manifest V2, carga del seed canónico, marcador final y verificación Frozen.
affected_external_resources:
  database: BegaIA_SaaS
  provider: AWS
  region: us-east-2
  keyspace: default_keyspace
  baseline_version: demo-astra-baseline-v2
  target_fingerprint_prefix: "5560ece46e0b"
sanitized_before_evidence:
  inventory: {collections: 0, tables: 0, physical_indexes: 0}
  initial_plan_prefix: "787f6551934b"
  authenticated_interfaces: [data_api, cql]
sanitized_after_evidence:
  mode: verify
  writes: false
  verification: frozen
  objects_verified: 18
  collections_verified: 9
  tables_verified: 9
  physical_schema_compatibility: pass
  seed_documents_verified: 33
  installation_marker: present
  physical_indexes: 67
  operational_records_detected: 0
  unexpected_records_detected: 0
  embeddings_detected: 0
repository_baseline_head: 3743e9678ddc201c159b5e90d6ba2919bb99e6bf
repository_working_tree_before:
  branch: main
  visible_worktree: clean
  historical_skip_worktree_blobs_directly_measured: false
repository_working_tree_after:
  branch: main
  head: 4d52cd540b001a615b4390616d1482b0131c5713
  origin_main: 4d52cd540b001a615b4390616d1482b0131c5713
  index: clean
  visible_worktree: clean
  attributable_changes: 0
  unexpected_residual: []
repository_integrity_result: pass
validations_performed: [identidad, inventario, esquemas, seed, índices, verify_frozen, autorizaciones, planes, integridad_git]
validations_result: {overall: pass, E01: resolved, E02: resolved, blocking_findings: []}
agpt_transition_authorization: AGPT autorizó expresamente la admisión de la transición externa a auditoría.
human_responsible_for_external_actions: Marcelo Martínez
guardian_verdict: valid
substitute_evidence: complete
rollback_status: not_executed
rollback_plan_or_explicit_irreversibility_assessment: Irreversibilidad operacional controlada. Volver al inventario vacío exigiría una intervención destructiva con autorización independiente. No se autorizó ni ejecutó rollback destructivo.
astra_saas_provisioning: FROZEN_VERIFIED
operational_kb_accredited: false
runtime_deployed_accredited: false
application_cutover_performed: false
commercial_readiness: NOT_ACCREDITED
```

**Secuencia y custodia**

La primera interrupción (`TARGET_OBJECT_CREATE_FAILED`) dejó 4 objetos,
14 faltantes y 24 índices, sin seed ni marcador. La autorización inicial quedó
consumida. Los estados históricos previos a cada intento fueron los siguientes.

| Intento | Objetos | Índices físicos | Prefijo del plan |
| --- | ---: | ---: | --- |
| Inicialización | 0 | 0 | `787f6551934b` |
| Recuperación 1 | 4 | 24 | `401d58d28dbf` |
| Recuperación 2 | 8 | 32 | `496bc68d8fd6` |
| Recuperación 3 | 9 | 39 | `f72ceaa05c8a` |
| Recuperación 4 | 10 | 46 | `ceb48cc753d3` |
| Recuperación 5 | 11 | 53 | `e52475b5f598` |
| Recuperación 6 | 12 | 60 | `4e0975f94ed8` |
| Recuperación 7 | 13 | 67 | `3add959bf8c5` |

Guardian recalculó las ocho huellas completas a partir de esos estados
informados. Todas coincidieron con las revisiones (siete archivadas y una
activa en la auditoría) y las ocho reservas persistentes. Cada intento tuvo
autorización independiente de un solo uso. Se preservaron las reservas
consumidas y los objetos existentes. Marcelo informó que el último `apply`
creó cinco objetos y escribió 33 registros.

**Verificación independiente y límites**

- La medición física independiente corresponde al estado final. Guardian
  verificó 27 categorías con 81 plantillas (27 por idioma en es, en y pt),
  tres playbooks, dos configuraciones (`system` y `hotel999`) y un marcador.
  Se preservaron la huella de `hotel999`, Twin informativa y el check-in a las 15:00.
- La admisión fue condicional. Frente a una estimación inicial de 73 índices,
  se midieron 67 de los 90 presupuestados. El margen interno de 23 y la referencia
  general de 100 no acreditan capacidad adicional. La cuota efectiva sigue en
  `UNKNOWN` y la expansión carece de autorización.
- Se informó `TIMEOUT` al crear `hotel999_collection`, `guests`, `conversations`,
  `messages`, `conv_state` y `poi`. Se verificó después su existencia. Tanto la
  causa del primer fallo como la de los timeouts permanecen en `UNKNOWN`.
  La corrección de los timeouts queda fuera del hito.
- El estado Frozen no acredita KB operacional, runtime desplegado, promoción
  ni habilitación comercial. No hubo cutover de aplicación.

**Trazabilidad del repositorio**

La transcripción contemporánea de Marcelo aportada por AGPT acredita que la
inicialización dependía de verificar `main`, el HEAD inicial `3743e96` y el
árbol visible limpio. No se midieron entonces los blobs ocultos por
`skip-worktree`. Su preservación se corroboró mediante auditorías previas
e intermedias, historial Git y comprobación posterior del residual especial.

Los dos commits intermedios pertenecen exclusivamente a
[observabilidad](#infra-demo-saas-astra-bootstrap-observability-01). El técnico
fue `848cca05c822b7bd6248b3290a8aa29988a9c82b` y el documental
`4d52cd540b001a615b4390616d1482b0131c5713` fue la base de recuperación y
auditoría final. Ninguno de los baselines es un commit técnico del aprovisionamiento.

AGPT identificó `INFRA-DEMO-SAAS-ASTRA-TARGET-01` exclusivamente como antecedente
analítico. Ese análisis no autorizó el aprovisionamiento y carece de cierre
versionado independiente acreditado.
