import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Homeland Invasion - Atrius City" },
      { name: "description", content: "Top-down 2D city RPG set in Atrius City." },
    ],
  }),
  component: Index,
});

function Index() {
  const url = import.meta.env.VITE_SUPABASE_URL ?? "";
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
  const src = `/play.html?sb_url=${encodeURIComponent(url)}&sb_key=${encodeURIComponent(key)}`;
  return (
    <iframe
      src={src}
      title="Homeland Invasion"
      style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", border: 0 }}
    />
  );
}
