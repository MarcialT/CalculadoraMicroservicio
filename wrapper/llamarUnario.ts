import * as grpc from '@grpc/grpc-js';
import { aCalculadoraError } from './errores.js';

/** Firma de un RPC unario en el cliente generado dinámicamente. */
export type MetodoGrpc<Req, Res> = (
  request: Req,
  opciones: grpc.CallOptions,
  callback: (err: grpc.ServiceError | null, respuesta?: Res) => void,
) => grpc.ClientUnaryCall;

/**
 * Ejecuta un RPC unario con deadline absoluto.
 * Si gRPC falla, rechaza con CalculadoraError en lugar del error crudo.
 */
export function llamarUnario<Req, Res>(
  cliente: grpc.Client,
  metodo: string,
  request: Req,
  deadlineMs: number,
): Promise<Res> {
  return new Promise((resolver, rechazar) => {
    const fn = (cliente as unknown as Record<string, MetodoGrpc<Req, Res>>)[metodo];
    fn.call(cliente, request, { deadline: Date.now() + deadlineMs }, (err, respuesta) => {
      if (err) rechazar(aCalculadoraError(err));
      else resolver(respuesta as Res);
    });
  });
}
