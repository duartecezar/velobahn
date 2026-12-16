import "server-only";

// Who calls the services we use, so their operators can reach us (Transitous and Open-Meteo).
const APP = {
  name: "Velobahn",
  version: "0.5.10",
  contact: "hello@velobahn.app",
} as const;

export const USER_AGENT = `${APP.name}/${APP.version} (contact: ${APP.contact})`;
