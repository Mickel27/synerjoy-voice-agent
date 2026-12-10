/**
 * Puerto de caché multi-tenant.
 * Permite almacenar resultados tipados (ej. respuestas RAG, configuración de agentes)
 * con aislamiento estricto por tenantId.
 */
export interface CachePort {
  get<T>(tenantId: string, key: string): Promise<T | null>;
  set<T>(
    tenantId: string,
    key: string,
    value: T,
    ttlSeconds?: number,
  ): Promise<void>;
  delete(tenantId: string, key: string): Promise<void>;
  exists(tenantId: string, key: string): Promise<boolean>;
}
