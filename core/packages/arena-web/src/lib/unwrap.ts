/** HTTP statuses the contract documents as success. Error statuses are thrown, never returned. */
type SuccessStatus = 200 | 201 | 202 | 204;

/**
 * The body type of the success responses in a generated response union. The generated functions
 * are typed as `{ data, status, headers }` wrappers, one member per documented status.
 */
export type SuccessBody<T> = T extends { readonly status: infer S; readonly data: infer D }
  ? S extends SuccessStatus
    ? D
    : never
  : never;

/**
 * Returns the success body of a generated client call.
 *
 * At runtime `poppyFetch` returns the parsed JSON body itself and throws on every non-2xx status,
 * so the value is already the body. The generated types describe a `{ data, status, headers }`
 * wrapper that never exists at runtime. This is the one place that reconciles the two: it checks
 * the value is a JSON object and narrows the type to the success body. It never invents a field.
 */
export function unwrap<T>(value: T): SuccessBody<T> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Expected the API client to return a JSON object body');
  }
  return value as unknown as SuccessBody<T>;
}
