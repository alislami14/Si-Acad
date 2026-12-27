// @ts-nocheck
// Supabase Edge Function: send-notifications
// Triggered by pg_cron or HTTP webhook to dispatch pending notification jobs via Web Push

// @ts-ignore
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
// @ts-ignore
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
// @ts-ignore
import webpush from "https://esm.sh/web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY")!;
    const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY")!;
    const vapidSubject = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@si-acad.local";

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

    // 1. Ambil maksimal 50 job pending yang sudah jatuh tempo
    const now = new Date().toISOString();
    const { data: jobs, error: fetchErr } = await supabase
      .from("notification_jobs")
      .select("*")
      .eq("status", "pending")
      .lte("scheduled_at", now)
      .order("scheduled_at", { ascending: true })
      .limit(50);

    if (fetchErr || !jobs || jobs.length === 0) {
      return new Response(JSON.stringify({ message: "No pending jobs to process", processed: 0 }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let sentCount = 0;

    for (const job of jobs) {
      // Ambil hanya subscription Web Push asli (abaikan placeholder local-browser-*)
      const { data: subs } = await supabase
        .from("push_subscriptions")
        .select("*")
        .eq("user_id", job.user_id);

      const validSubs = (subs || []).filter(
        (s) => s.endpoint && !String(s.endpoint).startsWith("local-browser-")
      );

      const isUrgent =
        job.notification_type === "task_1hr" ||
        job.notification_type === "task_deadline" ||
        job.notification_type === "class_imminent";

      const payload = JSON.stringify({
        user_id: job.user_id,
        title: job.title,
        body: job.body,
        notification_type: job.notification_type,
        action_url: job.action_url || "/tasks",
        tag: job.idempotency_key || job.id,
        requireInteraction: isUrgent,
        id: job.id,
      });

      let delivered = false;
      let lastError: string | null = null;

      for (const sub of validSubs) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            payload
          );
          delivered = true;
        } catch (pushErr: any) {
          lastError = pushErr?.message || "Push delivery error";
          console.error(`Push failed for sub ${sub.id}:`, pushErr);
          if (pushErr.statusCode === 410 || pushErr.statusCode === 404) {
            await supabase.from("push_subscriptions").delete().eq("id", sub.id);
          }
        }
      }

      // Catat ke notification_logs sesuai skema asli
      await supabase.from("notification_logs").insert({
        job_id: job.id,
        user_id: job.user_id,
        notification_type: job.notification_type,
        title: job.title,
        body: job.body,
        status: delivered ? "delivered" : "failed",
        error_message: delivered ? null : lastError || "No valid push subscription",
        action_url: job.action_url || "/tasks",
        sent_at: new Date().toISOString(),
      });

      // Status valid menurut CHECK constraint: ('pending', 'sent', 'cancelled', 'failed')
      await supabase
        .from("notification_jobs")
        .update({
          status: delivered ? "sent" : "failed",
          sent_at: new Date().toISOString(),
        })
        .eq("id", job.id)
        .eq("status", "pending");

      sentCount++;
    }

    return new Response(JSON.stringify({ success: true, processed: sentCount }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
