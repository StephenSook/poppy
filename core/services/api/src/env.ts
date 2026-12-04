/** Hono context variables set by the request pipeline. */
export interface AppEnv {
  Variables: {
    /** Assigned first; carried by every body and the X-Request-Id header. */
    requestId: string;
    /** The server receive time, read once at request start. The engine's now. */
    now: number;
    /** Set by voter authentication (V2 to V5). */
    participantId: string;
    /** Set by judge authentication (X3, X4). */
    judgeSessionId: string;
  };
}
