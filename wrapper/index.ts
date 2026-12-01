/**
 * Cliente gRPC reutilizable hacia los microservicios Calculadora e Historial.
 * Carga los .proto, aplica deadlines y traduce errores a CalculadoraError.
 * Lo usan el API Gateway (web) y el propio servicio Calculadora.
 */
export { CalculadoraClient } from './calculadoraClient.js';
export { HistorialClient } from './historialClient.js';
export { CalculadoraError, aCalculadoraError } from './errores.js';
export { cargarPaquete, obtenerServicio } from './cargarProto.js';
export type { ConstructorServicio } from './cargarProto.js';
export { ID_MAXIMO, OPERACIONES_VALIDAS } from './tipos.js';
export type { Operacion, OpcionesCliente, Resultado, Registro, NuevoRegistro } from './tipos.js';
