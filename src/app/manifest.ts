import type { MetadataRoute } from "next";

// Permite "Adicionar ao ecrã principal" no telemóvel: abre como uma app, sem a barra do browser.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "BCBase",
    short_name: "BCBase",
    description: "Plataforma de gestão de dados do negócio",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#0b0d12",
    theme_color: "#0b0d12",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
