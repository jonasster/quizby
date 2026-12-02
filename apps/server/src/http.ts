import type { Context } from 'hono';
import type { AppEnv } from './env';

/** The JSON body, or undefined when it is missing or not JSON (callers validate with zod). */
export async function readJson(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

/** A route parameter that the route pattern guarantees. */
export const param = (c: Context<AppEnv>, name: string) => c.req.param(name) as string;
