import type { Metadata, Viewport } from "next";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bike Project",
  description: "Bike + transit route planner for Berlin–Brandenburg",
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
