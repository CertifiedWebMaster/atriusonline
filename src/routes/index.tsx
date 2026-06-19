import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Homeland Invasion - Atrius City" },
      { name: "description", content: "Top-down 2D city RPG set in Atrius City." },
      { property: "og:title", content: "Homeland Invasion - Atrius City" },
      { property: "og:description", content: "Top-down 2D city RPG set in Atrius City." },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <iframe
      src="/play.html"
      title="Homeland Invasion"
      style={{ position: "fixed", inset: 0, width: "100vw", height: "100vh", border: 0 }}
    />
  );
}
