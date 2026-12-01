import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

/** Contratos compartidos: proto/ en la raíz del repositorio. */
const carpetaProto = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'proto');

/** Constructor de cliente gRPC generado al cargar el .proto. */
export type ConstructorServicio = grpc.ServiceClientConstructor;

/** Carga un .proto (p. ej. 'calculadora.proto') y lo deja usable por @grpc/grpc-js. */
export function cargarPaquete(nombreArchivo: string): grpc.GrpcObject {
  const definicion = protoLoader.loadSync(path.join(carpetaProto, nombreArchivo), {
    keepCase: false, // snake_case del proto → camelCase en JS (tiene_b → tieneB)
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: true,
  });
  return grpc.loadPackageDefinition(definicion);
}

/** Resuelve el constructor del servicio: paquete + nombre (p. ej. calculadora.Calculadora). */
export function obtenerServicio(
  paquete: grpc.GrpcObject,
  nombrePaquete: string,
  nombreServicio: string,
): ConstructorServicio {
  const ns = paquete[nombrePaquete] as grpc.GrpcObject | undefined;
  const servicio = ns?.[nombreServicio];
  if (typeof servicio !== 'function') {
    throw new Error(`Servicio ${nombrePaquete}.${nombreServicio} no encontrado en el proto`);
  }
  return servicio as ConstructorServicio;
}
