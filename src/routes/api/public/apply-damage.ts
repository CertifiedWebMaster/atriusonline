import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";

// Public route — bypasses the auth wrapper on published sites, so we verify
// the Supabase bearer token here ourselves before invoking the privileged
// apply_damage RPC with the service role.
export const Route = createFileRoute("/api/public/apply-damage")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const authHeader = request.headers.get("authorization") || "";
          const token = authHeader.startsWith("Bearer ")
            ? authHeader.slice(7).trim()
            : "";
          if (!token) {
            return json({ error: "missing bearer token" }, 401);
          }

          const body = (await request.json().catch(() => null)) as {
            shooter_client_id?: string;
            target_client_id?: string;
            weapon_id?: string | null;
          } | null;
          if (
            !body ||
            typeof body.shooter_client_id !== "string" ||
            typeof body.target_client_id !== "string"
          ) {
            return json({ error: "invalid payload" }, 400);
          }

          // Verify the bearer token — establishes the calling user id.
          const verifier = createClient(
            process.env.SUPABASE_URL!,
            process.env.SUPABASE_PUBLISHABLE_KEY!,
            {
              auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
              },
              global: { headers: { Authorization: `Bearer ${token}` } },
            },
          );
          const { data: userData, error: userErr } = await verifier.auth.getUser();
          if (userErr || !userData?.user) {
            return json({ error: "unauthorized" }, 401);
          }
          const shooterOwner = userData.user.id;

          // Invoke the locked-down RPC with the service role.
          const { supabaseAdmin } = await import(
            "@/integrations/supabase/client.server"
          );
          const { data, error } = await supabaseAdmin.rpc("apply_damage", {
            p_shooter_client_id: body.shooter_client_id,
            p_target_client_id: body.target_client_id,
            p_shooter_owner: shooterOwner,
            p_weapon_id: body.weapon_id ?? null,
          } as never);

          if (error) {
            return json({ error: error.message }, 400);
          }
          const row = Array.isArray(data) ? data[0] : data;
          return json({ result: row ?? null }, 200);
        } catch (e) {
          return json({ error: (e as Error).message || "server error" }, 500);
        }
      },
    },
  },
});

function json(payload: unknown, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
