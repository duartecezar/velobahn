import type { MetadataRoute } from "next";

// The web app manifest (v0.6): what installing Velobahn from the browser gives. The id "/" keeps
// one identity across versions. The colours are the dark --bg (app/globals.css), as the app opens
// on the map. The layout's Apple home-screen title stays as it was, so an icon already on a Home
// Screen keeps its name and its data.

/** The app icon in its sizes, from the icon art in public/. None yet: there is no icon art. */
const ICONS: MetadataRoute.Manifest["icons"] = [];

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Velobahn",
    short_name: "Velobahn",
    description: "Bike + transit route planner for Berlin–Brandenburg",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: "#111827",
    background_color: "#111827",
    icons: ICONS,
  };
}
