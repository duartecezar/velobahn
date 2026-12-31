import "server-only";

import { APP_VERSION } from "@/lib/version";

// Who calls the services we use, so their operators can reach us (Transitous and Open-Meteo).
const APP = {
  name: "Velobahn",
  version: APP_VERSION,
  contact: "hello@velobahn.app",
} as const;

export const USER_AGENT = `${APP.name}/${APP.version} (contact: ${APP.contact})`;
