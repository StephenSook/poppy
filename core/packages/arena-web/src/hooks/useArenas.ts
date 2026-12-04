import { useGetV1Arenas } from '@poppy/api-client';

/** GET /v1/arenas. A public route, so no auth header. */
export function useArenas(): ReturnType<typeof useGetV1Arenas> {
  return useGetV1Arenas();
}
