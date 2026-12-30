import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
export const metadata: Metadata = { title: "N.O.M.A.D. OS", description: "One mind. Multiple agents.", manifest: "/manifest.webmanifest", icons: { icon: [{ url: "/icon.png", type: "image/png", sizes: "64x64" }, { url: "/icon-192.png", type: "image/png", sizes: "192x192" }], apple: "/apple-touch-icon.png" }, appleWebApp: { capable: true, title: "NOMAD", statusBarStyle: "black-translucent" } };
export const viewport: Viewport = { themeColor: "#050506", width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function Layout({ children }: { children: React.ReactNode }) {
  // the opening sequence plays once per session, not on every page
  const intro = `try{if(!sessionStorage.getItem("nomad-intro")){document.documentElement.classList.add("intro");sessionStorage.setItem("nomad-intro","1")}}catch(e){}`;
  return <html lang="pt-BR" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: intro }} /></head><body>{children}</body></html>;
}
