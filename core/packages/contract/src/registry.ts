import { publicRoutes } from './routes/public.js';
import { voterRoutes } from './routes/voter.js';

/**
 * The route registry. It lists the routes that are declared and shipped, and records one
 * caller class for each.
 *
 * PLANNED, not exported as shipped: P5 (docs page), P12 (task commitments), and the
 * practice, creator, buyer and webhook groups. They are added by their own specs.
 */

export const CALLER_CLASSES = ['public', 'voter'] as const;
export type CallerClass = (typeof CALLER_CLASSES)[number];

export type HttpMethod = 'get' | 'post';

interface DeclaredRoute {
  readonly method: HttpMethod;
  readonly path: string;
}

export interface RegisteredRoute<R extends DeclaredRoute = DeclaredRoute> {
  /** Route id as problemResponses records it: lowercase method, a space, the path template. */
  readonly id: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly callerClass: CallerClass;
  readonly route: R;
}

export interface ShippedGroup {
  readonly name: 'public' | 'voter';
  readonly callerClass: CallerClass;
  readonly routes: readonly RegisteredRoute[];
}

function group(name: ShippedGroup['name'], callerClass: CallerClass, routes: readonly DeclaredRoute[]): ShippedGroup {
  return {
    name,
    callerClass,
    routes: routes.map((route) => ({
      id: `${route.method} ${route.path}`,
      method: route.method,
      path: route.path,
      callerClass,
      route,
    })),
  };
}

export const registry = {
  /** The public and voter groups, and nothing else. */
  shippedGroups: [
    group('public', 'public', publicRoutes),
    group('voter', 'voter', voterRoutes),
  ] as readonly ShippedGroup[],
} as const;

/** Every shipped route, public group first. */
export const shippedRoutes: readonly RegisteredRoute[] = registry.shippedGroups.flatMap((g) => g.routes);
