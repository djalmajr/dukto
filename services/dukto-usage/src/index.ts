import { handleRequest, handleScheduled } from "./handler.ts";
import type { WorkerEnv } from "./types.ts";

export { handleRequest, handleScheduled };

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleRequest(request, env);
  },
  scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    return handleScheduled(env);
  },
};
