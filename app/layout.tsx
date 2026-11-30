import type { Metadata, Viewport } from "next";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

// The name people see (owner, 2026-11-30: "Velobahn"). The repository, the Vercel project, the
// storage keys and the User-Agent (lib/server/app.ts) keep "bike-project".
export const metadata: Metadata = {
  title: "Velobahn",
  description: "Bike + transit route planner for Berlin–Brandenburg",
  // The home-screen name only: `capable` would also change how the saved icon opens.
  appleWebApp: { title: "Velobahn", capable: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // No automatic zoom when a text field is tapped (iOS still allows pinch-zoom).
  maximumScale: 1,
  // Draw under the iPhone status bar when added to the home screen; the CSS keeps
  // the banner and buttons clear of it with env(safe-area-inset-*).
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
