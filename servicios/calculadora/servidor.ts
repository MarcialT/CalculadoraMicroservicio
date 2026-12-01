/**
 * Microservicio Calculadora (gRPC).
 * Calcula con el objeto de negocio Calculo y persiste vía HistorialClient (wrapper).
 * Si Historial no responde, no se devuelve el resultado.
 */
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import {
  CalculadoraError,
  HistorialClient,
  OPERACIONES_VALIDAS,
  cargarPaquete,
  obtenerServicio,
  type Operacion,
  type Resultado,
} from '../../wrapper/index.js';
import { Calculo } from './dominio/index.js';
import { ErrorOperacion } from './operaciones.js';

const nombreLog = (operacion: Operacion): string => operacion[0].toUpperCase() + operacion.slice(1);

const MENSAJE_HISTORIAL_CAIDO = 'El servicio de historial no está disponible';

/** Request gRPC: `b` solo aplica en operaciones binarias. */
type Peticion = { a: number; b?: number };

/** Handler de una operación: dominio → guardar en Historial → responder con id/fecha. */
function crearHandler(
  operacion: Operacion,
  historial: HistorialClient,
): grpc.handleUnaryCall<Peticion, Resultado> {
  return async (llamada, callback) => {
    const unaria = operacion === 'raizCuadrada';
    const a = llamada.request.a;
    const b = unaria ? undefined : (llamada.request.b ?? 0);
    let texto = unaria ? `${a}` : `${a}, ${b}`;
    try {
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
      } else {
        console.error(`[calculadora] ${nombreLog(operacion)}(${texto}) falló:`, err);
        callback({ code: grpc.status.INTERNAL, details: 'Error interno del servicio de calculadora' });
      }
    }
  };
}

/** Arranca el servidor gRPC. Puerto 0 = elige uno libre (útil en tests). */
export async function iniciarServidorCalculadora(
  puerto: number,
  historial: HistorialClient = new HistorialClient(),
  host: string = process.env.BIND_HOST ?? '127.0.0.1',
): Promise<{ server: grpc.Server; puerto: number }> {
  const Servicio = obtenerServicio(cargarPaquete('calculadora.proto'), 'calculadora', 'Calculadora');
  const server = new grpc.Server();
  const handlers: grpc.UntypedServiceImplementation = {};
  for (const op of OPERACIONES_VALIDAS) handlers[op] = crearHandler(op, historial);
  server.addService(Servicio.service, handlers);

  const puertoReal = await new Promise<number>((resolver, rechazar) => {
    server.bindAsync(`${host}:${puerto}`, grpc.ServerCredentials.createInsecure(), (err, p) => {
      if (err) rechazar(err);
      else resolver(p);
    });
  });
  return { server, puerto: puertoReal };
}

// Arranque solo si este archivo es el proceso principal.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const puerto = Number(process.env.CALC_PORT ?? 50051);
  const historial = new HistorialClient();
  const { server, puerto: puertoReal } = await iniciarServidorCalculadora(puerto, historial);
  console.log(`[calculadora] escuchando en ${process.env.BIND_HOST ?? '127.0.0.1'}:${puertoReal}`);

  let cerrando = false;
  const cerrar = (): void => {
    if (cerrando) return;
    cerrando = true;
    console.log('[calculadora] cerrando...');
    historial.cerrar();
    server.tryShutdown(() => process.exit(0));
  };
  process.on('SIGINT', cerrar);
  process.on('SIGTERM', cerrar);
}
