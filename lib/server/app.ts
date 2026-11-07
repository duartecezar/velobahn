import "server-only";

// Who calls the services we use, so their operators can reach us (Transitous and Open-Meteo).
const APP = {
  name: "bike-project",
  version: "0.2.17",
  contact: "duartecezar51@gmail.com",
} as const;

export const USER_AGENT = `${APP.name}/${APP.version} (contact: ${APP.contact})`;
