# Pipeline Runtime Evolution

## Context

El pipeline conversacional de Begasist fue concebido originalmente como un
sistema `graph-centric`, donde el grafo de agentes sería el orquestador
principal del flujo conversacional.

En ese modelo:

```text
Channels -> messageHandler -> Graph -> Domain Nodes
```

`messageHandler` actuaba principalmente como un adaptador entre el mundo de
transporte (canales) y el mundo de agentes.

## Arquitectura emergente

Durante la evolución del sistema, la lógica operativa se concentró
progresivamente en `messageHandler`.

Esto ocurrió porque el punto de entrada del sistema es naturalmente el lugar
donde se resuelven necesidades operativas como:

- heurísticas textuales
- fast-paths de negocio
- fallback de conocimiento
- composición de respuesta
- persistencia
- supervisión
- estado conversacional

Como resultado, el runtime efectivo del sistema evolucionó hacia un modelo
distinto:

```text
Channels -> handleChannelMessage -> messageHandler -> graph -> nodes
```

En este modelo:

- `messageHandler` actúa como runtime conversacional central
- el grafo funciona como motor de interpretación y routing de intención
- los nodos ejecutan lógica de dominio específica

## Patrón arquitectónico emergente

La arquitectura actual puede describirse como:

**Conversational Runtime with Embedded Intent Engine**

o en castellano:

**Runtime conversacional con motor de intenciones embebido**

Este patrón se compone de tres capas principales:

- Runtime Orchestrator
- Intent Engine
- Domain Executors

En Begasist:

- Runtime Orchestrator -> `messageHandler`
- Intent Engine -> `graph.ts`, `classifier`, `policy`
- Domain Executors -> nodos de dominio (`reservation`, `retrieval`, etc.)

## Comparación de modelos

| Aspecto | Diseño original | Arquitectura actual | Dirección futura posible |
|--------|----------------|--------------------|-------------------------|
| Centro de gravedad | Graph | messageHandler | Flow runtime |
| Orquestación | Graph | messageHandler | mhFlowGraph |
| Routing de intención | Graph | Graph + policy | Flow nodes |
| Persistencia | downstream | coordinada por runtime | fase de finalización |
| Composición de respuesta | dentro del flujo | runtime central | nodo final |

## Relación con ADR-PIPELINE-RUNTIME-TARGET

Este análisis contextualiza la decisión registrada en:

`ADR-PIPELINE-RUNTIME-TARGET`

La ADR concluye que:

- el runtime principal debe seguir evolucionando sobre `messageHandler`
- `mhFlowGraph` queda como candidato futuro condicionado
- la migración no debe realizarse todavía

Esta decisión reconoce explícitamente el centro de gravedad actual del sistema.

## Autoría decisional experimental del lateral informativo durante Create

`mhFlowGraph.plan` ejecuta la regla compartida `createLateralAdmission` v2 y retorna el plan antes de las fases con efectos. `messageHandler` decide cómo ejecutar el plan y conserva la autoridad sobre KB, failsafe, persistencia y emisión. Los recorridos delegados conservan su política canónica.

FIX02 registra una sola solicitud del patch de categoría si el escritor falla en el lateral admitido con KB aceptada. Conserva la llamada histórica a `agentGraph` y permite el patch distinto de referencia. Un rechazo del escritor deja el resultado `unconfirmed`, incluso si se observa que el patch llegó a aplicarse.

El alcance acreditado en FIX02 fue offline y experimental. La alternativa A acredita conservación offline con el veredicto RDA fuera del criterio de aceptación. La migración operacional requiere autorización. [Registro del hito](../../hito_mcp.md#pipeline-graph-create-lateral-01).

### Cierre factual del lateral Create

En [FIX04](../../hito_mcp.md#pipeline-graph-create-lateral-closure-01) (`ff0de8c508260f8600e2978ce79872240d580b18`), las dos cajas impactadas son `turnDecision` y `faqPoliciesAmenities`. La admisión de una consulta lateral mantiene pendiente Create. Para responder, el corredor evalúa la afirmación concreta y verifica identidad y alcance de recuperación. La configuración hotelera puede confirmar disponibilidad de Wi-Fi. Si la inclusión depende de la tarifa y falta evidencia, el lateral se abstiene mediante `create_lateral_failsafe`.

`messageHandler` conserva la autoridad sobre los efectos. Se mantienen la semántica de `reservation.create` y la política global de `graphClassifierPolicy`. En `persistenceReply`, el escritor `persistCreateLateralCategoryIfNeeded` permanece idéntico byte a byte al baseline. El corredor informativo lateral trata el recibo de esa escritura.

En los dos experimentos, el plan decidió la admisión en T1. Ambos reprodujeron los resultados de sus controles y retomaron Create en T2. El rechazo compartido `missing_original_prompt_key` sigue abierto. La paridad observada en los cuatro recorridos deja pendiente la atribución causal formal SIN-RDA. Graph global sigue desactivado.

## Conclusión

Begasist evolucionó desde un diseño `graph-centric` hacia un modelo
`runtime-centric`, donde `messageHandler` gobierna el pipeline conversacional.

El grafo continúa siendo una pieza clave del sistema, pero hoy funciona
principalmente como motor de interpretación de intención, no como runtime
completo.

Esta evolución no representa un error de diseño, sino una adaptación pragmática
a las necesidades operativas del sistema.

Mantener esta observación documentada permite:

- entender mejor la arquitectura actual
- guiar refactors futuros
- preparar eventualmente una migración hacia un runtime declarativo basado en
  flujos
