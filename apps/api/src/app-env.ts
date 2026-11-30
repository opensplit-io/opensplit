import type { Env } from './env';
import type { Db } from './lib/db';

export type AppEnv = {
  Bindings: Env;
  Variables: {
    db: Db;
    /** The signed-in user, or null. */
    userId: string | null;
    sessionId: string | null;
    /** How the request was signed in: a web cookie or an app bearer token. */
    authKind: 'cookie' | 'bearer' | null;
  };
};
