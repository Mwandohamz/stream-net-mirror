import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "Download service unavailable" }, 503);
  const supabase = createClient(url, key);

  const { data: setting } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "streamnetmirror_apk_file_name")
    .maybeSingle();

  const fileName = setting?.value;
  const valid = typeof fileName === "string" &&
    (/^downloads\/streamnetmirror-own-[a-zA-Z0-9-]+\.apk$/.test(fileName) || /^app-(debug|release)\.apk$/.test(fileName));
  if (!valid) return json({ error: "Stream NetMirror APK has not been uploaded yet" }, 404);

  let platform: string | null = null;
  let userId: string | null = null;
  try {
    const body = await req.json();
    if (typeof body?.platform === "string") platform = body.platform.slice(0, 40);
  } catch { /* no body is fine */ }

  // Downloads require a signed-in account.
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return json({ error: "Please sign in to download the app" }, 401);
  try {
    const { data: { user } } = await supabase.auth.getUser(token);
    userId = user?.id ?? null;
  } catch { userId = null; }
  if (!userId) return json({ error: "Please sign in to download the app" }, 401);

  // Only paid members (active access) and admins may download the app.
  const [{ data: hasAccess }, { data: isAdmin }] = await Promise.all([
    supabase.rpc("has_active_access", { _user_id: userId }),
    supabase.rpc("has_role", { _user_id: userId, _role: "admin" }),
  ]);
  if (hasAccess !== true && isAdmin !== true) {
    return json({ error: "An active membership is required to download the app" }, 403);
  }

  // Track the download; a logging failure must never block the file.
  try {
    await supabase.from("apk_downloads").insert({
      file_name: fileName,
      user_id: userId,
      user_agent: (req.headers.get("user-agent") || "").slice(0, 300),
      platform,
    });
  } catch { /* non-fatal */ }

  const { data, error } = await supabase.storage
    .from("app-files")
    .createSignedUrl(fileName, 300, { download: true });

  if (error || !data?.signedUrl) return json({ error: "Could not prepare download" }, 500);
  return json({ url: data.signedUrl });
});
