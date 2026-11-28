import "server-only";

// Who calls the services we use, so their operators can reach us (Transitous and Open-Meteo).
const APP = {
  name: "bike-project",
  version: "0.3.15",
  contact: "duartecezar51@gmail.com",
} as const;

export const USER_AGENT = `${APP.name}/${APP.version} (contact: ${APP.contact})`;
