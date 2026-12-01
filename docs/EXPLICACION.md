# Cómo funciona la app

Guía corta para entender el sistema y defenderlo con el código delante.

## Mapa

```
Navegador (app.js)
    │  HTTP JSON  /api/*
    ▼
API Gateway  web/servidor.ts  :3001
    │  wrapper (gRPC)
    ├──────────────────────► Calculadora :50051
    │                              │ wrapper (HistorialClient)
    └──────────────────────► Historial :50052 ──SQL──► PostgreSQL
```

| Pieza | Puerto | Carpeta |
|---|---|---|
| API Gateway + frontend | 3001 | `web/` |
| Microservicio Calculadora | 50051 | `servicios/calculadora/` |
| Microservicio Historial | 50052 | `servicios/historial/` |
| Cliente gRPC reutilizable | — | `wrapper/` |
| Contratos protobuf | — | `proto/` |

---

## Piezas clave

### 1. Wrapper — cliente que habla con los microservicios

`CalculadoraClient` abre el canal gRPC y carga el `.proto`:

```15:20:wrapper/calculadoraClient.ts
  constructor(opciones: OpcionesCliente = {}) {
    const host = opciones.host ?? process.env.CALC_HOST ?? 'localhost';
    const port = opciones.port ?? Number(process.env.CALC_PORT ?? 50051);
    this.deadlineMs = opciones.deadlineMs ?? 5000;
    const Servicio = obtenerServicio(cargarPaquete('calculadora.proto'), 'calculadora', 'Calculadora');
    this.cliente = new Servicio(`${host}:${port}`, grpc.credentials.createInsecure());
  }
```

`HistorialClient` hace lo mismo contra el puerto 50052 (`wrapper/historialClient.ts`).

### 2. API Gateway — único borde HTTP

Importa el wrapper y en `/api/calcular` delega al cliente gRPC:

```13:13:web/servidor.ts
import { CalculadoraClient, HistorialClient, CalculadoraError, ID_MAXIMO, OPERACIONES_VALIDAS } from '../wrapper/index.js';
```

```65:77:web/servidor.ts
  app.post('/api/calcular', async (req, res) => {
    const cuerpo = (req.body ?? {}) as { operacion?: unknown; a?: unknown; b?: unknown };
    const { operacion, a, b } = cuerpo;
    if (typeof operacion !== 'string' || !operaciones.includes(operacion as Operacion)) {
      throw new ErrorValidacion(`Operación inválida. Usa: ${operaciones.join(', ')}`);
    }
    if (!esNumeroFinito(a)) throw new ErrorValidacion('A debe ser un número finito');
    if (operacion === 'raizCuadrada') {
      res.json(await calculadora.calcular('raizCuadrada', a));
      return;
    }
    if (!esNumeroFinito(b)) throw new ErrorValidacion('B es obligatorio y debe ser un número finito');
    res.json(await calculadora.calcular(operacion as Operacion, a, b));
  });
```

### 3. Frontend — solo HTTP

```101:105:web/public/app.js
    const r = await api('/api/calcular', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
```

`api()` usa `fetch` (líneas 58–61 del mismo archivo). No hay gRPC en el navegador.

### 4. Calculadora → Historial

El handler calcula con el BO y persiste con el wrapper. Si Historial falla, responde `UNAVAILABLE` y no entrega resultado:

```39:56:servicios/calculadora/servidor.ts
      const calculo = new Calculo(operacion, a, b);
      texto = calculo.textoOperandos();
      calculo.resolver();
      const registro = await historial.guardar(calculo.aNuevoRegistro());
      console.log(
        `[calculadora] ${nombreLog(operacion)}(${texto}) = ${calculo.resultado} → historial id ${registro.id}`,
      );
      callback(null, calculo.aResultado(registro.id, registro.fecha));
    } catch (err) {
      if (err instanceof ErrorOperacion) {
        console.log(`[calculadora] ${nombreLog(operacion)}(${texto}) rechazada: ${err.message}`);
        callback({ code: grpc.status.INVALID_ARGUMENT, details: err.message });
      } else if (
        err instanceof CalculadoraError &&
        (err.codigo === 'UNAVAILABLE' || err.codigo === 'DEADLINE_EXCEEDED')
      ) {
        console.error(`[calculadora] ${nombreLog(operacion)}(${texto}): historial no disponible (${err.codigo})`);
        callback({ code: grpc.status.UNAVAILABLE, details: MENSAJE_HISTORIAL_CAIDO });
```

### 5. Historial → PostgreSQL

Solo este servicio toca la BD (consulta parametrizada):

```45:51:servicios/historial/repositorio.ts
  async guardar(nuevo: NuevoRegistro): Promise<Registro> {
    const b = nuevo.tieneB ? nuevo.b : null;
    const r = await this.pool.query<FilaOperacion>(
      'INSERT INTO operaciones (operacion, a, b, resultado) VALUES ($1, $2, $3, $4) RETURNING *',
      [nuevo.operacion, nuevo.a, b, nuevo.resultado],
    );
    return filaARegistro(r.rows[0]!);
  }
```

---

## Flujos

### Calcular

1. Browser → `POST /api/calcular` (`app.js` 101–105).
2. Gateway valida JSON y llama `calculadora.calcular(...)` (`web/servidor.ts` 65–77).
3. Wrapper envía RPC gRPC a Calculadora (`calculadoraClient.ts` 15–20).
4. Calculadora: `Calculo.resolver()` → `historial.guardar(...)` (`servidor.ts` 39–42).
5. Historial INSERT en PostgreSQL (`repositorio.ts` 45–51).
6. Respuesta con `id`, `resultado`, `fecha` → gateway → JSON al browser.

### Listar / eliminar historial

1. Browser → `GET /api/historial` o `DELETE /api/historial/:id`.
2. Gateway usa `HistorialClient` (mismo wrapper).
3. Historial consulta/borra en PostgreSQL. Calculadora no interviene.

---

## Preguntas

**¿Dónde está el cliente que habla con los microservicios?**  
En `wrapper/`: `CalculadoraClient` e `HistorialClient`. El gateway los importa así:

```13:13:web/servidor.ts
import { CalculadoraClient, HistorialClient, CalculadoraError, ID_MAXIMO, OPERACIONES_VALIDAS } from '../wrapper/index.js';
```

**¿Por qué el browser no usa gRPC?**  
gRPC nativo es de servidor. El frontend solo hace HTTP al gateway:

```58:61:web/public/app.js
async function api(ruta, opciones) {
  let respuesta;
  try {
    respuesta = await fetch(ruta, opciones);
```

**¿Cuál es el único punto de entrada externo?**  
`web/servidor.ts` (API Gateway en `:3001`). Los microservicios gRPC no se exponen al navegador.

**¿Quién toca la base de datos?**  
Solo Historial, vía `RepositorioOperaciones.guardar` (`repositorio.ts` 45–51). Ni el gateway ni Calculadora abren PostgreSQL.

**¿Qué pasa si Historial está caído al calcular?**  
Calculadora captura `UNAVAILABLE` / `DEADLINE_EXCEEDED` y no responde el resultado (`servidor.ts` 51–56). El gateway lo traduce a HTTP 503 (`web/servidor.ts` 27–29).

**¿Quién reutiliza el wrapper?**  
El gateway (`web/servidor.ts`) y el servicio Calculadora (`HistorialClient` en `servicios/calculadora/servidor.ts` línea 42).

**¿Dónde están los objetos de negocio vs los handlers?**  
Reglas en `Calculo` (`servicios/calculadora/dominio/calculo.ts`). El handler solo orquesta:

```17:30:servicios/calculadora/dominio/calculo.ts
  constructor(operacion: Operacion, a: number, b?: number) {
    if (!(OPERACIONES_VALIDAS as readonly string[]).includes(operacion)) {
      throw new ErrorOperacion(`Operación desconocida: ${String(operacion)}`);
    }

    this.operacion = operacion;
    this.tieneB = operacion !== 'raizCuadrada';
    this.a = a;
    this.b = this.tieneB ? (b as number) : 0;

    if (this.tieneB && b === undefined) {
      throw new ErrorOperacion(`La operación ${operacion} requiere el operando b`);
    }
  }
```

**Cliente del navegador vs cliente gRPC / ¿dónde está el deadline?**  
El navegador es cliente HTTP. El cliente gRPC está en el wrapper. El deadline se aplica en cada RPC unario:

```21:24:wrapper/llamarUnario.ts
  return new Promise((resolver, rechazar) => {
    const fn = (cliente as unknown as Record<string, MetodoGrpc<Req, Res>>)[metodo];
    fn.call(cliente, request, { deadline: Date.now() + deadlineMs }, (err, respuesta) => {
      if (err) rechazar(aCalculadoraError(err));
```
